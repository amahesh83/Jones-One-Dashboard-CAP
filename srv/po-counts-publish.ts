import cds from '@sap/cds';
import { publishMeasure, rollbackMeasure, stageMeasure, type Staged } from './publish.ts';
import type { ControlTotal } from './invoiced.ts';
import type { PoCountResult } from './core-po-counts.ts';

type CoverageControl = Omit<ControlTotal, 'basis'> & { basis: string };

function coverageControls(rows: PoCountResult['coverage']): CoverageControl[] {
  return rows.map(({ company_code }) => ({ company_code, period: 'ALL', basis: 'COVERAGE', currency: 'XXX', lines: 1, total: '0' }));
}

// The CORE read-back and the calculated result are the same rows in two shapes: a database driver may
// answer a column in upper case, an Integer as a string, a Date column as a JS Date or ISO timestamp,
// and a CHAR/NVARCHAR code with padding, and neither side's field order says anything. Canonicalize
// both sides the same way before comparing: keys in lower case (a case-colliding duplicate key is an
// invalid marker, never last-wins), counts as exact safe integers (an invalid or blank count stays
// an invalid marker, never Number('') = 0 or NaN = JSON null), dates as UTC ISO days parsed from the
// full timestamp with zone-less times taken as UTC, codes trimmed, fields in a fixed order. Counts are
// exact integers here — PO counts carry no amounts, so there is nothing to round.
const INTEGER_FIELDS = new Set(['po_headers', 'po_lines', 'po_count', 'f07_source_rows', 'vendor_source_rows']);
const DATE_FIELDS = new Set(['date_from', 'date_to']);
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

export function canonicalPoCountRow(row: any): Record<string, unknown> {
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
    const value = fields[key];
    if (DATE_FIELDS.has(key)) {
      result[key] = canonicalDate(value);
    } else if (INTEGER_FIELDS.has(key)) {
      result[key] = canonicalInteger(value);
    } else if (typeof value === 'string') {
      result[key] = value.trim();
    } else {
      result[key] = value;
    }
  }
  return result;
}

export function poCountRowsMatch(actual: any[], expected: any[]): boolean {
  const sort = (a: any, b: any) => JSON.stringify(a).localeCompare(JSON.stringify(b));
  return JSON.stringify(actual.map(canonicalPoCountRow).sort(sort)) === JSON.stringify(expected.map(canonicalPoCountRow).sort(sort));
}

const KEY_FIELDS: Record<string, string[]> = {
  coverage: ['company_code'],
  groups: ['company_code'],
  vendors: ['company_code', 'vendor_code', 'currency'],
};

function datasetDiagnostic(name: string, actual: any[], expected: any[]): string {
  const keyOf = (row: Record<string, unknown>) => JSON.stringify(KEY_FIELDS[name].map((field) => row[field] ?? null));
  const byKey = (rows: any[]) => {
    const groups = new Map<string, string[]>();
    for (const row of rows) {
      const canonical = canonicalPoCountRow(row);
      const key = keyOf(canonical);
      const list = groups.get(key);
      if (list) list.push(JSON.stringify(canonical));
      else groups.set(key, [JSON.stringify(canonical)]);
    }
    return groups;
  };
  const core = byKey(actual);
  const calc = byKey(expected);
  const duplicates = (rows: any[], groups: Map<string, string[]>) => rows.length - groups.size;
  let onlyCore = 0;
  let onlyCalc = 0;
  let differing = 0;
  for (const [key, coreRows] of core) {
    const calcRows = calc.get(key);
    if (!calcRows) onlyCore += 1;
    else if ([...coreRows].sort().join('\n') !== [...calcRows].sort().join('\n')) differing += 1;
  }
  for (const key of calc.keys()) if (!core.has(key)) onlyCalc += 1;
  return `${name}: coreRows=${actual.length} calcRows=${expected.length} onlyCore=${onlyCore} onlyCalc=${onlyCalc} differing=${differing} dupCore=${duplicates(actual, core)} dupCalc=${duplicates(expected, calc)}`;
}

/**
 * What differs between the CORE rows and the calculated result, as counts only: row and group counts per
 * dataset (coverage, PO header/line groups, vendor groups) split into only-in-CORE, only-in-calculated,
 * same key with different values, and duplicate keys on either side. Never a vendor code, a company
 * value as data, or a count value from a row — the refusal stays, only its reason becomes diagnosable.
 */
export function poCountsMismatchDiagnostic(
  core: { coverage: any[]; groups: any[]; vendors: any[] },
  expected: PoCountResult,
): string {
  return [
    datasetDiagnostic('coverage', core.coverage, expected.coverage),
    datasetDiagnostic('groups', core.groups, expected.groups),
    datasetDiagnostic('vendors', core.vendors, expected.vendor_po_counts),
  ].join('; ');
}

export function stagePoCounts(db: any, load_id: string, expected: PoCountResult): Promise<Staged> {
  const { SELECT } = (cds as any).ql;
  return stageMeasure(db, 'po-counts', load_id, coverageControls(expected.coverage) as unknown as ControlTotal[], async () => {
    const [coverage, groups, vendors] = await Promise.all([
      db.run(SELECT.from('jod.core.PoCountCoverage').where({ load_id })),
      db.run(SELECT.from('jod.core.PoCountGroups').where({ load_id })),
      db.run(SELECT.from('jod.core.VendorPoCountGroups').where({ load_id })),
    ]);
    if (!poCountRowsMatch(coverage, expected.coverage) || !poCountRowsMatch(groups, expected.groups) ||
      !poCountRowsMatch(vendors, expected.vendor_po_counts)) {
      throw new Error(`PO count CORE rows differ from the calculated results (${poCountsMismatchDiagnostic({ coverage, groups, vendors }, expected)})`);
    }
    return coverageControls(coverage.map(canonicalPoCountRow) as unknown as PoCountResult['coverage']) as unknown as ControlTotal[];
  });
}

export const publishPoCounts = (db: any, version: number): Promise<void> => publishMeasure(db, 'po-counts', version);
export const rollbackPoCounts = (db: any): Promise<number> => rollbackMeasure(db, 'po-counts');
