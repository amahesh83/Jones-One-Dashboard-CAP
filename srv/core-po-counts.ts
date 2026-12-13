import cds from '@sap/cds';
import { calculatePoCounts, calculateVendorPoCounts, type PoCountOptions, type VendorPoCountOptions, type PoLine, type VendorPoLine } from './measures/po-counts.ts';

export interface PoCountResult {
  coverage: Array<{ company_code: string; date_from: string; date_to: string; f07_source_rows: number; vendor_source_rows: number }>;
  groups: ReturnType<typeof calculatePoCounts>;
  vendor_po_counts: ReturnType<typeof calculateVendorPoCounts>;
}

export interface PoCountSourceControl {
  company_code: string;
  date_from: string;
  date_to: string;
  complete: boolean;
  row_count: number;
}

export interface PoCountSourceControls {
  f07: PoCountSourceControl[];
  vendors: PoCountSourceControl[];
}

function sameScope(left: PoCountOptions, right: PoCountOptions): boolean {
  return JSON.stringify([...left.companies].sort()) === JSON.stringify([...right.companies].sort()) &&
    left.date_from === right.date_from && left.date_to === right.date_to &&
    left.settings.metric_revision === right.settings.metric_revision &&
    JSON.stringify([...left.settings.categories].sort()) === JSON.stringify([...right.settings.categories].sort()) &&
    JSON.stringify([...left.settings.included_states].sort()) === JSON.stringify([...right.settings.included_states].sort());
}

function sourceCounts(controls: PoCountSourceControl[], options: PoCountOptions, name: string): Map<string, number> {
  if (!Array.isArray(controls)) throw new Error(`${name} source controls required`);
  const result = new Map<string, number>();
  for (const control of controls) {
    if (!control || !options.companies.includes(control.company_code) || control.date_from !== options.date_from ||
        control.date_to !== options.date_to || control.complete !== true || !Number.isSafeInteger(control.row_count) ||
        control.row_count < 0 || result.has(control.company_code)) {
      throw new Error(`Invalid or incomplete ${name} source control`);
    }
    result.set(control.company_code, control.row_count);
  }
  if (result.size !== options.companies.length || options.companies.some((company) => !result.has(company))) {
    throw new Error(`Missing ${name} source control`);
  }
  return result;
}

function rowsInScope(rows: Array<PoLine | VendorPoLine>, options: PoCountOptions): Map<string, number> {
  const counts = new Map(options.companies.map((company) => [company, 0]));
  for (const row of rows) {
    if (counts.has(row.company_code) && row.document_date >= options.date_from && row.document_date <= options.date_to) {
      counts.set(row.company_code, counts.get(row.company_code)! + 1);
    }
  }
  return counts;
}

function requireSourceCounts(rows: Array<PoLine | VendorPoLine>, controls: PoCountSourceControl[], options: PoCountOptions, name: string): Map<string, number> {
  const expected = sourceCounts(controls, options, name);
  const actual = rowsInScope(rows, options);
  for (const company of options.companies) {
    if (expected.get(company) !== actual.get(company)) throw new Error(`${name} source row count does not match canonical input`);
  }
  return expected;
}

export async function buildPoCounts(
  db: any, load_id: string, rows: PoLine[], vendorRows: VendorPoLine[], options: PoCountOptions,
  vendorOptions: VendorPoCountOptions, controls: PoCountSourceControls,
): Promise<PoCountResult> {
  const { SELECT, INSERT } = (cds as any).ql;
  const [load] = await db.run(SELECT.from('jod.raw.Loads').where({ load_id }));
  if (!load) throw new Error('Unknown load');
  if (load.source !== 'synthetic') throw new Error('PO count publication accepts synthetic canonical ledgers only');
  if (!sameScope(options, vendorOptions)) throw new Error('F07 and vendor PO count scopes must match');
  const f07SourceRows = requireSourceCounts(rows, controls?.f07, options, 'F07');
  const vendorSourceRows = requireSourceCounts(vendorRows, controls?.vendors, vendorOptions, 'Vendor');

  const masters = await db.run(SELECT.from('jod.raw.T001').where({ load_id, source: load.source, MANDT: load.client }));
  const companies = new Set(masters.map((row: any) => row.BUKRS));
  for (const company of [...options.companies, ...rows.map((row) => row.company_code), ...vendorRows.map((row) => row.company_code)]) {
    if (!companies.has(company)) throw new Error('PO count company is missing from this load');
  }

  const eligibleVendors = new Set(vendorRows.filter((row) => options.companies.includes(row.company_code) &&
    options.settings.categories.includes(row.document_category) && options.settings.included_states.includes(row.item_state) &&
    row.item_state !== 'DELETED' && row.document_date >= options.date_from && row.document_date <= options.date_to)
    .map((row) => row.vendor_code));
  if ([...eligibleVendors].some((vendor) => !vendorOptions.vendors.includes(vendor))) {
    throw new Error('Vendor PO selection omits eligible source vendors');
  }

  const result: PoCountResult = {
    coverage: options.companies.map((company_code) => ({
      company_code, date_from: options.date_from, date_to: options.date_to,
      f07_source_rows: f07SourceRows.get(company_code)!, vendor_source_rows: vendorSourceRows.get(company_code)!,
    })),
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
