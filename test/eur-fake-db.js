// A synthetic database for the EUR staging tests. It answers the CQN queries of srv/eur-stage.ts from one made-up
// line whose both amounts and stored EUR amounts are zero, and keeps jod.mart.Active, Versions and EurStatus in memory.
// A query with a CASE inside an aggregate raises the HANA client's error, so a query that would fail on HANA fails here.
const RATE = { KURST: 'EURX', FCURR: 'BHD', TCURR: 'EUR', GDATU: String(99_999_999 - 20260101), UKURS: '1', FFACT: 1, TFACT: 1 };

/** Whether a query sends a CASE expression inside an aggregate (or anywhere else): HANA refuses that form. */
export function containsCase(node) {
  if (Array.isArray(node)) return node.some(containsCase);
  if (!node || typeof node !== 'object') return false;
  if (Array.isArray(node.xpr) && node.xpr.includes('case')) return true;
  return Object.values(node).some(containsCase);
}

function comparisons(where) {
  const found = [];
  if (!Array.isArray(where)) return found;
  for (let i = 0; i < where.length; i += 1) {
    const left = where[i];
    const op = where[i + 1];
    const right = where[i + 2];
    if (left?.ref && typeof op === 'string' && right && typeof right === 'object') {
      found.push({ column: left.ref[0], op, value: 'val' in right ? right.val : right.ref?.[0] });
      i += 2;
    }
  }
  return found;
}

const matches = (row, conditions) => conditions.every(({ column, op, value }) => {
  const cell = row[column];
  if (op === '=') return cell === value || String(cell) === String(value);
  if (op === '!=') return !(cell === value || String(cell) === String(value));
  throw new Error(`synthetic fake db: unsupported operator ${op}`);
});

const refOf = (column) => (typeof column === 'string' ? column : column?.ref?.[0]);

/**
 * `stage`: { load_id, table, local, document, line } for the one staged line of the measure under test.
 * The line's columns are named as the stored table names them. `line` defaults to one zero line that needs no rate:
 * a caller may override it to make one rate type's stored reason differ.
 */
export function fakeEurDb({ active = [], versions = [], status = [], stage }) {
  const tables = {
    'jod.mart.Active': active.map((row) => ({ ...row })),
    'jod.mart.Versions': versions.map((row) => ({ ...row })),
    'jod.mart.EurStatus': status.map((row) => ({ ...row })),
  };
  const queries = [];
  const deleted = [];
  const inserted = [];
  const counts = { transactions: 0 };
  const defaultLine = {
    company_code: 'S001', eur_date: '2026-01-15',
    [stage.local]: '0.00', [stage.document]: '0.00',
    currency_local: 'BHD', currency_document: 'BHD',
    eur_eurx: '0.00', eur_m: '0.00', eur_p: '0.00',
    eur_eurx_reason: 'no_rate_needed', eur_m_reason: 'no_rate_needed', eur_p_reason: 'no_rate_needed',
  };
  const line = { ...defaultLine, ...stage.line };
  const localCurrency = stage.localCurrency ?? 'currency_local';
  const documentCurrency = stage.documentCurrency ?? 'currency_document';

  const forLoad = (select) => {
    const conditions = comparisons(select.where).filter(({ column }) => column === 'load_id');
    return conditions.every(({ value }) => String(value) === stage.load_id);
  };

  function stageRows(select) {
    if (!forLoad(select)) return [];
    const from = select.from?.ref?.[0];
    if (from === 'jod.raw.Loads') return [{ load_id: stage.load_id, source: 'synthetic', client: '300' }];
    if (from === 'jod.raw.TCURR') {
      return comparisons(select.where).some(({ column, value }) => column === 'TCURR' && value === 'EUR') ? [RATE] : [];
    }
    if (from === 'jod.raw.TCURF' || from === 'jod.raw.TCURV') return [];
    if (from === 'jod.core.EurGaps') return [];
    if (from !== stage.table) return undefined;

    const columns = select.columns ?? [];
    const grouped = (select.groupBy ?? []).map(refOf);
    const conditions = comparisons(select.where);
    if (!grouped.length) {
      if (columns.some((column) => String(column?.as ?? '').startsWith('sum_'))) {
        return [{ sum_EURX: '0.000000', sum_M: '0.000000', sum_P: '0.000000' }];
      }
      if (columns.some((column) => String(refOf(column)).endsWith('_reason'))) return [{ ...line }];
      throw new Error(`synthetic fake db: unknown ungrouped query on ${stage.table}`);
    }
    if (grouped.length === 1 && grouped[0] === 'company_code') {
      return [{
        company_code: line.company_code, lines: 1,
        sum_EURX: '0.000000', sum_M: '0.000000', sum_P: '0.000000',
        count_EURX: 1, count_M: 1, count_P: 1,
      }];
    }
    if (!grouped.includes('eur_date')) throw new Error(`synthetic fake db: unknown grouping on ${stage.table}`);
    const currencyColumn = columns.find((column) => column?.as === 'currency')?.ref?.[0];
    const source = currencyColumn === documentCurrency;
    const group = { company_code: line.company_code, currency: line[documentCurrency],
      eur_date: line.eur_date, lines: 1 };
    const reasonCondition = conditions.find(({ column, value }) => column.endsWith('_reason') && value === 'no_rate_needed');
    if (reasonCondition) {
      return source && line[reasonCondition.column] === 'no_rate_needed' ? [group] : [];
    }
    if (conditions.some(({ column, op, value }) => column === localCurrency && op === '=' && String(value) === 'EUR')) return [];
    if (conditions.some(({ column, value }) => (column === stage.local || column === stage.document) && Number(value) === 0)) {
      return source ? [group] : [];
    }
    if (columns.some((column) => column?.as === 'source')) {
      return source ? [{
        ...group, source: '0.000000',
        sum_EURX: '0.000000', sum_M: '0.000000', sum_P: '0.000000',
        count_EURX: 1, count_M: 1, count_P: 1,
      }] : [];
    }
    throw new Error(`synthetic fake db: unknown grouped query on ${stage.table}`);
  }

  async function run(query) {
    if (typeof query === 'string') throw new Error('synthetic fake db accepts CQN queries only');
    queries.push(query);
    if (containsCase(query)) throw new Error('Cannot set parameter at row: 9. Argument must be a string');
    if (query.INSERT) {
      const table = query.INSERT.into.ref[0];
      const entries = Array.isArray(query.INSERT.entries) ? query.INSERT.entries : [query.INSERT.entries];
      inserted.push({ table, entries });
      tables[table] ??= [];
      for (const entry of entries) tables[table].push({ ...entry });
      return entries.length;
    }
    if (query.DELETE) {
      const table = query.DELETE.from.ref[0];
      const conditions = comparisons(query.DELETE.where);
      const kept = (tables[table] ?? []).filter((row) => !matches(row, conditions));
      const removed = (tables[table] ?? []).length - kept.length;
      tables[table] = kept;
      deleted.push({ table, conditions, rows: removed });
      return removed;
    }
    if (!query.SELECT) throw new Error('synthetic fake db: unsupported query');
    const from = query.SELECT.from?.ref?.[0];
    if (tables[from]) {
      const conditions = comparisons(query.SELECT.where);
      return tables[from].filter((row) => matches(row, conditions)).map((row) => ({ ...row }));
    }
    const rows = stageRows(query.SELECT);
    if (rows === undefined) throw new Error(`synthetic fake db: no route for ${from}`);
    return rows;
  }

  const runTx = { run };
  return {
    run, tables, queries, deleted, inserted, counts,
    tx: async (work) => { counts.transactions += 1; return work(runTx); },
  };
}
