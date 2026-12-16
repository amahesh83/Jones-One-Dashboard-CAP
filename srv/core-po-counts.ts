import cds from '@sap/cds';
import { openLedgerInput } from './core-open-commitment.ts';
import { ledgerNotes, type LedgerExclusion } from './po-ledger.ts';
import { ledgerDataNotes, persistLedgerProblems } from './po-reconciliation.ts';
import { calculatePoCounts, calculateVendorPoCounts, NO_SUPPLIER, type PoCountOptions, type VendorPoCountOptions, type PoLine, type VendorPoLine } from './measures/po-counts.ts';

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

/**
 * A per-company count control matches directly, or after the listed rows of the company are taken out
 * (docs/blank-source-values.md §12 D2: publish without the listed rows, reconcile the rest). Never negative:
 * a source count smaller than its listed rows cannot be what the source had.
 */
function reconciles(source: number, built: number, listed: number): boolean {
  if (source === built) return true;
  const adjusted = source - listed;
  return listed > 0 && adjusted >= 0 && adjusted === built;
}

function requireSourceCounts(rows: Array<PoLine | VendorPoLine>, controls: PoCountSourceControl[], options: PoCountOptions, name: string,
  listed: Map<string, number>): Map<string, number> {
  const expected = sourceCounts(controls, options, name);
  const actual = rowsInScope(rows, options);
  for (const company of options.companies) {
    if (!reconciles(expected.get(company)!, actual.get(company)!, listed.get(company) ?? 0)) {
      throw new Error(`${name} source row count does not match canonical input`);
    }
  }
  return expected;
}

/**
 * What the ledger's listed PO lines would add to the PO count controls: rows per company for the source row
 * counts, and headers/lines per company for the selected population. Only lines with a known period in the
 * year are counted: a blank PO date belongs to no period, so it is outside every year total. The planned
 * category/state selection is applied to the header/line adjustment, as calculatePoCounts applies it.
 * No UNVALUED marker is needed here: a PO count control is per company, never per currency, so a listed line
 * with no known currency still counts as one row (its coverage row is already COVERAGE/XXX).
 */
function listedCounts(excluded: LedgerExclusion[], options: PoCountOptions): { rows: Map<string, number>; headers: Map<string, number>; lines: Map<string, number> } {
  const rows = new Map<string, number>();
  const headers = new Map<string, Map<string, true>>();
  const lines = new Map<string, number>();
  for (const row of excluded) {
    if (!row.period || row.period.slice(0, 7) < options.date_from.slice(0, 7) || row.period.slice(0, 7) > options.date_to.slice(0, 7)) continue;
    rows.set(row.company_code, (rows.get(row.company_code) ?? 0) + 1);
    if (!row.category || !options.settings.categories.includes(row.category)) continue;
    if (row.state !== 'DELETED' && (!row.state || !options.settings.included_states.includes(row.state))) continue;
    const documents = headers.get(row.company_code) ?? new Map<string, true>();
    documents.set(row.document_key, true);
    headers.set(row.company_code, documents);
    lines.set(row.company_code, (lines.get(row.company_code) ?? 0) + 1);
  }
  return { rows, headers: new Map([...headers].map(([company, documents]) => [company, documents.size])), lines };
}

/** Rows supplied by the caller: accepted for a synthetic load only, because nothing here proves where they came from. */
export async function buildPoCounts(
  db: any, load_id: string, rows: PoLine[], vendorRows: VendorPoLine[], options: PoCountOptions,
  vendorOptions: VendorPoCountOptions, controls: PoCountSourceControls,
): Promise<PoCountResult> {
  const { SELECT } = (cds as any).ql;
  const [load] = await db.run(SELECT.from('jod.raw.Loads').where({ load_id }));
  if (!load) throw new Error('Unknown load');
  if (load.source !== 'synthetic') throw new Error('PO count publication accepts synthetic canonical ledgers only');
  return writePoCounts(db, load, rows, vendorRows, options, vendorOptions, controls);
}

export interface PoCountExpected { company_code: string; po_headers: number; po_lines: number }

/**
 * PO counts from a load's own RAW rows, through the PO ledger, for the PO cohort of `year`. `sourceRows` is the source's
 * number of PO lines per company (outside the loaded rows) and `expected` its PO headers and lines for the selected
 * population; a difference refuses the build. The vendor counts have no independent figure yet (the oracle did not
 * reproduce them), so they are counted from the same lines and checked only by the row count.
 */
export async function buildPoCountsFromLoad(
  db: any, load_id: string, year: string, sourceRows: Array<{ company_code: string; rows: number }>, expected: PoCountExpected[],
  run_id?: string,
): Promise<PoCountResult> {
  const { load, ledgerLines, excluded, orphanRecords, base } = await openLedgerInput(db, load_id, year);
  const lines: PoLine[] = ledgerLines.map((row) => ({ company_code: row.company_code, document_key: row.document_key,
    line_key: row.line_key, document_date: row.document_date, document_category: row.document_category, item_state: row.item_state }));
  const vendorRows: VendorPoLine[] = ledgerLines.map((row, index) => ({ ...lines[index], vendor_code: row.vendor, currency: row.currency_document }));
  const options: PoCountOptions = { companies: base.companies, date_from: `${year}-01-01`, date_to: `${year}-12-31`,
    settings: base.settings, empty_explained: base.empty_explained };
  const vendorOptions: VendorPoCountOptions = { ...options, vendors: [...new Set(vendorRows.map((row) => (row.vendor_code.trim() === '' ? NO_SUPPLIER : row.vendor_code)))].sort() };
  const control = (company_code: string) => ({ company_code, date_from: options.date_from, date_to: options.date_to, complete: true,
    row_count: sourceRows.find((row) => row.company_code === company_code)?.rows ?? -1 });
  const controls = { f07: options.companies.map(control), vendors: options.companies.map(control) };
  const result = await writePoCounts(db, load, lines, vendorRows, options, vendorOptions, controls, excluded, expected, true, run_id, orphanRecords);
  return result;
}

/**
 * Cross-check inside the result: for each company the vendor counts must add up to the checked PO header count. A PO has one
 * vendor and one currency, so it sits in exactly one vendor group. The one difference is by design: the header count
 * includes a PO whose only eligible lines are deleted, the vendor counts leave deleted lines out. Returns the companies
 * where vendor counts plus deleted-only POs do not equal the headers.
 */
export function vendorCountsDiffer(rows: PoLine[], options: PoCountOptions, groups: PoCountResult['groups'], vendors: PoCountResult['vendor_po_counts']): string[] {
  const live = new Map<string, boolean>(); // company + document -> has a line that is not deleted
  for (const row of rows) {
    if (!options.companies.includes(row.company_code) || !options.settings.categories.includes(row.document_category) ||
        row.document_date < options.date_from || row.document_date > options.date_to ||
        (row.item_state !== 'DELETED' && !options.settings.included_states.includes(row.item_state))) continue;
    const key = JSON.stringify([row.company_code, row.document_key]);
    live.set(key, (live.get(key) ?? false) || row.item_state !== 'DELETED');
  }
  const deletedOnly = new Map<string, number>();
  for (const [key, hasLive] of live) if (!hasLive) {
    const company = JSON.parse(key)[0] as string;
    deletedOnly.set(company, (deletedOnly.get(company) ?? 0) + 1);
  }
  const vendorTotal = new Map<string, number>();
  for (const group of vendors) vendorTotal.set(group.company_code, (vendorTotal.get(group.company_code) ?? 0) + group.po_count);
  const headers = new Map(groups.map((group) => [group.company_code, group.po_headers]));
  return [...new Set([...headers.keys(), ...vendorTotal.keys()])].sort()
    .filter((company) => (vendorTotal.get(company) ?? 0) + (deletedOnly.get(company) ?? 0) !== (headers.get(company) ?? 0));
}

async function writePoCounts(
  db: any, load: any, rows: PoLine[], vendorRows: VendorPoLine[], options: PoCountOptions,
  vendorOptions: VendorPoCountOptions, controls: PoCountSourceControls,
  ledgerExcluded: LedgerExclusion[] = [], expected?: PoCountExpected[],
  // true when the F07 and vendor lines come from one ledger (a load); the parity fixtures give the two their own inputs
  sameLedger = false, run_id?: string, orphanRecords: import('./run-problems.ts').ProblemRecord[] = [],
): Promise<PoCountResult> {
  const { SELECT, INSERT } = (cds as any).ql;
  const load_id: string = load.load_id;
  if (!sameScope(options, vendorOptions)) throw new Error('F07 and vendor PO count scopes must match');
  const listed = listedCounts(ledgerExcluded, options);
  const f07SourceRows = requireSourceCounts(rows, controls?.f07, options, 'F07', listed.rows);
  const vendorSourceRows = requireSourceCounts(vendorRows, controls?.vendors, vendorOptions, 'Vendor', listed.rows);

  const masters = await db.run(SELECT.from('jod.raw.T001').where({ load_id, source: load.source, MANDT: load.client }));
  const companies = new Set(masters.map((row: any) => row.BUKRS));
  for (const company of [...options.companies, ...rows.map((row) => row.company_code), ...vendorRows.map((row) => row.company_code)]) {
    if (!companies.has(company)) throw new Error('PO count company is missing from this load');
  }

  const eligibleVendors = new Set(vendorRows.filter((row) => options.companies.includes(row.company_code) &&
    options.settings.categories.includes(row.document_category) && options.settings.included_states.includes(row.item_state) &&
    row.item_state !== 'DELETED' && row.document_date >= options.date_from && row.document_date <= options.date_to)
    .map((row) => (row.vendor_code.trim() === '' ? NO_SUPPLIER : row.vendor_code)));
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
  const mismatched = sameLedger ? vendorCountsDiffer(rows, options, result.groups, result.vendor_po_counts) : [];
  if (mismatched.length) throw new Error(`Vendor PO counts do not add up to the PO headers for: ${mismatched.join(', ')}`);
  if (expected) {
    const ours = new Map(result.groups.map((row) => [row.company_code, { company_code: row.company_code, po_headers: row.po_headers, po_lines: row.po_lines }]));
    const theirs = new Map(expected.map((row) => [row.company_code, row]));
    const differing = [...new Set([...ours.keys(), ...theirs.keys()])].filter((company) => {
      const a = ours.get(company) ?? { company_code: company, po_headers: 0, po_lines: 0 };
      const b = theirs.get(company) ?? { company_code: company, po_headers: 0, po_lines: 0 };
      return !reconciles(Number(b.po_headers), a.po_headers, listed.headers.get(company) ?? 0) ||
        !reconciles(Number(b.po_lines), a.po_lines, listed.lines.get(company) ?? 0);
    }).map((company) => company);
    if (differing.length) throw new Error(`PO counts differ from the source for: ${differing.join(', ')}`);
  }
  await db.tx(async (tx: any) => {
    if (ledgerExcluded.length) await tx.run(INSERT.into('jod.core.LedgerNotes').entries(ledgerNotes(load_id, 'po-counts', ledgerExcluded)));
    if (result.coverage.length) await tx.run(INSERT.into('jod.core.PoCountCoverage').entries(result.coverage.map((row) => ({ load_id, ...row }))));
    if (result.groups.length) await tx.run(INSERT.into('jod.core.PoCountGroups').entries(result.groups.map((row) => ({ load_id, ...row }))));
    if (result.vendor_po_counts.length) await tx.run(INSERT.into('jod.core.VendorPoCountGroups').entries(
      result.vendor_po_counts.map((row) => ({ load_id, ...row }))));
    // The exception counts, written with the rows they describe (§12): cleared with them by a rebuild.
    const data = ledgerDataNotes(load_id, 'po-counts', ledgerExcluded, orphanRecords);
    if (data.length) await tx.run(INSERT.into('jod.core.DataNotes').entries(data));
  });
  // Record-level exception report, after the build transaction and keyed by the run (§11.1 #4, §12).
  await persistLedgerProblems(db, run_id, 'po-counts', ledgerExcluded, orphanRecords);
  return result;
}
