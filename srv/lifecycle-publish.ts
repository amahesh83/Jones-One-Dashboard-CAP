import cds from '@sap/cds';
import { sameAmount, type ControlTotal } from './invoiced.ts';
import { addDecimal, parseDecimal, toFixedDecimal } from './measures/decimal.ts';
import { addTo } from './group.ts';
import { stageEurLines } from './eur-stage.ts';
import { COLUMN, type EurFailure } from './eur.ts';
import { RATE_TYPES } from './group-currency.ts';
import { money } from './summary.ts';
import { publishMeasure, rollbackMeasure, stageMeasure, type Staged } from './publish.ts';
import type { LifecyclePublication } from './core-lifecycle.ts';
import type { LifecycleResult } from './measures/lifecycle.ts';

type LifecycleControl = Omit<ControlTotal, 'basis'> & { basis: string };

const key = (row: { company_code: string; period: string; basis: string; currency: string }) =>
  `${row.company_code}\0${row.period}\0${row.basis}\0${row.currency}`;

function expectedControls(result: LifecycleResult): LifecycleControl[] {
  // Source completeness is checked by calculateLifecycle; these zero-value controls record published coverage.
  const totals = new Map<string, LifecycleControl>();
  const add = (company: string, dimension: string, currency: string, count: number): void => {
    const row: LifecycleControl = { company_code: company, period: 'ALL', basis: dimension, currency, lines: count, total: '0' };
    const found = totals.get(key(row));
    if (found) found.lines += count;
    else totals.set(key(row), row);
  };
  for (const group of result.po_line_statuses) add(group.company_code, group.dimension, group.currency, group.line_count);
  for (const group of result.payment_statuses) add(group.company_code, 'PAYMENT', group.currency, group.invoice_count);
  // The shared version table also records companies with down-payment counts but no invoice-status rows.
  for (const group of result.down_payments) add(group.company_code, 'DOWNPAY', 'XXX', 1);
  return [...totals.values()] as unknown as ControlTotal[];
}

// The CORE read-back and the calculated result are the same rows in two shapes: the HANA service reads
// a Decimal column back as nine-place text (Currency precision in the calculated result), and a driver
// may answer a column in upper case, an Integer as a string, or a code with padding; field order says
// nothing. Canonicalize both sides the same way: keys in lower case (a case-colliding duplicate key is
// an invalid marker, never last-wins), counts as exact safe integers (invalid values keep a typed marker
// of their own, never 0 or null), amounts as injective normalized plain decimals (whole and fraction
// separately, no rounding), codes trimmed, fields in a fixed order. Canonicalization never makes two
// different values compare equal.
const TEXT_FIELDS = new Set(['group_kind', 'company_code', 'category', 'dimension', 'status', 'currency']);

const invalid = (value: unknown): { invalid: string } => ({
  invalid: `${typeof value}:${value === undefined ? 'undefined' : String(value)}`,
});

function canonicalInteger(value: unknown): number | { invalid: string } {
  if (typeof value === 'number') return Number.isSafeInteger(value) ? value : invalid(value);
  if (typeof value === 'bigint') {
    return value >= BigInt(Number.MIN_SAFE_INTEGER) && value <= BigInt(Number.MAX_SAFE_INTEGER)
      ? Number(value) : invalid(value);
  }
  if (typeof value === 'string') {
    const text = value.trim();
    if (/^[+-]?\d+$/.test(text)) {
      const parsed = Number(text);
      if (Number.isSafeInteger(parsed)) return parsed;
    }
  }
  return invalid(value);
}

function canonicalDecimal(value: unknown): string | { invalid: string } {
  let text: string;
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return invalid(value);
    // String(value) is the exact JS value in plain decimal text whenever the engine writes it so;
    // a number whose text needs an exponent is only accepted if the 9-place column grid round-trips
    // to the same double, so a value beyond the grid is refused rather than rounded into another one.
    text = String(value);
    if (!/^[+-]?\d+(?:\.\d+)?$/.test(text)) {
      if (Math.abs(value) >= 1e21) return invalid(value);
      const fixed = value.toFixed(9);
      if (Number(fixed) !== value) return invalid(value);
      text = fixed;
    }
  } else if (typeof value === 'string') {
    text = value.trim();
  } else return invalid(value);
  if (text.length > 64) return invalid(value);
  const match = /^([+-]?)(\d+)(?:\.(\d+))?$/.exec(text);
  if (!match) return invalid(value);
  const [, sign, wholeRaw, fractionRaw = ''] = match;
  const whole = wholeRaw.replace(/^0+(?=\d)/, '');
  const fraction = fractionRaw.replace(/0+$/, '');
  if (whole === '0' && fraction === '') return '0';
  return `${sign === '-' ? '-' : ''}${whole}${fraction ? `.${fraction}` : ''}`;
}

export function canonicalLifecycleRow(row: any): Record<string, unknown> {
  const fields: Record<string, unknown> = {};
  const collisions = new Map<string, unknown[]>();
  for (const [rawKey, value] of Object.entries(row ?? {})) {
    const key = rawKey.toLowerCase();
    if (key === 'load_id') continue;
    if (Object.prototype.hasOwnProperty.call(fields, key)) {
      const values = collisions.get(key) ?? [fields[key]];
      values.push(value);
      collisions.set(key, values);
    } else fields[key] = value;
  }
  const result: Record<string, unknown> = {};
  for (const key of [...new Set([...Object.keys(fields), ...collisions.keys()])].sort()) {
    if (collisions.has(key)) {
      result[key] = { collision: collisions.get(key)!.map(invalid) };
      continue;
    }
    const value = fields[key];
    if (key === 'line_count' || key === 'count') result[key] = canonicalInteger(value);
    else if (key === 'document_net') result[key] = canonicalDecimal(value);
    else if (TEXT_FIELDS.has(key) || typeof value === 'string') {
      result[key] = typeof value === 'string' ? value.trim() : invalid(value);
    } else result[key] = value;
  }
  return result;
}

export function lifecycleRowsMatch(rows: any[], expected: any[]): boolean {
  const sort = (a: any, b: any) => JSON.stringify(a).localeCompare(JSON.stringify(b));
  return JSON.stringify(rows.map(canonicalLifecycleRow).sort(sort)) ===
    JSON.stringify(expected.map(canonicalLifecycleRow).sort(sort));
}

// The stored order lines against the calculated ones, and against the status groups they stand behind: the same lines, and
// each group's line count and signed net worked out again from what is stored. One company and dimension is held at a time.
async function checkLines(db: any, load_id: string, expected: LifecyclePublication): Promise<void> {
  const { SELECT } = (cds as any).ql;
  const slice = (company: string, dimension: string): string => JSON.stringify([company, dimension]);
  const lineId = (row: any): string => JSON.stringify([row.document_key, row.line_key]);
  const calculated = new Map<string, any[]>();
  const all = expected.lines ?? [];
  for (const line of all) addTo(calculated, slice(line.company_code, line.dimension), line);
  const [{ total }] = await db.run(SELECT.from('jod.core.LifecycleLines').columns('count(*) as total').where({ load_id }));
  const counted = expected.po_line_statuses.reduce((sum, group) => sum + group.line_count, 0);
  if (Number(total) !== counted || all.length !== counted) {
    throw new Error(`Lifecycle lines do not match the status groups: ${Number(total)} stored, ${all.length} calculated, ${counted} counted`);
  }
  const groups = new Map<string, typeof expected.po_line_statuses>();
  for (const group of expected.po_line_statuses) addTo(groups, slice(group.company_code, group.dimension), group);
  for (const [name, own] of groups) {
    const [company_code, dimension] = JSON.parse(name) as string[];
    // The calculated fields only: the EUR columns beside them have their own checks.
    const rows = (await db.run(SELECT.from('jod.core.LifecycleLines').where({ load_id, company_code, dimension })
      .columns('load_id', 'company_code', 'dimension', 'document_key', 'line_key', 'category', 'status', 'currency', 'document_net')))
      .map(canonicalLifecycleRow);
    const wanted = new Map((calculated.get(name) ?? []).map((line) => [lineId(line), JSON.stringify(canonicalLifecycleRow(line))]));
    if (rows.length !== wanted.size || rows.some((row: any) => wanted.get(lineId(row)) !== JSON.stringify(row))) {
      throw new Error(`Lifecycle lines do not match the calculated result for company ${company_code}, ${dimension}`);
    }
    for (const group of own) {
      const counts = rows.filter((row: any) => row.category === group.category && row.status === group.status && row.currency === group.currency);
      const sum = counts.reduce((value: any, row: any) => addDecimal(value, parseDecimal(row.document_net)), parseDecimal('0'));
      if (counts.length !== group.line_count || !sameAmount(toFixedDecimal(sum, sum.scale), group.document_net)) {
        throw new Error(`Lifecycle lines do not add up to the status group: ${company_code} ${group.category} ${dimension} ${group.status} ${group.currency}`);
      }
    }
  }
}

// The stored EUR groups against the database's own sum of the stored lines, group by group.
async function eurGroupFailures(db: any, load_id: string): Promise<EurFailure[]> {
  const { SELECT } = (cds as any).ql;
  const keys = ['company_code', 'category', 'dimension', 'status'];
  const id = (row: any) => JSON.stringify(keys.map((key) => row[key]));
  const sums = await db.run(SELECT.from('jod.core.LifecycleLines').where({ load_id })
    .columns(...keys, { func: 'count', args: [{ val: 1 }], as: 'lines' }, ...RATE_TYPES.flatMap((type) => [
      { func: 'sum', args: [{ ref: [COLUMN[type]] }], as: `sum_${type}`, cast: money },
      { func: 'count', args: [{ ref: [COLUMN[type]] }], as: `count_${type}` },
    ])).groupBy(...keys));
  const groups = await db.run(SELECT.from('jod.core.LifecycleStatusGroupsEur').where({ load_id }));
  const amount = (value: unknown) => (value === null || value === undefined ? null
    : parseDecimal(typeof value === 'number' ? value.toFixed(6) : String(value)));
  const failed: EurFailure[] = [];
  for (const rate_type of RATE_TYPES) {
    const stored = new Map<string, any>(groups.filter((row: any) => row.rate_type === rate_type).map((row: any) => [id(row), row]));
    const wrong = new Set<string>();
    for (const sum of sums) {
      const group = stored.get(id(sum));
      stored.delete(id(sum));
      const lines = Number(sum.lines);
      const without = lines - Number(sum[`count_${rate_type}`]);
      const added = amount(sum[`sum_${rate_type}`]);
      const kept = amount(group?.amount);
      const differs = added === null || kept === null ? added !== kept
        : !sameAmount(toFixedDecimal(added, added.scale), toFixedDecimal(kept, kept.scale));
      if (!group || Number(group.line_count) !== lines || Number(group.lines_without_rate) !== without || differs) {
        wrong.add(sum.company_code);
      }
    }
    for (const group of stored.values()) wrong.add(group.company_code);
    failed.push(...[...wrong].map((company_code) => ({ check: 'E3' as const, rate_type, company_code })));
  }
  return failed;
}

export const stageLifecycleEur = (db: any, version: number, load_id: string): Promise<void> =>
  stageEurLines(db, { measure: 'lifecycle', version, load_id, table: 'jod.core.LifecycleLines',
    local: 'net_local', document: 'document_net', documentCurrency: 'currency', only: { dimension: 'DELIVERY' },
    also: () => eurGroupFailures(db, load_id) });

export async function stageLifecycle(db: any, load_id: string, expected: LifecyclePublication): Promise<Staged> {
  const { SELECT } = (cds as any).ql;
  const expectedRows = [
    ...expected.po_line_statuses.map((group) => ({ group_kind: 'PO_LINE', company_code: group.company_code,
      category: group.category, dimension: group.dimension, status: group.status, currency: group.currency,
      line_count: group.line_count, document_net: group.document_net })),
    ...expected.payment_statuses.map((group) => ({ group_kind: 'PAYMENT', company_code: group.company_code,
      category: group.origin, dimension: 'PAYMENT', status: group.status, currency: group.currency,
      line_count: group.invoice_count, document_net: group.document_net })),
  ];
  const staged = await stageMeasure(db, 'lifecycle', load_id, expectedControls(expected) as unknown as ControlTotal[], async () => {
    const rawRows = await db.run(SELECT.from('jod.core.LifecycleStatusGroups').where({ load_id }));
    const rawDownPayments = await db.run(SELECT.from('jod.core.LifecycleDownPayments').where({ load_id }));
    if (!lifecycleRowsMatch(rawRows, expectedRows)) {
      throw new Error('Lifecycle status groups do not match the calculated result');
    }
    const rows = rawRows.map(canonicalLifecycleRow);
    const downPayments = rawDownPayments.map(canonicalLifecycleRow);
    const sort = (a: any, b: any) => JSON.stringify(a).localeCompare(JSON.stringify(b));
    const expectedDownPayments = expected.down_payments
      .map((row) => canonicalLifecycleRow({ company_code: row.company_code, count: row.count })).sort(sort);
    const actualDownPayments = downPayments.slice().sort(sort);
    if (JSON.stringify(actualDownPayments) !== JSON.stringify(expectedDownPayments)) {
      throw new Error('Lifecycle down-payment counts do not match the calculated result');
    }
    await checkLines(db, load_id, expected);
    const actualResult: LifecycleResult = {
      po_line_statuses: [], payment_statuses: [],
      down_payments: downPayments.map((row: any) => ({ company_code: row.company_code, count: row.count })),
    };
    const actual = expectedControls({ ...actualResult,
      po_line_statuses: rows.filter((row: any) => row.group_kind === 'PO_LINE').map((row: any) => ({
        company_code: row.company_code, category: row.category, dimension: row.dimension, status: row.status,
        currency: row.currency, line_count: row.line_count, document_net: String(row.document_net), row_keys: [],
      })),
      payment_statuses: rows.filter((row: any) => row.group_kind === 'PAYMENT').map((row: any) => ({
        company_code: row.company_code, origin: row.category, status: row.status, currency: row.currency,
        invoice_count: row.line_count, document_net: String(row.document_net),
      })),
    });
    return actual as unknown as ControlTotal[];
  }, { empty_explained: expected.empty_explained === true });
  // A line stands on a DELIVERY row and on an INVOICE row with the same EUR: the lines are checked once.
  await stageLifecycleEur(db, staged.version, load_id);
  return staged;
}

export const publishLifecycle = (db: any, version: number): Promise<void> => publishMeasure(db, 'lifecycle', version);
export const rollbackLifecycle = (db: any): Promise<number> => rollbackMeasure(db, 'lifecycle');
