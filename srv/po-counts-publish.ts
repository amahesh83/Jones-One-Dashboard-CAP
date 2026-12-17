import cds from '@sap/cds';
import { publishMeasure, rollbackMeasure, stageMeasure, type Staged } from './publish.ts';
import type { ControlTotal } from './invoiced.ts';
import type { PoCountResult } from './core-po-counts.ts';

type CoverageControl = Omit<ControlTotal, 'basis'> & { basis: string };

function coverageControls(rows: PoCountResult['coverage']): CoverageControl[] {
  return rows.map(({ company_code }) => ({ company_code, period: 'ALL', basis: 'COVERAGE', currency: 'XXX', lines: 1, total: '0' }));
}

// The CORE read-back and the calculated result are the same rows in two shapes: a database driver may
// answer an Integer as a string, a Date column as a JS Date, and a CHAR/NVARCHAR code with padding, and
// neither side's field order says anything. Canonicalize both sides the same way before comparing:
// counts as numbers (coverage source rows included — they were once left raw, so a string answer from
// the driver read as a different row), dates as ISO days, codes trimmed, fields in a fixed order.
// Counts are exact integers here — PO counts carry no amounts, so there is nothing to round.
const INTEGER_FIELDS = new Set(['po_headers', 'po_lines', 'po_count', 'f07_source_rows', 'vendor_source_rows']);
const DATE_FIELDS = new Set(['date_from', 'date_to']);

export function canonicalPoCountRow(row: any): Record<string, unknown> {
  const { load_id: _load, ...fields } = row;
  const result: Record<string, unknown> = {};
  for (const key of Object.keys(fields).sort()) {
    const value = fields[key];
    if (DATE_FIELDS.has(key)) {
      result[key] = value instanceof Date ? value.toISOString().slice(0, 10) : String(value).slice(0, 10);
    } else if (INTEGER_FIELDS.has(key)) {
      result[key] = Number(value);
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
