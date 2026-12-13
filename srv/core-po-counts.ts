import cds from '@sap/cds';
import { calculatePoCounts, calculateVendorPoCounts, type PoCountOptions, type VendorPoCountOptions, type PoLine, type VendorPoLine } from './measures/po-counts.ts';

export interface PoCountResult {
  coverage: Array<{ company_code: string; date_from: string; date_to: string }>;
  groups: ReturnType<typeof calculatePoCounts>;
  vendor_po_counts: ReturnType<typeof calculateVendorPoCounts>;
}

function sameScope(left: PoCountOptions, right: PoCountOptions): boolean {
  return JSON.stringify([...left.companies].sort()) === JSON.stringify([...right.companies].sort()) &&
    left.date_from === right.date_from && left.date_to === right.date_to &&
    left.settings.metric_revision === right.settings.metric_revision &&
    JSON.stringify([...left.settings.categories].sort()) === JSON.stringify([...right.settings.categories].sort()) &&
    JSON.stringify([...left.settings.included_states].sort()) === JSON.stringify([...right.settings.included_states].sort());
}

export async function buildPoCounts(
  db: any, load_id: string, rows: PoLine[], vendorRows: VendorPoLine[], options: PoCountOptions,
  vendorOptions: VendorPoCountOptions,
): Promise<PoCountResult> {
  const { SELECT, INSERT } = (cds as any).ql;
  const [load] = await db.run(SELECT.from('jod.raw.Loads').where({ load_id }));
  if (!load) throw new Error('Unknown load');
  if (load.source !== 'synthetic') throw new Error('PO count publication accepts synthetic canonical ledgers only');
  if (!sameScope(options, vendorOptions)) throw new Error('F07 and vendor PO count scopes must match');

  const masters = await db.run(SELECT.from('jod.raw.T001').where({ load_id, source: load.source, MANDT: load.client }));
  const companies = new Set(masters.map((row: any) => row.BUKRS));
  for (const company of [...options.companies, ...rows.map((row) => row.company_code), ...vendorRows.map((row) => row.company_code)]) {
    if (!companies.has(company)) throw new Error('PO count company is missing from this load');
  }

  const result: PoCountResult = {
    coverage: options.companies.map((company_code) => ({ company_code, date_from: options.date_from, date_to: options.date_to })),
    groups: calculatePoCounts(rows, options),
    vendor_po_counts: calculateVendorPoCounts(vendorRows, vendorOptions),
  };
  await db.tx(async (tx: any) => {
    if (result.coverage.length) await tx.run(INSERT.into('jod.core.PoCountCoverage').entries(result.coverage.map((row) => ({ load_id, ...row }))));
    if (result.groups.length) await tx.run(INSERT.into('jod.core.PoCountGroups').entries(result.groups.map((row) => ({ load_id, ...row }))));
    if (result.vendor_po_counts.length) await tx.run(INSERT.into('jod.core.VendorPoCountGroups').entries(
      result.vendor_po_counts.map((row) => ({ load_id, ...row }))));
  });
  return result;
}
