import cds from '@sap/cds';
import { publishMeasure, rollbackMeasure, stageMeasure, type Staged } from './publish.ts';
import type { ControlTotal } from './invoiced.ts';
import type { PoCountResult } from './core-po-counts.ts';

type CoverageControl = Omit<ControlTotal, 'basis'> & { basis: string };

function coverageControls(rows: PoCountResult['coverage']): CoverageControl[] {
  return rows.map(({ company_code }) => ({ company_code, period: 'ALL', basis: 'COVERAGE', currency: 'XXX', lines: 1, total: '0' }));
}

function matches(actual: any[], expected: any[]): boolean {
  const canonical = (row: any) => {
    const { load_id: _load, ...fields } = row;
    return { ...fields,
    ...(row.date_from !== undefined ? { date_from: String(row.date_from).slice(0, 10), date_to: String(row.date_to).slice(0, 10) } : {}),
    ...(row.po_headers !== undefined ? { po_headers: Number(row.po_headers), po_lines: Number(row.po_lines) } : {}),
    ...(row.po_count !== undefined ? { po_count: Number(row.po_count) } : {}),
    };
  };
  const sort = (a: any, b: any) => JSON.stringify(a).localeCompare(JSON.stringify(b));
  return JSON.stringify(actual.map(canonical).sort(sort)) === JSON.stringify(expected.map(canonical).sort(sort));
}

export function stagePoCounts(db: any, load_id: string, expected: PoCountResult): Promise<Staged> {
  const { SELECT } = (cds as any).ql;
  return stageMeasure(db, 'po-counts', load_id, coverageControls(expected.coverage) as unknown as ControlTotal[], async () => {
    const [coverage, groups, vendors] = await Promise.all([
      db.run(SELECT.from('jod.core.PoCountCoverage').where({ load_id })),
      db.run(SELECT.from('jod.core.PoCountGroups').where({ load_id })),
      db.run(SELECT.from('jod.core.VendorPoCountGroups').where({ load_id })),
    ]);
    if (!matches(coverage, expected.coverage) || !matches(groups, expected.groups) ||
      !matches(vendors, expected.vendor_po_counts)) throw new Error('PO count CORE rows differ from the calculated results');
    return coverageControls(coverage) as unknown as ControlTotal[];
  });
}

export const publishPoCounts = (db: any, version: number): Promise<void> => publishMeasure(db, 'po-counts', version);
export const rollbackPoCounts = (db: any): Promise<number> => rollbackMeasure(db, 'po-counts');
