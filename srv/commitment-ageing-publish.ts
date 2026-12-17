import cds from '@sap/cds';
import { addDecimal, parseDecimal, toFixedDecimal } from './measures/decimal.ts';
import type { ControlTotal } from './invoiced.ts';
import { publishMeasure, rollbackMeasure, stageMeasure, type Staged } from './publish.ts';
import type { CommitmentAgeingPublication } from './core-commitment-ageing.ts';

type CoverageControl = Omit<ControlTotal, 'basis'> & { basis: string };

// A row read back from the database can arrive with its columns in a different order, a Date
// column as a JS Date or ISO timestamp, a Boolean as true/false or 1/0, and an Integer as a
// string; the calculated rows are plain objects in the measure's own field order. Canonicalize
// both sides by field name and in a fixed key order so only the values are compared.
const DECIMAL_FIELDS = new Set(['open_commitment', 'open_document', 'open_local']);
const NUMBER_FIELDS = new Set(['age_days', 'included_lines', 'lines_outside_window', 'max_lookback_days', 'lines']);
const DATE_FIELDS = new Set(['business_date', 'document_date']);
const BOOLEAN_FIELDS = new Set(['lines_truncated']);

function canonicalDate(value: unknown): string {
  if (value instanceof Date) {
    return Number.isFinite(value.getTime()) ? value.toISOString().slice(0, 10) : String(value);
  }
  return String(value).slice(0, 10);
}

function canonicalValue(field: string, value: unknown): unknown {
  if (value === null || value === undefined) return null;
  if (DECIMAL_FIELDS.has(field)) return toFixedDecimal(parseDecimal(String(value)), 6);
  if (NUMBER_FIELDS.has(field)) return Number(value);
  if (DATE_FIELDS.has(field)) return canonicalDate(value);
  if (BOOLEAN_FIELDS.has(field)) {
    if (typeof value === 'boolean') return value;
    if (typeof value === 'number') return value !== 0;
    if (typeof value === 'string') return value === 'true' || value === '1';
    return value;
  }
  return value;
}

function canonicalRow(row: any): Record<string, unknown> {
  const fields: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(row)) {
    if (key.toLowerCase() === 'load_id') continue;
    fields[key] = value;
  }
  const result: Record<string, unknown> = {};
  for (const key of Object.keys(fields).sort()) result[key] = canonicalValue(key, fields[key]);
  return result;
}

function matches(actual: any[], expected: any[]): boolean {
  const canonical = (rows: any[]) => rows.map(canonicalRow)
    .sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
  return JSON.stringify(canonical(actual)) === JSON.stringify(canonical(expected));
}

function totals(groups: CommitmentAgeingPublication['groups'], coverage: CommitmentAgeingPublication['coverage']): CoverageControl[] {
  const grouped = new Map<string, any>();
  for (const row of groups) {
    const key = [row.company_code, row.basis, row.currency].join('\0');
    const total = grouped.get(key) ?? { company_code: row.company_code, period: 'ALL', basis: row.basis,
      currency: row.currency, lines: 0, total: '0' };
    total.lines += row.lines;
    total.total = toFixedDecimal(addDecimal(parseDecimal(total.total), parseDecimal(row.open_commitment)), 6);
    grouped.set(key, total);
  }
  const markers = coverage.map(({ company_code, included_lines, lines_outside_window }) => ({
    company_code, period: 'ALL', basis: 'AGEING', currency: 'XXX', lines: included_lines + lines_outside_window, total: '0',
  }));
  return [...grouped.values(), ...markers];
}

export function stageCommitmentAgeing(db: any, load_id: string, expected: CommitmentAgeingPublication): Promise<Staged> {
  const { SELECT } = (cds as any).ql;
  return stageMeasure(db, 'commitment-ageing', load_id, totals(expected.groups, expected.coverage) as unknown as ControlTotal[], async () => {
    const [coverage, groups, lines] = await Promise.all([
      db.run(SELECT.from('jod.core.CommitmentAgeingCoverage').where({ load_id })),
      db.run(SELECT.from('jod.core.CommitmentAgeingGroups').where({ load_id })),
      db.run(SELECT.from('jod.core.CommitmentAgeingLines').where({ load_id })),
    ]);
    if (!matches(coverage, expected.coverage)) throw new Error('Commitment ageing CORE coverage differs from the calculated results');
    if (!matches(groups, expected.groups)) throw new Error('Commitment ageing CORE groups differ from the calculated results');
    if (!matches(lines, expected.lines)) throw new Error('Commitment ageing CORE lines differ from the calculated results');
    return totals(groups.map(({ load_id: _load, ...row }: any) => row),
      coverage.map(({ load_id: _load, ...row }: any) => row)) as unknown as ControlTotal[];
  });
}

export const publishCommitmentAgeing = (db: any, version: number): Promise<void> =>
  publishMeasure(db, 'commitment-ageing', version);
export const rollbackCommitmentAgeing = (db: any): Promise<number> => rollbackMeasure(db, 'commitment-ageing');
