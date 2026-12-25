import cds from '@sap/cds';
import { addDecimal, parseDecimal, toFixedDecimal } from './measures/decimal.ts';
import { stageCommitmentAgeingEur } from './commitment-ageing-eur.ts';
import type { ControlTotal } from './invoiced.ts';
import { publishMeasure, rollbackMeasure, stageMeasure, type Staged } from './publish.ts';
import type { CommitmentAgeingPublication } from './core-commitment-ageing.ts';

type CoverageControl = Omit<ControlTotal, 'basis'> & { basis: string };

// The CORE read-back and the calculated result are the same rows in two shapes: a database
// driver may return a column in a different order or case, an Integer as a string, a Date column
// as a JS Date or timestamp with a zone, and a Boolean as true/false, 1/0 or their text; the
// calculated rows are plain objects in the measure's own field order. Canonicalize both sides
// the same way before comparing (same rules as srv/po-counts-publish.ts): keys in lower case (a
// case-colliding duplicate key is an invalid marker, never last-wins), counts as exact safe
// integers (blank or garbage is an invalid marker, never Number('') = 0 or NaN = JSON null),
// dates projected to their UTC day, booleans strictly recognised, codes trimmed, fields in a
// fixed order.
const DATE_ONLY = /^(\d{4})-(\d{2})-(\d{2})$/;
const TIMESTAMP = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,9}))?)?(Z|z|[+-]\d{2}:?\d{2})?$/;

const invalid = (value: unknown): { invalid: string } => ({
  invalid: `${typeof value}:${value === undefined ? 'undefined' : String(value)}`,
});

function validCalendarDay(year: string, month: string, day: string): boolean {
  const parsed = new Date(`${year}-${month}-${day}T00:00:00.000Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === `${year}-${month}-${day}`;
}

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

function canonicalDate(value: unknown): string | { invalid: string } {
  if (value instanceof Date) {
    return Number.isFinite(value.getTime()) ? value.toISOString().slice(0, 10) : invalid(value);
  }
  if (typeof value === 'string') {
    const dateOnly = DATE_ONLY.exec(value);
    if (dateOnly) {
      const [, year, month, day] = dateOnly;
      return validCalendarDay(year, month, day) ? value : invalid(value);
    }
    const stamp = TIMESTAMP.exec(value);
    if (stamp) {
      const [, year, month, day, hour, minute, second = '00', fraction = '', zone] = stamp;
      if (Number(hour) > 23 || Number(minute) > 59 || Number(second) > 59 || !validCalendarDay(year, month, day)) {
        return invalid(value);
      }
      const millis = (fraction + '000').slice(0, 3);
      let offset = 'Z';
      if (zone && zone !== 'Z' && zone !== 'z') {
        const digits = zone.slice(1).replace(':', '');
        if (Number(digits.slice(0, 2)) > 23 || Number(digits.slice(2, 4)) > 59) return invalid(value);
        offset = `${zone[0]}${digits.slice(0, 2)}:${digits.slice(2, 4)}`;
      }
      const iso = `${year}-${month}-${day}T${hour}:${minute}:${second}.${millis}${offset}`;
      const parsed = new Date(iso);
      return Number.isFinite(parsed.getTime()) ? parsed.toISOString().slice(0, 10) : invalid(value);
    }
  }
  return invalid(value);
}

function canonicalBoolean(value: unknown): boolean | { invalid: string } {
  if (typeof value === 'boolean') return value;
  if (typeof value === 'number') {
    if (value === 0) return false;
    if (value === 1) return true;
    return invalid(value);
  }
  if (typeof value === 'string') {
    const text = value.trim().toLowerCase();
    if (text === 'true' || text === '1') return true;
    if (text === 'false' || text === '0') return false;
  }
  return invalid(value);
}

const DECIMAL_FIELDS = new Set(['open_commitment', 'open_document', 'open_local']);
const NUMBER_FIELDS = new Set(['age_days', 'included_lines', 'lines_outside_window', 'max_lookback_days', 'lines']);
const DATE_FIELDS = new Set(['business_date', 'document_date']);
const BOOLEAN_FIELDS = new Set(['lines_truncated']);

function canonicalValue(field: string, value: unknown): unknown {
  if (value === null || value === undefined) return null;
  if (DECIMAL_FIELDS.has(field)) {
    try {
      return toFixedDecimal(parseDecimal(String(value).trim()), 6);
    } catch {
      return invalid(value);
    }
  }
  if (NUMBER_FIELDS.has(field)) return canonicalInteger(value);
  if (DATE_FIELDS.has(field)) return canonicalDate(value);
  if (BOOLEAN_FIELDS.has(field)) return canonicalBoolean(value);
  return typeof value === 'string' ? value.trim() : value;
}

function canonicalRow(row: any): Record<string, unknown> {
  const fields: Record<string, unknown> = {};
  const collisions = new Map<string, unknown[]>();
  for (const [rawKey, value] of Object.entries(row)) {
    const key = rawKey.toLowerCase();
    if (key === 'load_id') continue;
    if (Object.prototype.hasOwnProperty.call(fields, key)) {
      const values = collisions.get(key) ?? [fields[key]];
      values.push(value);
      collisions.set(key, values);
    } else {
      fields[key] = value;
    }
  }
  const result: Record<string, unknown> = {};
  for (const key of [...new Set([...Object.keys(fields), ...collisions.keys()])].sort()) {
    if (collisions.has(key)) {
      result[key] = { collision: collisions.get(key)!.map(invalid) };
      continue;
    }
    result[key] = canonicalValue(key, fields[key]);
  }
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

/** The columns of a stored line that the calculation gave; the EUR columns are checked by the EUR checks. */
const LINE_COLUMNS = ['company_code', 'document_key', 'line_key', 'currency_document', 'currency_local', 'category',
  'document_date', 'age_days', 'bucket', 'open_document', 'open_local'];

export async function stageCommitmentAgeing(db: any, load_id: string, expected: CommitmentAgeingPublication): Promise<Staged> {
  const { SELECT } = (cds as any).ql;
  const staged = await stageMeasure(db, 'commitment-ageing', load_id, totals(expected.groups, expected.coverage) as unknown as ControlTotal[], async () => {
    const [coverage, groups, lines] = await Promise.all([
      db.run(SELECT.from('jod.core.CommitmentAgeingCoverage').where({ load_id })),
      db.run(SELECT.from('jod.core.CommitmentAgeingGroups').where({ load_id })),
      db.run(SELECT.from('jod.core.CommitmentAgeingLines').columns(...LINE_COLUMNS).where({ load_id })),
    ]);
    if (!matches(coverage, expected.coverage)) throw new Error('Commitment ageing CORE coverage differs from the calculated results');
    if (!matches(groups, expected.groups)) throw new Error('Commitment ageing CORE groups differ from the calculated results');
    if (!matches(lines, expected.lines)) throw new Error('Commitment ageing CORE lines differ from the calculated results');
    return totals(groups.map(canonicalRow) as unknown as CommitmentAgeingPublication['groups'],
      coverage.map(canonicalRow) as unknown as CommitmentAgeingPublication['coverage']) as unknown as ControlTotal[];
  });
  await stageCommitmentAgeingEur(db, staged.version, load_id);
  return staged;
}

export const publishCommitmentAgeing = (db: any, version: number): Promise<void> =>
  publishMeasure(db, 'commitment-ageing', version);
export const rollbackCommitmentAgeing = (db: any): Promise<number> => rollbackMeasure(db, 'commitment-ageing');
