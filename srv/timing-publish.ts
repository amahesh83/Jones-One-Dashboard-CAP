import cds from '@sap/cds';
import { sameAmount, type ControlTotal } from './invoiced.ts';
import { publishMeasure, rollbackMeasure, stageMeasure, type Staged } from './publish.ts';
import { addTo } from './group.ts';
import type { TimingPublication } from './core-timing.ts';
import { calculateInvoiceTiming } from './measures/timing.ts';

type TimingControl = Omit<ControlTotal, 'basis'> & { basis: string };

// Column order of a row read back from the database is not the order it was built in, so rows are put in order by company and then
// by their columns sorted by name, never by a serialisation that depends on column order.
const stable = (row: any): string => JSON.stringify(Object.keys(row).sort().map((key) => [key, row[key]]));

const normalize = (rows: any[], numeric: string[], amounts: string[] = []): any[] => rows.map((row) => {
  const { load_id: _load, ...fields } = row;
  const result = { ...fields };
  for (const name of numeric) if (result[name] !== null && result[name] !== undefined) result[name] = Number(result[name]);
  for (const name of amounts) {
    if (result[name] !== null && result[name] !== undefined) result[name] = String(result[name]);
  }
  return result;
}).sort((left, right) => String(left.company_code).localeCompare(String(right.company_code)) || stable(left).localeCompare(stable(right)));

// Equal means: same rows, and every column of either side equal (a missing column and null are the same).
function sameRows(actual: any[], expected: any[], numeric: string[], amounts: string[] = []): boolean {
  const left = normalize(actual, numeric, amounts);
  const right = normalize(expected, numeric, amounts);
  if (left.length !== right.length) return false;
  return left.every((row, index) => [...new Set([...Object.keys(row), ...Object.keys(right[index])])].every((key) => {
    const a = row[key] ?? null;
    const b = right[index][key] ?? null;
    if (amounts.includes(key) && a !== null && b !== null) return sameAmount(a, b);
    return a === b;
  }));
}

// The first row (in check order) whose columns differ, with the columns and both values: company codes, counts and day figures only.
export function firstDifference(actual: any[], expected: any[], numeric: string[], amounts: string[] = []): string {
  const left = normalize(actual, numeric, amounts);
  const right = normalize(expected, numeric, amounts);
  if (left.length !== right.length) return `${left.length} stored rows, ${right.length} calculated rows`;
  for (let at = 0; at < left.length; at += 1) {
    const keys = [...new Set([...Object.keys(left[at]), ...Object.keys(right[at])])].sort();
    const differing = keys.filter((key) => {
      const a = left[at][key] ?? null;
      const b = right[at][key] ?? null;
      return !(amounts.includes(key) && a !== null && b !== null ? sameAmount(a, b) : a === b);
    }).map((key) => `${key} ${JSON.stringify(left[at][key] ?? null)}/${JSON.stringify(right[at][key] ?? null)}`);
    if (differing.length) return `${String(left[at].company_code)}: ${differing.join(' ')} (stored/calculated)`.slice(0, 300);
  }
  return 'no row differs';
}

const COVERAGE_FIELDS = ['source_invoice_count', 'pair_rows', 'ambiguous_invoices'] as const;

// Names the companies whose stored coverage differs from the calculated one (stored/calculated counts, never amounts),
// so a failed publish says where to look. When no company differs by value the rows themselves are the problem.
export function coverageHints(stored: any[], calculated: any[], limit = 8): string {
  const find = (rows: any[]): Map<string, any> => new Map(rows.map((row) => [String(row.company_code), row]));
  const left = find(stored);
  const right = find(calculated);
  const hints: string[] = [];
  for (const company of [...new Set([...left.keys(), ...right.keys()])].sort()) {
    const a = left.get(company);
    const b = right.get(company);
    if (!a) hints.push(`${company} only calculated`);
    else if (!b) hints.push(`${company} only stored`);
    else {
      const differing = COVERAGE_FIELDS.filter((field) => Number(a[field]) !== Number(b[field]))
        .map((field) => `${field} ${Number(a[field])}/${Number(b[field])}`);
      if (differing.length) hints.push(`${company} ${differing.join(' ')}`);
    }
  }
  if (!hints.length) {
    const columns = (rows: any[]): string => Object.keys(rows[0] ?? {}).filter((key) => key !== 'load_id').join(',');
    // Counts and company codes only. Show the first pair of rows (in the same order the check uses) that the check calls different.
    const fields = ['source_invoice_count', 'pair_rows', 'ambiguous_invoices'];
    const a = normalize(stored, [...fields]);
    const b = normalize(calculated, [...fields]);
    const at = a.findIndex((row, index) => !b[index] || stable(row) !== stable(b[index]));
    const first = at < 0 ? 'rows equal after ordering' : `row ${at}: stored ${stable(a[at])} / calculated ${b[at] ? stable(b[at]) : 'none'}`;
    return `no company differs by value (${left.size} stored, ${right.size} calculated rows; columns stored ${columns(stored)} / calculated ${columns(calculated)}; ${first})`.slice(0, 420);
  }
  return `${hints.slice(0, limit).join('; ')}${hints.length > limit ? `; and ${hints.length - limit} more` : ''} (stored/calculated)`;
}

const PAIR_FIELDS = ['document_key', 'line_key', 'account_key', 'fiscal_year', 'document_number', 'document_item',
  'received_date', 'invoice_date', 'days'] as const;

// Rows are matched by their key, not sorted: a company can hold very many pairs.
function samePairs(stored: any[], calculated: TimingPublication['pairs']): boolean {
  if (stored.length !== calculated.length) return false;
  const byKey = new Map(calculated.map((row) => [row.pair_key, row]));
  return stored.every((row) => {
    const other: any = byKey.get(row.pair_key);
    return Boolean(other) && PAIR_FIELDS.every((field) => (row[field] ?? null) === (other[field] ?? null));
  });
}

// The stored pairs against the calculated ones, and against the company figures they stand behind: the same rows, and the
// same counts, median and exceptions worked out again from what is stored. One company is held at a time.
async function checkPairs(db: any, load_id: string, expected: TimingPublication): Promise<void> {
  const { SELECT } = (cds as any).ql;
  const calculated = new Map<string, TimingPublication['pairs']>();
  for (const row of expected.pairs) addTo(calculated, row.company_code, row);
  const [{ total }] = await db.run(SELECT.from('jod.core.TimingPairs').columns('count(*) as total').where({ load_id }));
  if (Number(total) !== expected.pairs.length) {
    throw new Error(`Timing CORE pairs differ from the calculated results: ${Number(total)} stored rows, ${expected.pairs.length} calculated rows`);
  }
  for (const group of expected.groups) {
    const { company_code } = group;
    const rows = await db.run(SELECT.from('jod.core.TimingPairs').where({ load_id, company_code }));
    if (!samePairs(rows, calculated.get(company_code) ?? [])) {
      throw new Error(`Timing CORE pairs differ from the calculated results for company ${company_code}`);
    }
    const again = calculateInvoiceTiming(rows.map((row: any) => [row.received_date, row.invoice_date] as const), group.ambiguous_invoices);
    const figures = ['measured', 'unknown', 'ambiguous_invoices', 'median_days', 'exception_count', 'earliest_exception_days',
      'latest_exception_days'] as const;
    const differing = figures.filter((field) => String(again[field]) !== String(group[field]));
    if (differing.length) throw new Error(`Timing CORE pairs do not add up to the figures of company ${company_code}: ${differing.join(', ')}`);
  }
}

function controls(coverage: TimingPublication['coverage']): TimingControl[] {
  return coverage.map((row) => ({ company_code: row.company_code, period: 'ALL', basis: 'INVOICE', currency: 'XXX',
    lines: row.source_invoice_count, total: '0' }));
}

export function stageTiming(db: any, load_id: string, expected: TimingPublication): Promise<Staged> {
  const { SELECT } = (cds as any).ql;
  return stageMeasure(db, 'invoice-timing', load_id, controls(expected.coverage) as unknown as ControlTotal[], async () => {
    const [coverage, groups] = await Promise.all([
      db.run(SELECT.from('jod.core.TimingCoverage').where({ load_id })),
      db.run(SELECT.from('jod.core.TimingGroups').where({ load_id })),
    ]);
    if (!sameRows(coverage, expected.coverage, ['source_invoice_count', 'pair_rows', 'ambiguous_invoices'])) {
      throw new Error(`Timing CORE coverage differs from the calculated results: ${coverageHints(coverage, expected.coverage)}`);
    }
    if (!sameRows(groups, expected.groups, ['measured', 'unknown', 'ambiguous_invoices', 'exception_count',
      'earliest_exception_days', 'latest_exception_days'], ['median_days'])) {
      throw new Error(`Timing CORE groups differ from the calculated results: ${firstDifference(groups, expected.groups,
        ['measured', 'unknown', 'ambiguous_invoices', 'exception_count', 'earliest_exception_days', 'latest_exception_days'], ['median_days'])}`);
    }
    await checkPairs(db, load_id, expected);
    return controls(coverage.map(({ load_id: _load, ...row }: any) => row)) as unknown as ControlTotal[];
  });
}

export const publishTiming = (db: any, version: number): Promise<void> => publishMeasure(db, 'invoice-timing', version);
export const rollbackTiming = (db: any): Promise<number> => rollbackMeasure(db, 'invoice-timing');
