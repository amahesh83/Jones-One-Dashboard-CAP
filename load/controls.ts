// Where "expected" control totals come from. They must come from outside the loaded rows (srv/publish.ts, stageMeasure):
// totals worked out from RAW would only prove that the copy did not drop rows. This file holds the interface and one
// source that reads relations someone else fills (SAP's own totals, or the independent test oracle on the shared instance).
// With no source configured nothing can be checked, so nothing is published.
import { plainRelation } from './loader.ts';
import { selectQuoted } from './sql.ts';

export interface ControlContext {
  db: any; load_id: string; year: string; client: string;
  /**
   * The run driving this job, when there is one (load/run-now.ts executeRun); jobs thread it to
   * their stage call for diagnosis records.
   * The run that records diagnostics (F5): optional, so a direct test or script call needs no run.
   */
  run_id?: string;
}

/** The sets of controls the run can ask for. Each is a relation of one shape (REQUIRED below). */
export type ControlName = 'invoiced' | 'committed' | 'committed_build' | 'paid' | 'paid_classes' | 'received' | 'dpc_counts' | 'dpc_fi'
  | 'open' | 'open_build' | 'open_progress' | 'po_counts' | 'people_orders' | 'allocation_accounts' | 'timing_invoices' | 'lifecycle_statuses' | 'payables_ageing';

export interface ControlSource {
  read(name: ControlName, c: ControlContext): Promise<Record<string, any>[]>;
}

/** No totals: every measure is built and staged as failed ("No control totals from the source"), none goes live. */
export const noControls: ControlSource = { read: async () => [] };

const PERIOD_SHAPE = ['company_code', 'period', 'basis', 'currency', 'lines', 'total'];
const REQUIRED: Record<ControlName, string[]> = {
  invoiced: PERIOD_SHAPE,
  committed: PERIOD_SHAPE,
  received: PERIOD_SHAPE,
  paid: PERIOD_SHAPE,
  paid_classes: [...PERIOD_SHAPE, 'entry_class'],
  committed_build: ['company_code', 'basis', 'currency', 'count', 'total'],
  // Open Commitment: the staged result by company, basis and currency (all months added), the net of every PO line, and what was received and invoiced.
  open: ['company_code', 'basis', 'currency', 'lines', 'total'],
  open_build: ['company_code', 'basis', 'currency', 'count', 'total'],
  open_progress: ['company_code', 'basis', 'currency', 'received', 'invoiced'],
  // PO counts: the source's PO headers and PO lines per company for the selected population.
  po_counts: ['company_code', 'po_headers', 'po_lines'],
  // People: per company and document currency, every order header of the year, with or without a line any other measure
  // counts, and the stored value of their lines not marked for deletion. A `period` column limits it to the load's year.
  people_orders: ['company_code', 'po_headers', 'currency', 'total'],
  // Allocation: per company, the EKKN account rows of the selected PO lines and how many of those lines have any (the rest are unassigned).
  allocation_accounts: ['company_code', 'account_rows', 'assigned_lines'],
  // Timing: per company, the invoice receipts (debit) posted in the year and how many of those belong to an item with several goods receipts.
  timing_invoices: ['company_code', 'invoices', 'ambiguous'],
  // Lifecycle (PO-line half): lines and signed net per company, category, dimension (DELIVERY or INVOICE), status and document currency.
  lifecycle_statuses: ['company_code', 'category', 'dimension', 'status', 'currency', 'lines', 'total'],
  // Down-payment chains: source row counts per company, and the FI totals the chain amounts are reconciled to.
  dpc_counts: ['company_code', 'chain_rows', 'document_rows', 'segment_rows'],
  dpc_fi: ['BUKRS', 'CURRENCY', 'POSTING_KEY', 'SP_GL_IND', 'SHKZG', 'AMT_DOCCUR_NET'],
  // Payables ageing: open vendor items and signed open balance per company, basis and currency at the key date.
  payables_ageing: ['company_code', 'basis', 'currency', 'lines', 'total'],
};

export interface RelationMap {
  /** Relation to read, e.g. `"JOD_TESTREF"."EXP_INVOICED"`. */
  relation: string;
  /** Logical name to column name in that relation. `period` may be `YYYYMM` or `YYYY-MM`. Rows of one group are added. */
  columns: Record<string, string>;
  /**
   * Whether a mapped `period` column limits the rows to the load's year.
   * `load-year` (the default when omitted) keeps only rows whose period starts with the load's year.
   * `none` keeps every period, for a relation whose period is an event month (Paid): only the year filter is skipped.
   * When the control set needs `period`, the period column is still selected, grouped by and returned; when it does
   * not (a filter-only mapping such as `committed_build`), the period column is not selected or grouped, so `none`
   * there is refused rather than adding all periods together.
   * Any other value, including null, is refused.
   */
  period_filter?: 'load-year' | 'none';
}

const COLUMN = /^[A-Za-z_][A-Za-z0-9_]*$/;
const SUMMED = new Set(['lines', 'count', 'total', 'chain_rows', 'document_rows', 'segment_rows', 'AMT_DOCCUR_NET', 'received', 'invoiced', 'po_headers', 'po_lines', 'account_rows', 'assigned_lines', 'invoices', 'ambiguous']);
const AMOUNT = new Set(['total', 'AMT_DOCCUR_NET', 'received', 'invoiced']); // sums kept as text; the others are counts
const LOGICAL = new Set([...PERIOD_SHAPE, 'entry_class', 'count', 'chain_rows', 'document_rows', 'segment_rows',
  'BUKRS', 'CURRENCY', 'POSTING_KEY', 'SP_GL_IND', 'SHKZG', 'AMT_DOCCUR_NET', 'received', 'invoiced', 'po_headers', 'po_lines', 'account_rows', 'assigned_lines', 'invoices', 'ambiguous', 'category', 'dimension', 'status']);

/** Reads and groups a relation (rows of one group are added), limited to the load's year when it has a period and `period_filter` is `load-year` (the default). Never reads RAW. */
export async function controlRows(c: ControlContext, map: RelationMap, needs: string[]): Promise<Record<string, any>[]> {
  const relation = plainRelation(map.relation);
  const logical = Object.keys(map.columns);
  for (const name of logical) if (!LOGICAL.has(name) || !COLUMN.test(map.columns[name])) throw new Error(`Control column ${name} is not a plain name`);
  const missing = needs.filter((n) => !logical.includes(n));
  if (missing.length) throw new Error(`Control columns missing: ${missing.join(', ')}`);
  // A set that does not ask for a period (Committed's build totals) may still name one: it limits the rows to the load's
  // year and the months are added together.
  const filterOnly = needs.includes('period') ? [] : ['period'].filter((n) => logical.includes(n));
  const shown = logical.filter((n) => !filterOnly.includes(n));
  const keys = shown.filter((n) => !SUMMED.has(n));
  // Aliases are quoted so that HANA keeps their case (unquoted names come back in capitals).
  const select = [...keys.map((n) => `${map.columns[n]} AS "${n}"`),
    ...shown.filter((n) => SUMMED.has(n)).map((n) => `CAST(SUM(${map.columns[n]}) AS NVARCHAR(40)) AS "${n}"`)];
  // Deployment config is untrusted shape: accept only the two known values, never widen silently.
  const periodFilter: string = map.period_filter === undefined ? 'load-year' : map.period_filter;
  if (periodFilter !== 'load-year' && periodFilter !== 'none') throw new Error(`Control period_filter must be load-year or none, not ${JSON.stringify(map.period_filter)}`);
  const year = /^\d{4}$/.test(c.year) ? c.year : 'x';
  const where = map.columns.period && periodFilter === 'load-year' ? ` WHERE ${map.columns.period} LIKE '${year}%'` : '';
  // A set that does not need `period` drops it from select/grouping, so 'none' would sum every period into one group.
  if (periodFilter === 'none' && !needs.includes('period')) throw new Error("Control period_filter 'none' needs the period column");
  const rows = await selectQuoted(c.db,
    `SELECT ${select.join(', ')} FROM ${relation}${where} GROUP BY ${keys.map((n) => map.columns[n]).join(', ')} ORDER BY ${keys.map((_, i) => i + 1).join(', ')}`, shown);
  return rows.map((r) => {
    const row: Record<string, any> = {};
    for (const n of shown) row[n] = SUMMED.has(n) && !AMOUNT.has(n) ? Number(r[n]) : String(r[n]);
    if (row.period !== undefined) {
      row.period = row.period.replace(/^(\d{4})(\d{2})$/, '$1-$2');
      if (!/^\d{4}-\d{2}$/.test(row.period)) throw new Error('Control period is not a month');
    }
    if (row.basis !== undefined && row.basis !== 'DOCUMENT' && row.basis !== 'LOCAL') throw new Error('Control basis is not DOCUMENT or LOCAL');
    return row;
  });
}

/** The source named in `cds.env.jod.load.controls` (name to RelationMap); a set not named has no totals. */
export function configuredControls(settings: Partial<Record<ControlName, RelationMap>> | undefined): ControlSource {
  return {
    async read(name, c) {
      const map = settings?.[name];
      return map ? controlRows(c, map, REQUIRED[name]) : [];
    },
  };
}

export const controlsFromRelation = (c: ControlContext, map: RelationMap) => controlRows(c, map, PERIOD_SHAPE);
