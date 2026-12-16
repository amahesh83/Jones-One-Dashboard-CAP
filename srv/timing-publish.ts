import cds from '@sap/cds';
import { sameAmount, type ControlTotal } from './invoiced.ts';
import { publishMeasure, rollbackMeasure, stageMeasure, type Staged } from './publish.ts';
import type { TimingPublication } from './core-timing.ts';

type TimingControl = Omit<ControlTotal, 'basis'> & { basis: string };

const normalize = (rows: any[], numeric: string[], amounts: string[] = []): any[] => rows.map((row) => {
  const { load_id: _load, ...fields } = row;
  const result = { ...fields };
  for (const name of numeric) if (result[name] !== null && result[name] !== undefined) result[name] = Number(result[name]);
  for (const name of amounts) {
    if (result[name] !== null && result[name] !== undefined) result[name] = String(result[name]);
  }
  return result;
}).sort((left, right) => JSON.stringify(left).localeCompare(JSON.stringify(right)));

function sameRows(actual: any[], expected: any[], numeric: string[], amounts: string[] = []): boolean {
  const left = normalize(actual, numeric, amounts);
  const right = normalize(expected, numeric, amounts);
  if (left.length !== right.length) return false;
  return left.every((row, index) => Object.keys(row).every((key) => {
    if (amounts.includes(key) && row[key] !== null && right[index][key] !== null) return sameAmount(row[key], right[index][key]);
    return row[key] === right[index][key];
  }));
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
  if (!hints.length) return `no company differs by value (${left.size} stored, ${right.size} calculated rows)`;
  return `${hints.slice(0, limit).join('; ')}${hints.length > limit ? `; and ${hints.length - limit} more` : ''} (stored/calculated)`;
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
      throw new Error('Timing CORE groups differ from the calculated results');
    }
    return controls(coverage.map(({ load_id: _load, ...row }: any) => row)) as unknown as ControlTotal[];
  });
}

export const publishTiming = (db: any, version: number): Promise<void> => publishMeasure(db, 'invoice-timing', version);
export const rollbackTiming = (db: any): Promise<number> => rollbackMeasure(db, 'invoice-timing');
