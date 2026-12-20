// V3 acceptance fixture proof: the new multi-month synthetic load keeps the
// parity-pinned January `invoiced` scenario intact and adds a February 2026
// S001 invoice so Invoiced/fiscal-period acceptance can prove two months from
// one published snapshot. Synthetic data only; no business values.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test, { after } from 'node:test';
import cds from '@sap/cds';
import { loadSynthetic, scenarios } from '../load/synthetic.ts';
import { buildInvoiced } from '../srv/core-invoiced.ts';
import { controlTotals } from '../srv/invoiced.ts';
import { publishInvoiced, stageInvoiced } from '../srv/publish.ts';
import { startServer } from './server.js';
import {
  ACCEPTANCE_COMPANIES, acceptanceInvoiceLines, addExact, exactTotal, invoicedExport, readXlsxWorkbook,
} from '../e2e/v3-fixtures.js';

const viewer = { roles: ['DASH_Viewer'] };
const { db, call, stop } = await startServer({ alice: viewer });
after(stop);

const grant = (user_id, ...codes) => db.run(cds.ql.INSERT.into('jod.access.UserCompanies')
  .entries(codes.map((company_code) => ({ user_id, company_code }))));
await grant('alice', 'S001', 'S002');
const get = (path) => call('alice', `invoiced/${path}`);
const summary = (args) => get(`summary(${args})`);
const shown = (totals) => totals.map((t) => `${t.basis} ${t.company_code} ${t.currency} ${t.origin} ${t.total}`).sort();

test('multi-month is a loadable synthetic scenario next to the unchanged invoiced scenario', () => {
  assert.ok(scenarios().includes('multi-month'));
  assert.ok(scenarios().includes('invoiced'));
  const feb = readFileSync(new URL('../load/synthetic/multi-month/BKPF.csv', import.meta.url), 'utf8');
  assert.match(feb, /300,S001,1900000011,2026,KR,20260210,BHD,BKPF,,/);
  const jan = readFileSync(new URL('../load/synthetic/invoiced/BKPF.csv', import.meta.url), 'utf8');
  assert.doesNotMatch(jan, /1900000011/);
});

test('multi-month publishes January and February 2026 rows on one version and reconciles controls', async () => {
  const load_id = await loadSynthetic(db, 'multi-month');
  await buildInvoiced(db, load_id);
  const rows = await db.run(cds.ql.SELECT.from('jod.core.InvoiceLines').where({ load_id }));
  for (const row of rows) delete row.load_id;
  const options = {
    company_currencies: { S001: 'JPY', S002: 'BHD' }, currency_decimals: { BHD: 3, JPY: 0 },
  };
  const expected = controlTotals(rows, options);
  // One January control set and one February control set for S001.
  assert.deepEqual(
    expected.filter((row) => row.company_code === 'S001').map((row) => `${row.period} ${row.basis} ${row.currency}`),
    [
      '2026-01 DOCUMENT BHD',
      '2026-01 LOCAL JPY',
      '2026-02 DOCUMENT BHD',
      '2026-02 LOCAL JPY',
    ],
  );
  assert.deepEqual(
    expected.filter((row) => row.period === '2026-02' && row.company_code === 'S001').map((row) => row.total).sort(),
    ['100.125', '500'],
  );
  const { version, problem } = await stageInvoiced(db, load_id, expected);
  assert.equal(problem, '');
  await publishInvoiced(db, version);

  // January alone matches the parity-pinned invoiced fixture exactly.
  const january = (await summary("companies='S001,S002',date_from=2026-01-01,date_to=2026-01-31")).body;
  assert.equal(january.readiness, 'ready');
  assert.deepEqual([january.covered_from, january.covered_to], ['2026-01-01', '2026-02-10']);
  const parity = JSON.parse(readFileSync(new URL('../parity/invoiced/expected.json', import.meta.url), 'utf8'));
  assert.deepEqual(shown(january.totals), shown(parity.groups));

  // February alone shows only the February S001 invoice, in both bases. The
  // publication covers through 2026-02-10, so asking through 28 is partial
  // and names the actual covered range.
  const february = (await summary("companies='S001',date_from=2026-02-01,date_to=2026-02-28")).body;
  assert.equal(february.readiness, 'partial');
  assert.deepEqual([february.covered_from, february.covered_to], ['2026-01-01', '2026-02-10']);
  const februaryExact = (await summary("companies='S001',date_from=2026-02-01,date_to=2026-02-10")).body;
  assert.equal(februaryExact.readiness, 'ready');
  assert.deepEqual(shown(february.totals), [
    'DOCUMENT S001 BHD NON_PO 100.125',
    'LOCAL S001 JPY NON_PO 500',
  ]);

  // Two months together: rows and summary follow the same published version.
  const both = (await summary("companies='S001',date_from=2026-01-01,date_to=2026-02-28")).body;
  assert.equal(both.version, january.version);
  assert.deepEqual(shown(both.totals), [
    'DOCUMENT S001 BHD NON_PO 100.125',
    'DOCUMENT S001 BHD PO 80.000',
    'LOCAL S001 JPY NON_PO 500',
    'LOCAL S001 JPY PO 800',
  ]);
  const febRows = (await get(`Lines?companies=S001&expected_version=${both.version}&$filter=posting_date ge 2026-02-01 and posting_date le 2026-02-28`)).body.value;
  assert.equal(febRows.length, 1);
  assert.deepEqual(
    [febRows[0].company_code, febRows[0].posting_date, febRows[0].origin, febRows[0].net_document, febRows[0].currency_document, febRows[0].net_local, febRows[0].currency_local],
    ['S001', '2026-02-10', 'NON_PO', '100.125000', 'BHD', '500.000000', 'JPY'],
  );
  // A January-only row filter never returns the February invoice.
  const janRows = (await get(`Lines?companies=S001,S002&expected_version=${both.version}&$filter=posting_date le 2026-01-31`)).body.value;
  assert.equal(janRows.length, 5);
  assert.ok(janRows.every((row) => row.posting_date <= '2026-01-31'));
});

test('fixture money rejects excess precision, malformed decimals and unknown currencies instead of truncating', () => {
  // More than six places is refused, including trailing zeros; nothing is sliced.
  for (const amount of ['1.1234567', '0.0000001', '100.0000000']) {
    assert.throws(() => exactTotal([amount], 'EUR'), /Unsupported decimal precision/, amount);
  }
  // An amount that does not fit the currency's own places is refused, not rounded or truncated.
  assert.throws(() => exactTotal(['0.001'], 'EUR'), /Amount exceeds EUR precision/);
  assert.throws(() => exactTotal(['0.5'], 'JPY'), /Amount exceeds JPY precision/);
  assert.throws(() => exactTotal(['0.0001'], 'BHD'), /Amount exceeds BHD precision/);
  // Malformed representations are never accepted as numbers.
  for (const malformed of ['', '.', '-', '.5', '1.', '1e3', '+5', '1,00', ' 1', '1 ', 'NaN', 'Infinity', '0x10', '--1', '1.2.3']) {
    assert.throws(() => exactTotal([malformed], 'EUR'), /Not a plain decimal/, JSON.stringify(malformed));
  }
  assert.throws(() => exactTotal(['1.00'], 'XXX'), /Unknown currency scale/);
  // A refused call changes nothing about exact arithmetic.
  assert.equal(exactTotal(['100.00'], 'EUR'), '100.00');
});

test('fixture money stays exact for negative, zero-decimal, three-decimal and very large values', () => {
  // Three-decimal currency: tiny signed values, reversals and zero with no negative zero.
  assert.equal(exactTotal(['0.001000'], 'BHD'), '0.001');
  assert.equal(exactTotal(['-0.001000'], 'BHD'), '-0.001');
  assert.equal(exactTotal(['-250.000000'], 'BHD'), '-250.000');
  assert.equal(exactTotal(['-0.001000', '0.001000'], 'BHD'), '0.000');
  assert.equal(exactTotal(['-0.000000'], 'BHD'), '0.000');
  // Zero-decimal currency.
  assert.equal(exactTotal(['500.000000'], 'JPY'), '500');
  assert.equal(exactTotal(['-500.000000'], 'JPY'), '-500');
  // Very large exact amounts beyond Number.MAX_SAFE_INTEGER keep every digit.
  assert.equal(exactTotal(['9007199254740993.125000'], 'BHD'), '9007199254740993.125');
  assert.equal(exactTotal(['-9007199254740993.125000'], 'BHD'), '-9007199254740993.125');
  assert.equal(exactTotal(['9007199254740993.125000', '-0.001000'], 'BHD'), '9007199254740993.124');
  assert.equal(exactTotal(['9007199254740992.999000', '0.001000'], 'BHD'), '9007199254740993.000');
  assert.equal(addExact('9007199254740993.125000', '0.000001'), 9007199254740993125001n);
  assert.equal(addExact('-0.001000', '0.001000'), 0n);
  // Trailing zeros beyond the currency places are exact and harmless.
  assert.equal(exactTotal(['100.000000'], 'EUR'), '100.00');
});

test('acceptance XLSX fixture is a real workbook with expected sheets, headers, values, counts, currency codes and scope', () => {
  const state = {
    companies: ACCEPTANCE_COMPANIES,
    lines: acceptanceInvoiceLines(),
    unpublished: ['EU04'],
    version: 5,
  };
  const exported = invoicedExport(state, { companies: 'IE01', format: 'xlsx', expected_version: '5' });
  assert.equal(exported.refused, false);
  assert.equal(exported.filename, 'jod_invoiced_v5.xlsx');
  const workbook = readXlsxWorkbook(exported.bytes);
  assert.deepEqual(workbook.sheets.map((sheet) => sheet.name), ['Rows', 'About this export']);
  const [rowsSheet, aboutSheet] = workbook.sheets;
  assert.deepEqual(rowsSheet.rows[0], [
    'company_code', 'posting_date', 'document_key', 'line_key', 'origin', 'event_kind', 'net_document',
    'currency_document', 'net_local', 'currency_local', 'reversal_document', 'reversal_line',
  ]);
  assert.equal(rowsSheet.rows.length, 3, 'header plus the two IE01 rows only');
  assert.deepEqual(rowsSheet.rows.slice(1), [
    ['IE01', '2026-01-15', 'DD-IE01-2026-0001', '001', 'PO', 'INVOICE', '100.00', 'EUR', '100.00', 'EUR', '', ''],
    ['IE01', '2026-02-10', 'DD-IE01-2026-0002', '001', 'NON_PO', 'INVOICE', '60.00', 'EUR', '60.00', 'EUR', '', ''],
  ]);
  assert.ok(rowsSheet.rows.slice(1).every((row) => row[7] === 'EUR' && row[9] === 'EUR'), 'currency codes on every row');
  assert.ok(!rowsSheet.rows.flat().some((cell) => /AE01|EU02|EU03|EU04|DD-AE01|DD-EU02|DD-EU03/.test(cell)), 'selected scope only');
  const notes = Object.fromEntries(aboutSheet.rows.map(([name, value]) => [name, value]));
  assert.equal(notes.view, 'Invoiced rows');
  assert.equal(notes.data_version, '5');
  assert.equal(notes.companies, 'IE01');
  assert.equal(notes.companies_not_published, 'none');
  assert.equal(notes.posting_dates, 'all');
  assert.equal(notes.row_count, '2');
  assert.equal(notes.status, 'unaudited management information');
  const sheetXml = workbook.files['xl/worksheets/sheet1.xml'];
  assert.ok(sheetXml.includes('<c><v>100.00</v></c>'), 'amount is a numeric cell');
  assert.ok(sheetXml.includes('<t xml:space="preserve">DD-IE01-2026-0001</t>'), 'identifier is a text cell');

  // Posting-date bounds and company scope shape both the rows and the provenance notes.
  const january = invoicedExport(state, {
    companies: 'IE01', date_from: '2026-01-01', date_to: '2026-01-31', format: 'xlsx', expected_version: '5',
  });
  const janWorkbook = readXlsxWorkbook(january.bytes);
  assert.equal(janWorkbook.sheets[0].rows.length, 2, 'header plus the January row only');
  assert.deepEqual(janWorkbook.sheets[0].rows[1], [
    'IE01', '2026-01-15', 'DD-IE01-2026-0001', '001', 'PO', 'INVOICE', '100.00', 'EUR', '100.00', 'EUR', '', '',
  ]);
  const janNotes = Object.fromEntries(janWorkbook.sheets[1].rows.map(([name, value]) => [name, value]));
  assert.equal(janNotes.posting_dates, '2026-01-01 to 2026-01-31');
  assert.equal(janNotes.row_count, '1');
});

// Exact rows copied verbatim from the supplied Acceptance.csv (65 data rows):
// [screen or case, route, requirement (Exercise), expected (Required proof)].
const ORIGINAL_ACCEPTANCE_ROWS = [
  ['Shell', '', 'Open Overview and Procurement, select another area, expand its tree', 'One full blue active row, no white label boxes. Icons, labels and chevrons aligned. No standalone PO or Invoice item.'], // 1
  ['Keyboard', '', 'Tab through nav, open and close a category and a drawer', 'Selection and expansion independent. Escape and Back restore context and focus.'], // 2
  ['Search', '', 'Ctrl/Cmd+K, search by company, code, question and report', 'Only permitted matches. Opens the intended scope and route.'], // 3
  ['Overview All', '', 'All authorised companies, default order', 'Four indicators, trend, priorities, grouped money, five company rows, coverage and pins.'], // 4
  ['Overview single', '', 'Pick IE01 then AE01 with same period', 'Correct ISO and changed data. Financials before activity. Exact and compact reconcile.'], // 5
  ['Same ISO', '', 'Two additive EUR publishers plus one unpublished', 'Only authoritative EUR sum, coverage 2/3 labelled partial.'], // 6
  ['Mixed', '', 'EUR 100 and AED 200', 'No total 300 or FX. Compare by rates. Switching ISO changes only applicable chart and rows.'], // 7
  ['Group EUR', '', 'Local EUR selected', 'Group EUR unavailable with reason, no conversion calls and no misleading group label.'], // 8
  ['Drawer', '', 'Company picker review, filter, clear, cancel and apply', 'Draft isolated, ISO counts correct, zero disabled, no unauthorised companies.'], // 9
  ['Document', '', 'Select Document inside Invoiced then return Home', 'Basis, scope and exports correct. Home returns to local only.'], // 10
  ['Periods', '', 'Date pair, invalid month, service coverage, snapshot, fiscal 13–16', 'Actual effective basis stated. No invalid filters, fake months or missing-period zeros.'], // 11
  ['Chart drill', '', 'January → Invoiced → applicable detail → Back twice', 'Slice query, company, filter chip, version, rows, focus and scroll restored.'], // 12
  ['Comparison', '', 'Performance, Order volume, Financials', 'Weighted rates with denominators, correct sort, no mixed money axes.'], // 13
  ['Action centre', '', 'Open each category including origin exceptions', 'Same actionable counts, no ambiguity between No PO and unresolved.'], // 14
  ['Favourites', '', 'Star, unstar, reload, switch role', 'Deduplicated authorised IDs only. Recent and favourites distinct.'], // 15
  ['All reports', '', 'Follow each canonical library entry and all five area tiles', 'Right hierarchy, search, question, availability and no lost or duplicated report.'], // 16
  ['Procurement', '', 'Over 90 → age bucket → supplier → PO → lines', '90, 91, 180, 181 boundaries correct. Real published record or explicit limitation.'], // 17
  ['Finance & Payables', '', 'With PO, No PO, unresolved → rows, change trend company', 'Origin slices correct. Selected company PO trend never presented as all origins.'], // 18
  ['Projects & Margins', '', '12.4% budget to 10.0% forecast, click project', '−2.4 pp, reconciled waterfall and costs. No real-data claims from illustrative data.'], // 19
  ['Suppliers', '', 'Select vendor from ranking then orders or invoices', 'Scope limited to the correct identity. No name leak or fabricated joins.'], // 20
  ['Group finance', '', 'Change ISO and open month, then fiscal period', 'Correct local ISO and date applied. One axis per comparable amount.'], // 21
  ['Report navigation', '', 'Related reports, legacy /rows, /exports, ?slice= and malformed routes', 'Validated state, alias resolution, compatible filters only, no false filtered results.'], // 22
  ['Availability', '', 'Zero, empty, unknown, held, partial, stale, 409, 424, failed and retry', 'Clear state and next action. Last-good carries its version and date.'], // 23
  ['Race', '', 'Slow company A request followed by B, then revoke access in fixture', 'Stale results cannot overwrite or expose data.'], // 24
  ['Currency precision', '', 'Tiny signed, reversal, large amount, zero denominator', 'Exact values and scale correct, no client aggregation or misleading zero.'], // 25
  ['Exports', '', 'All supported CSV/XLSX, two pages, 5000 and 5001 when capped', 'Genuine files, exact rows, limits, labels, full versus filtered scope, stale version and denial tested.'], // 26
  ['Downloads', '', 'Session history, retry after permission change', 'Re-authorisation enforced, no sensitive local persistence.'], // 27
  ['Admin', '', 'Run role matrix through nav and direct route', 'Viewer/analyst denied where unauthorised. Technical feeds only. Admin restrictions enforced server-side.'], // 28
  ['Preferences', '', 'Reorder, cancel, save, restore, dark/light, compact, top menu', 'Valid persistence, old settings routes reachable. No production role switch.'], // 29
  ['Responsive', '', '1440x900, 1280x800, 390x844, 320px, zoom 200%, reduced motion', 'Compare with target and attach diffs. No page overflow, clipping or hover-only action.'], // 30
  ['Release', '', 'Inspect network log, build output and synthetic screenshots', 'No prototype engine, financial samples, sensitive data, unbounded reads or live writes.'], // 31
  ['Invoiced', '#/report/invoiced', 'Open via navigation and direct link. Check every supported filter, period, role, basis, coverage, version, keyboard, mobile and Back.', 'DASH_Viewer. DOCUMENT/LOCAL. posting-date. company_code, posting_date, basis, currency, origin. csv + xlsx subject to eligibility.'], // 32
  ['Paid', '#/report/paid', 'Open via navigation and direct link. Check every supported filter, period, role, basis, coverage, version, keyboard, mobile and Back.', 'DASH_Viewer. DOCUMENT/LOCAL. event-month. company_code, month, basis, currency, entry_class. csv + xlsx subject to eligibility.'], // 33
  ['Invoice Timing', '#/report/invoice-timing', 'Open via navigation and direct link. Check every supported filter, period, role, basis, coverage, version, keyboard, mobile and Back.', 'DASH_Viewer. No amount basis. as-of. company_code. csv + xlsx subject to eligibility.'], // 34
  ['Payables Ageing', '#/report/payables-ageing', 'Open via navigation and direct link. Check every supported filter, period, role, basis, coverage, version, keyboard, mobile and Back.', 'DASH_Viewer. DOCUMENT/LOCAL. as-of. company_code, basis, currency, bucket. No export subject to eligibility.'], // 35
  ['Committed', '#/report/committed', 'Open via navigation and direct link. Check every supported filter, period, role, basis, coverage, version, keyboard, mobile and Back.', 'DASH_Viewer. DOCUMENT/LOCAL. po-document-date. company_code, document_date. csv + xlsx subject to eligibility.'], // 36
  ['Commitment Ageing', '#/report/commitment-ageing', 'Open via navigation and direct link. Check every supported filter, period, role, basis, coverage, version, keyboard, mobile and Back.', 'DASH_Viewer. DOCUMENT/LOCAL. as-of. company_code, basis, currency, category, bucket. csv + xlsx subject to eligibility.'], // 37
  ['Open Commitment', '#/report/open-commitment', 'Open via navigation and direct link. Check every supported filter, period, role, basis, coverage, version, keyboard, mobile and Back.', 'DASH_Viewer. DOCUMENT/LOCAL. none. company_code, basis, currency, category. csv + xlsx subject to eligibility.'], // 38
  ['Received', '#/report/received', 'Open via navigation and direct link. Check every supported filter, period, role, basis, coverage, version, keyboard, mobile and Back.', 'DASH_Viewer. DOCUMENT/LOCAL. posting-date. company_code, posting_date, currency_document. csv + xlsx subject to eligibility.'], // 39
  ['PO counts', '#/report/po-counts', 'Open via navigation and direct link. Check every supported filter, period, role, basis, coverage, version, keyboard, mobile and Back.', 'DASH_Viewer. No amount basis. none. company_code. csv + xlsx subject to eligibility.'], // 40
  ['PO Overview', '#/report/po-overview', 'Open via navigation and direct link. Check every supported filter, period, role, basis, coverage, version, keyboard, mobile and Back.', 'DASH_Viewer. DOCUMENT/LOCAL. none. company_code. csv + xlsx subject to eligibility.'], // 41
  ['People', '#/report/people', 'Open via navigation and direct link. Check every supported filter, period, role, basis, coverage, version, keyboard, mobile and Back.', 'DASH_Viewer. DOCUMENT. none. company_code. No export subject to eligibility.'], // 42
  ['Down Payment Chains', '#/report/down-payment-summary', 'Open via navigation and direct link. Check every supported filter, period, role, basis, coverage, version, keyboard, mobile and Back.', 'DASH_Viewer. DOCUMENT. none. company_code, currency. csv + xlsx subject to eligibility.'], // 43
  ['Down Payment Chain List', '#/report/dpc-chain-list', 'Open via navigation and direct link. Check every supported filter, period, role, basis, coverage, version, keyboard, mobile and Back.', 'DASH_Viewer. DOCUMENT. none. company_code, currency. csv + xlsx subject to eligibility.'], // 44
  ['Spend by supplier class', '#/report/supplier-classes', 'Open via navigation and direct link. Check every supported filter, period, role, basis, coverage, version, keyboard, mobile and Back.', 'DASH_Viewer. DOCUMENT/LOCAL. posting-date. company_code, posting_date. No export subject to eligibility.'], // 45
  ['Suppliers by PO count', '#/report/supplier-po-counts', 'Open via navigation and direct link. Check every supported filter, period, role, basis, coverage, version, keyboard, mobile and Back.', 'DASH_Viewer. No amount basis. none. company_code. csv + xlsx subject to eligibility.'], // 46
  ['Fiscal Trend', '#/report/fiscal-trend', 'Open via navigation and direct link. Check every supported filter, period, role, basis, coverage, version, keyboard, mobile and Back.', 'DASH_Viewer. DOCUMENT/LOCAL. none. company_code, fiscal_year, basis. No export subject to eligibility.'], // 47
  ['Invoiced by company', '#/report/invoiced-by-company', 'Open via navigation and direct link. Check every supported filter, period, role, basis, coverage, version, keyboard, mobile and Back.', 'DASH_Viewer. DOCUMENT/LOCAL. posting-date. company_code, posting_date. No export subject to eligibility.'], // 48
  ['Information', '#/report/information', 'Open via navigation and direct link. Check every supported filter, period, role, basis, coverage, version, keyboard, mobile and Back.', 'DASH_Viewer. No amount basis. none. No report filters. No export subject to eligibility.'], // 49
  ['Data Feeds', '#/admin/data-feeds', 'Open via navigation and direct link. Check every supported filter, period, role, basis, coverage, version, keyboard, mobile and Back.', 'DASH_Technical or DASH_Admin. No amount basis. none. table, sap_name, status, loads, last_load_id, last_source, last_loaded_at, rows_in_last_load, last_good_at. csv subject to eligibility.'], // 50
  ['Snapshots', '#/admin/snapshots', 'Open via navigation and direct link. Check every supported filter, period, role, basis, coverage, version, keyboard, mobile and Back.', 'DASH_Admin. No amount basis. none. No report filters. No export subject to eligibility.'], // 51
  ['Admin Settings', '#/admin/admin-settings', 'Open via navigation and direct link. Check every supported filter, period, role, basis, coverage, version, keyboard, mobile and Back.', 'DASH_Admin. No amount basis. none. No report filters. No export subject to eligibility.'], // 52
  ['Users & Access', '#/admin/users-access', 'Open via navigation and direct link. Check every supported filter, period, role, basis, coverage, version, keyboard, mobile and Back.', 'DASH_Admin. No amount basis. none. user_id. No export subject to eligibility.'], // 53
  ['Invoiced', '#/report/invoiced', 'Download CSV and XLSX, inspect values and actual file scope. Test unavailable case.', 'Lines $top=50 with Load more; $orderby=company_code,posting_date,document_key,line_key; summary unpaged; supplierSpend server-capped with TooManyRows explained; no text search.'], // 54
  ['Paid', '#/report/paid', 'Download CSV and XLSX, inspect values and actual file scope. Test unavailable case.', 'Lines $top=200 with Load more; $orderby=company_code,month,basis,currency,entry_class,source_year,payment_key,line_key,event_key; no text search; export requires both dates and covers the full month scope.'], // 55
  ['Invoice Timing', '#/report/invoice-timing', 'Download CSV and XLSX, inspect values and actual file scope. Test unavailable case.', 'Coverage and Groups each $top=200 with Load more; $orderby=company_code; no text search or sort control; slice filters company_code on both entities; export covers the full company scope.'], // 56
  ['Committed', '#/report/committed', 'Download CSV and XLSX, inspect values and actual file scope. Test unavailable case.', 'Lines $top=200 with Load more; $orderby=company_code,document_date,document_key,line_key; preview 10 rows on Overview; no text search; export requires a complete date range and covers the full company scope.'], // 57
  ['Commitment Ageing', '#/report/commitment-ageing', 'Download CSV and XLSX, inspect values and actual file scope. Test unavailable case.', 'Coverage and Groups each $top=200 with Load more; $orderby Coverage company_code and Groups company_code,basis,currency,category,bucket; preview 10 rows; slice filters company_code,basis,currency,category,bucket on Groups; no text search; export covers the full snapshot scope.'], // 58
  ['Open Commitment', '#/report/open-commitment', 'Download CSV and XLSX, inspect values and actual file scope. Test unavailable case.', 'Groups $top=200 with Load more; $orderby=company_code,basis,currency,category; preview 10 rows on Overview; slice filters company_code,basis,currency,category; no text search; export covers the full company scope.'], // 59
  ['Received', '#/report/received', 'Download CSV and XLSX, inspect values and actual file scope. Test unavailable case.', 'Events $top=200 with Load more; $orderby=company_code,posting_date,document_key,line_key,year_key,receipt_key,receipt_line,account_assignment; preview rows on Overview; slice filters company_code and currency_document; no text search; export uses paired posting dates when present.'], // 60
  ['PO counts', '#/report/po-counts', 'Download CSV and XLSX, inspect values and actual file scope. Test unavailable case.', 'Companies and Vendors read on one version with $top=200 and Load more; $orderby company_code for Companies and company_code,vendor_code,currency for Vendors; chart previews the first 8 company rows; slice filters company_code on both datasets; no text search; export covers the full company scope and both datasets.'], // 61
  ['PO Overview', '#/report/po-overview', 'Download CSV and XLSX, inspect values and actual file scope. Test unavailable case.', 'Each dataset read with $top=200 and per-card More buttons; fixed per-dataset order (counts company_code; commitment company_code,basis,currency,category; ageing Groups company_code,basis,currency,category,bucket; lifecycle company_code,group_kind,category,dimension,status,currency); company slice filters company_code across all services; no text search; exports cover the full company scope at each service version.'], // 62
  ['Down Payment Chains', '#/report/down-payment-summary', 'Download CSV and XLSX, inspect values and actual file scope. Test unavailable case.', 'Coverage and Groups each $top=200 with Load more; $orderby Coverage company_code and Groups company_code,currency; slice filters company_code and currency on Groups; no text search; export covers the full company scope.'], // 63
  ['Down Payment Chain List', '#/report/dpc-chain-list', 'Download CSV and XLSX, inspect values and actual file scope. Test unavailable case.', 'Chains $top=200 with More chains; $orderby=company_code,currency,chain_id; slice filters company_code and currency on Chains; no text search; export covers the full company scope.'], // 64
  ['Suppliers by PO count', '#/report/supplier-po-counts', 'Download CSV and XLSX, inspect values and actual file scope. Test unavailable case.', 'Vendors read all pages with $top=200 pinned to the first-read version; $orderby=company_code,vendor_code,currency; chart previews the first 8 returned groups in service order (not ranked); currency chips select one returned currency as presentation only; no server slice or text search; export covers the full company scope.'], // 65
];

// [fixture, automated test, actual evidence, status, blocker] for each row id.
const ACCEPTANCE_TRACE_DETAILS = {
  'A-01': ['e2e/v3-fixtures.js installAcceptanceRoutes synthetic route mocks (no SAP data)', 'e2e/v3-redesign-shell.spec.js > Shell: rail group order, one blue active row, transparent child controls and independent chevrons', 'Shell test follows the product active-area auto-expand contract (same as existing e2e/shell.spec.js): rail selection, transparent child controls and independent chevron collapse/expand pass, but report order fails. Procurement renders Received before Committed; Payables renders Paid before Invoice Timing/Payables Ageing; Group finance renders Fiscal Trend before Invoiced by company (lines 139/151).', 'failing', 'Product/integration defect: app/dashboard/main.jsx sorts treePages by page.order instead of each area.reportIds authorised order from app/dashboard/areas.js (area dashboards use reportIds).'],
  'A-02': ['e2e/v3-fixtures.js installAcceptanceRoutes synthetic route mocks (no SAP data)', 'e2e/v3-redesign-shell.spec.js > Keyboard: nav selection and expansion are independent and Back restores the active report', 'Keyboard test passed after aligning V3 shell assertions with product auto-expand: label selection expands active area, Enter on its chevron collapses then expands without leaving #/area/procurement, Enter on PO Overview opens the report, Back restores #/area/procurement and Escape closes the scope dialog with focus return.', 'automated', 'none'],
  'A-03': ['e2e/v3-fixtures.js installAcceptanceRoutes synthetic route mocks (no SAP data)', 'e2e/v3-redesign-shell.spec.js > Search: Ctrl/Cmd+K finds permitted areas, reports, questions, companies and codes and opens the intended route/scope', 'Ctrl/Cmd+K palette opens and hides Administration for a viewer, but searching \'Which invoices came through without a PO?\' returns no Invoiced result (line 227); area/company/code search cases are not reached.', 'failing', 'Product/integration defect: main.jsx palette filters only item.label/name/detail strings; reports carry no question, company or company-code search entries.'],
  'A-04': ['e2e/v3-fixtures.js installAcceptanceRoutes synthetic route mocks (no SAP data); ACCEPTANCE_COMPANIES orders (IE01..EU04/S001/S002), invoice lines, fiscal periods, PO counts and commitment ageing', 'e2e/v3-redesign-scope-currency.spec.js > Overview All: four indicators, activity, priorities, grouped money, company performance and coverage links', 'Scope-currency Overview All test passed: four indicators, activity/priorities ordering, Financials, Company performance region with <=5 rows, Group EUR unavailable and coverage text.', 'automated', 'none'],
  'A-05': ['e2e/v3-fixtures.js installAcceptanceRoutes synthetic route mocks (no SAP data); IE01/AE01 invoice lines and exact EUR/AED totals', 'e2e/v3-redesign-scope-currency.spec.js > Overview single: IE01 then AE01 with the same period changes ISO and data; financials precede activity; compact/exact agree', 'Scope-currency Overview single test passed: IE01 EUR 100.00 then AE01 AED 200.00 under same dates, financials before activity, Exact/Compact controls visible/enabled with selected state and 100.00, no conversion requests.', 'automated', 'none'],
  'A-06': ['e2e/v3-fixtures.js installAcceptanceRoutes synthetic route mocks (no SAP data); EU02/EU03 published and EU04 authorised-unpublished', 'e2e/v3-redesign-scope-currency.spec.js > Same ISO: two additive EUR publishers plus one unpublished show coverage 2/3 partial and never an invented EUR total', 'Scope-currency Same ISO test passed: EU02/EU03/EU04 coverage 2/3 partial, 100.00 and 200.00 shown separately, no invented 300.00, EU04 named as not published.', 'automated', 'none'],
  'A-07': ['e2e/v3-fixtures.js installAcceptanceRoutes synthetic route mocks (no SAP data); IE01 EUR 100 and AE01 AED 200, no conversion endpoint', 'e2e/v3-redesign-scope-currency.spec.js > Mixed: EUR 100 and AED 200 never render a combined 300; ISO chips change only applicable amounts/rows', 'Scope-currency Mixed test passed: EUR 100 is shown in the default EUR company amounts table with no combined 300 total or FX controls; AED chip is visible/enabled, clicked and aria-pressed=true, then the AED table shows AE01 200.00 and excludes EUR 100, with no conversion requests.', 'automated', 'none'],
  'A-08': ['e2e/v3-fixtures.js installAcceptanceRoutes synthetic route mocks (no SAP data); local EUR IE01 with no conversion endpoint', 'e2e/v3-redesign-scope-currency.spec.js > Group EUR: local EUR selection keeps Group EUR unavailable with a reason and no conversion calls', 'Scope-currency Group EUR test passed: Group EUR unavailable reason shown, no Group EUR radio on Home, scope dialog Group EUR radio visible and disabled, no conversion requests.', 'automated', 'none'],
  'A-09': ['e2e/v3-fixtures.js launch state changes: draft dialog with synthetic company search and ISO counts', 'e2e/v3-redesign-scope-currency.spec.js > Drawer (company picker): draft isolated, search matches code/name/currency, ISO counts, zero disabled, no unauthorised company', 'Company picker search/counts/draft/cancel checks pass, but with zero companies chosen the Apply filters button remains enabled at line 216 (expected disabled).', 'failing', 'Product defect: scope.jsx FilterDialog submit button lacks disabled={all===false && chosen.length===0}; acceptance requires zero selection disables Apply.'],
  'A-10': ['e2e/v3-fixtures.js installAcceptanceRoutes synthetic route mocks (no SAP data); invoice lines/exportLines plus Home local-basis scope', 'e2e/v3-redesign-scope-currency.spec.js > Document: select Document inside Invoiced then return Home; basis, scope and exports stay correct and Home is local only', 'Scope-currency Document test passed: Document currency radio visible/enabled in Invoiced scope dialog, Exports tab with CSV/XLSX buttons present, Home returns local-only and no document basis control.', 'automated', 'none'],
  'A-11': ['e2e/v3-fixtures.js installAcceptanceRoutes synthetic route mocks (no SAP data); fiscal-periods/Periods (special period 13), commitment-ageing Coverage business_date', 'e2e/v3-redesign-scope-currency.spec.js > Periods: invalid/reversed dates cannot apply; as-of reports say Not applied; special fiscal 13-16 stay distinct from calendar months', 'Periods test passed after request-settle fix: reversed dates keep dialog open and make no request, as-of report says Not applied, special fiscal period 13 has no invented date, missing March is unknown; fixture carries special period 13 only.', 'partial', 'Special fiscal periods 14-16 are not populated by the synthetic fixture; test/fiscal-periods.test.js covers the pure rules.'],
  'A-12': ['e2e/v3-fixtures.js installAcceptanceRoutes synthetic route mocks (no SAP data); fiscal periods + invoice lines for January slice and route hash', 'e2e/v3-redesign-journeys.spec.js > Chart drill: January opens Invoiced Rows with company, month slice, version and chip; Clear and Back restore context', 'Chart drill test passed after scoping the dialog action: January opens MonthDetailDialog, Inspect invoice rows opens #/report/invoiced/rows with month=2026-01 slice, company/basis/currency, version-pinned Lines filter, Clear slice restores full range, row drawer opens/Escape returns focus, Back returns Home with scope/period.', 'partial', 'Scroll-position restoration is not asserted and no server-validated full-page detail route exists (docs/screens/v3-acceptance-matrix J-06).'],
  'A-13': ['e2e/v3-fixtures.js installAcceptanceRoutes synthetic route mocks (no SAP data); home compare panels over synthetic companies and measures', 'e2e/v3-redesign-journeys.spec.js > Comparison: Performance, Order volume and Financials in order; weighted rates with denominators; no mixed money axis', 'Comparison test passed: #/compare renders Compare companies h1, loads EUR and AED financial buttons, orders Performance < Order volume < Financials, shows rate denominators, keeps EUR and AED separate, emits no combined 300 total and makes zero conversion requests.', 'automated', 'none'],
  'A-14': ['e2e/v3-fixtures.js; incomplete-origin Coverage/Groups and needs route mocks', 'e2e/v3-redesign-journeys.spec.js > Action centre: origin exceptions are actionable, No PO and unresolved are different states, badge agrees with categories', 'Action centre test passed after adding DASH_Analyst to fixture roles and waiting for incomplete-origin load: #/needs h1 Action centre, category list includes Projects losing margin, Unresolved invoice origins, Overdue orders, Commitments over 90 days and Publication gaps; No PO and unresolved remain distinct; 1 incomplete-origin group matches the mocked group and the rail badge shows the count.', 'partial', 'V3 journey asserts category text, count and source requests; individual category destination clicks beyond opening Action centre are not exercised in this spec.'],
  'A-15': ['e2e/v3-fixtures.js route mocks; browser localStorage for favourite report ids', 'e2e/v3-redesign-journeys.spec.js > Favourites: star/unstar persists across reload, keeps pinned and recent distinct and deduplicated', 'Favourites test passed after reapplying scope after reload: Pin/Unpin Invoiced control visible and enabled, #/favourites shows Pinned and Recently viewed with Invoiced deduplicated and persisted across reload; visiting PO Overview separates Recent, unstarring Invoiced removes it from Pinned.', 'automated', 'none'],
  'A-16': ['e2e/v3-fixtures.js route mocks; registry/areas/report titles from app shell', 'e2e/v3-acceptance-routes.spec.js > all five area tiles and the All reports library expose each report once in the fixed order', 'All reports library test renders the five area tiles and canonical report entries and opens Find a report with a visible enabled search input, but filling the Invoiced question returns no Invoiced button/link in the dialog (line 90); tile navigation after the search is not reached.', 'failing', 'Product/integration defect: main.jsx palette searches labels only and exposes no report question/company/company-code index; the library search cannot match the question.'],
  'A-17': ['e2e/v3-fixtures.js installAcceptanceRoutes synthetic route mocks (no SAP data); commitment-ageing Coverage/Groups + lifecycle Statuses', 'e2e/v3-redesign-areas.spec.js > Procurement: order cards with denominators, origin/status visuals, aged path and explicit boundary or limitation', 'Procurement area test passed after waiting for data: Orders placed 10 orders, Still open/Overdue/Over 90 days cards, PO/No PO/Unresolved legend, report links, Over 90 days card opens Commitment Ageing with 91+/2026-02-28 and explicit line limitation.', 'partial', '90/91/180/181 bucket boundary arithmetic is proven by commitment-ageing service tests, not this browser spec.'],
  'A-18': ['e2e/v3-fixtures.js installAcceptanceRoutes synthetic route mocks (no SAP data); invoiced summary and lines with PO/NON_PO origins', 'e2e/v3-redesign-areas.spec.js > Finance & Payables: PO, No PO and unresolved origin slices, and a company trend that is PO only', 'Finance & Payables area test passed after waiting for data: PO/No PO/Without a PO/Unresolved labels, No PO legend opens Invoiced rows slice querying origin NON_PO, and the single-company PO invoice trend is labelled PO-linked origins only.', 'automated', 'none'],
  'A-19': ['e2e/v3-fixtures.js installAcceptanceRoutes synthetic route mocks (no SAP data); no project forecast contract (availability state)', 'e2e/v3-redesign-areas.spec.js > Projects & Margins: no real-data project margin claim without evidence; explicit availability panel and working chain reports', 'Projects & Margins area test passed: honest projection that project revenue/cost/forecast evidence is not published or certified (or clearly labelled synthetic -2.4 pp if present), chain report links visible, Down Payment Chains opens.', 'partial', 'No connected project budget/forecast/revenue contract or SAP field evidence exists; the synthetic waterfall is not certified real data.'],
  'A-20': ['e2e/v3-fixtures.js installAcceptanceRoutes synthetic route mocks (no SAP data); po-counts Companies/Vendors synthetic suppliers', 'e2e/v3-redesign-areas.spec.js > Suppliers: ranked PO-count bars and a vendor profile scoped to the selected supplier identity', 'Suppliers area loads the 0000900001 PO-count bar and unavailable top-three explanation, but clicking the bar opens Suppliers by PO count report and no Supplier profile dialog/region appears (line 193).', 'failing', 'Product/missing contract: stable supplier identity and supplier profile service are not published; area-page.jsx deliberately shows an unavailable profile explanation and routes to the report instead of a profile.'],
  'A-21': ['e2e/v3-fixtures.js installAcceptanceRoutes synthetic route mocks (no SAP data); invoice summary collections and fiscal periods', 'e2e/v3-redesign-areas.spec.js > Group finance: ISO selection drives one-currency chart/average; month opens matching Invoiced rows', 'Group finance area loads ISO/currency and fiscal panels with Group EUR unavailable, but has no \'Invoiced by month\'/\'Monthly invoiced\' panel or average; assertion at line 213 fails.', 'failing', 'Product/missing contract: calendar-month invoiced totals and a contract-approved monthly average are not published; area-page.jsx states this unavailable and shows fiscal-period panels only.'],
  'A-22': ['e2e/v3-fixtures.js installAcceptanceRoutes synthetic route mocks (no SAP data); stress scenarios over report, admin and export routes', 'e2e/v3-acceptance-routes.spec.js > every report and reference route opens by direct URL with its title and contract export eligibility', 'Report navigation test passed: /rows and /exports deep links select tabs, valid month slice shows January 2026, invalid month is cleared, malformed/retired routes render Page not found, admin settings alias canonicalises and #/information resolves.', 'automated', 'none'],
  'A-23': ['e2e/v3-fixtures.js gated route handlers: 424, 503, 409, zero line and empty selection', 'e2e/v3-redesign-states.spec.js > Availability: unpublished 424, version conflict 409, failed 503 retry and true zero versus empty stay distinct', 'Availability test passes 424 unpublished check but fails on 503 retry: Home Financials card shows \'Could not be loaded\' with no Retry/Refresh button (line 61); 409 and zero/empty checks not reached.', 'failing', 'Product defect: Home Financials card error state in compare-panels.jsx has no retry action/error reason; held last-good state is also not surfaced/covered.'],
  'A-24': ['e2e/v3-fixtures.js gated slow IE01 response, AE01 switch and revoked 403', 'e2e/v3-redesign-states.spec.js > Race: a slow old-company response cannot overwrite the new scope, and revoked access exposes no cached data', 'Race test passes the slow old IE01 vs AE01 stale-response check, but after revoking access the page does not surface denied/not permitted/no access/forbidden/403 text within the poll timeout (line 153).', 'failing', 'Product defect: Home renders a generic error state without an explicit access-denied/revoked reason on 403; stale data is not proven cleared by this assertion.'],
  'A-25': ['e2e/v3-fixtures.js precisionInvoiceLines (BHD 0.001, reversal, 9007199254740993.125) + empty scope', 'e2e/v3-redesign-scope-currency.spec.js > Currency precision: tiny signed, reversal, large exact amount and true zero stay exact without client coercion', 'Currency precision test passed: 0.001/-0.001 BHD, -250.000 reversal, 9007199254740993.125 large exact amount and no rounded 9007199254740992; empty scope shows dashes/unknown and no false 0% (regex fixed not to flag 70.0%).', 'automated', 'none'],
  'A-26': ['e2e/v3-fixtures.js genuine CSV/XLSX exportLines (toCsv/toXlsx from srv/files.ts), 409/422/403 gates', 'e2e/v3-redesign-states.spec.js > Exports: export dialog states scope/version/limit, downloads genuine CSV/XLSX, enforces 409/422/403 and never silently truncates', 'Exports test fails at line 206: clicking Export CSV on Invoiced Exports tab downloads directly and no export dialog appears; genuine CSV/XLSX fixture and workbook parser were added and verified in fixtures/fixture test.', 'failing', 'Product/integration defect: the scoped Export dialog is not wired on the Invoiced page (Export panel renders direct download buttons); other report exports are not proven by V3 specs.'],
  'A-27': ['e2e/v3-fixtures.js exportLines gate, browser session storage and localStorage inspection', 'e2e/v3-redesign-states.spec.js > Downloads: session history lists requests, clears on reload, re-authorises retries and stores no financial rows locally', 'Downloads test fails at line 320 expecting an export dialog before download; the Invoiced Exports tab has no Export dialog, so session history assertions are not reached.', 'failing', 'Product/integration defect: same missing Export dialog on Invoiced page blocks Downloads session-history flow.'],
  'A-28': ['e2e/v3-fixtures.js myAccess roles matrix (viewer/analyst/technical/admin)', 'e2e/v3-redesign-admin-prefs.spec.js > Admin role matrix: data feeds for technical/admin only, other admin pages admin only, viewer/analyst denied; no fake role switch', 'Admin role matrix passed: viewer/analyst see no Administration entry and are denied directly, technical gets Data Feeds only, admin gets all four pages, headings/denied states correct and no fake role switch.', 'automated', 'none'],
  'A-29': ['e2e/v3-fixtures.js synthetic route mocks; browser storage settings and Home layout', 'e2e/v3-redesign-admin-prefs.spec.js > Preferences: old settings routes reachable, theme/density/top-menu persist, reorder cancel/save/restore and no production role switch', 'Preferences test passed: old settings routes resolve; dark theme persists across reload; Compact/Exact, Line/Bars, Spacing and Side/Top appearance controls are present; Home reorder with IE01 scope shows five data-home-section rows, move-down cancel discards, save persists across reload after scope reapply, and restore defaults is visible; no role-preview wording and no conversion requests.', 'automated', 'none'],
  'A-30': ['e2e/v3-fixtures.js; viewport sizes 1440/1280/850/800/390/320 and reduced-motion media', 'e2e/v3-redesign-shell.spec.js > Responsive: rail geometry, 825px drawer, no overflow at 320/390/200% zoom and reduced motion', 'Responsive test passed: 1440 rail width 244-252, 1200 narrow <=228, 800px drawer with Escape/focus return, 850px rail, no horizontal overflow at 1280/390/320/720 and reduced-motion turns off animations.', 'partial', 'Target screenshot diffs are not attached/asserted by this spec (visual comparison owned by V1/V9 capture workstream).'],
  'A-31': ['e2e/v3-fixtures.js; request log, conversion-request log and DOM inspection (synthetic only)', 'e2e/v3-redesign-shell.spec.js > Release: no prototype engine, iframes, external CDNs or read-page writes', 'Release test passed: no iframes/prototype wording, all scripts same-origin, only GET/HEAD/OPTIONS requests and no conversion requests while browsing Home.', 'partial', 'Build-output and synthetic screenshot inspection remain manual/CI release checks, not assertions in this spec.'],
  'A-32': ['e2e/v3-fixtures.js installAcceptanceRoutes synthetic route mocks (no SAP data); direct hash route #/report/invoiced with title/question/export-eligibility and Information alias', 'e2e/v3-acceptance-routes.spec.js > every report and reference route opens by direct URL with its title and contract export eligibility', 'Route #/report/invoiced loads h1 Invoiced, single h1, required decision question, Exports tab with actionable Export CSV/Excel buttons and stable hash.', 'partial', 'V3 route check proves direct URL, title, question and export eligibility; detailed paging/filter/export contract remains in existing e2e/invoiced.spec.js.'],
  'A-33': ['e2e/v3-fixtures.js installAcceptanceRoutes synthetic route mocks (no SAP data); direct hash route #/report/paid with title/question/export-eligibility and Information alias', 'e2e/v3-acceptance-routes.spec.js > every report and reference route opens by direct URL with its title and contract export eligibility', 'Route #/report/paid loads h1 Paid, required question and Exports tab; with IE01 and 2026-01-01..2026-02-28 date scope the fixture returns paid/Lines version 6 and Export CSV/Excel buttons are eligible.', 'partial', 'Detailed Paid paging/filter/export contract remains in existing e2e/paid.spec.js.'],
  'A-34': ['e2e/v3-fixtures.js installAcceptanceRoutes synthetic route mocks (no SAP data); direct hash route #/report/invoice-timing with title/question/export-eligibility and Information alias', 'e2e/v3-acceptance-routes.spec.js > every report and reference route opens by direct URL with its title and contract export eligibility', 'Route #/report/invoice-timing loads h1 Invoice Timing, required question and Exports tab with Coverage/Groups CSV/Excel export buttons from invoice-timing fixture version 11.', 'partial', 'Detailed Invoice Timing paging/filter/export contract remains in existing e2e/invoice-timing.spec.js.'],
  'A-35': ['e2e/v3-fixtures.js installAcceptanceRoutes synthetic route mocks (no SAP data); direct hash route #/report/payables-ageing with title/question/export-eligibility and Information alias', 'e2e/v3-acceptance-routes.spec.js > every report and reference route opens by direct URL with its title and contract export eligibility', 'Route #/report/payables-ageing loads h1 Payables Ageing, required question and Exports tab with an explicit unavailable explanation and no CSV/Excel controls, matching the no-export contract.', 'partial', 'Detailed Payables Ageing contract remains in existing e2e/payables-ageing.spec.js.'],
  'A-36': ['e2e/v3-fixtures.js installAcceptanceRoutes synthetic route mocks (no SAP data); direct hash route #/report/committed with title/question/export-eligibility and Information alias', 'e2e/v3-acceptance-routes.spec.js > every report and reference route opens by direct URL with its title and contract export eligibility', 'Route #/report/committed loads h1 Committed, stable hash, single h1 and eligible Export CSV/Excel controls after date scope with committed/Lines fixture version 6, but the required decision question \'What did we commit to buying?\' is absent (line 43).', 'failing', 'Product/integration defect: app/dashboard/pages/committed/index.jsx ReportFrame omits question/explanation props (areas.js defines the question).'],
  'A-37': ['e2e/v3-fixtures.js installAcceptanceRoutes synthetic route mocks (no SAP data); direct hash route #/report/commitment-ageing with title/question/export-eligibility and Information alias', 'e2e/v3-acceptance-routes.spec.js > every report and reference route opens by direct URL with its title and contract export eligibility', 'Route #/report/commitment-ageing loads h1 Commitment Ageing, required question and Exports tab with eligible Coverage/Groups CSV/Excel controls from commitment-ageing fixture version 11.', 'partial', 'Detailed Commitment Ageing contract remains in existing e2e/commitment-ageing.spec.js.'],
  'A-38': ['e2e/v3-fixtures.js installAcceptanceRoutes synthetic route mocks (no SAP data); direct hash route #/report/open-commitment with title/question/export-eligibility and Information alias', 'e2e/v3-acceptance-routes.spec.js > every report and reference route opens by direct URL with its title and contract export eligibility', 'Route #/report/open-commitment loads h1 Open Commitment, stable hash, single h1 and eligible Exports controls after opening Exports tab with open-commitment Groups fixture version 8, but the required decision question \'What value is still outstanding?\' is absent (line 43).', 'failing', 'Product/integration defect: app/dashboard/pages/open-commitment/index.jsx ReportFrame omits question/explanation props.'],
  'A-39': ['e2e/v3-fixtures.js installAcceptanceRoutes synthetic route mocks (no SAP data); direct hash route #/report/received with title/question/export-eligibility and Information alias', 'e2e/v3-acceptance-routes.spec.js > every report and reference route opens by direct URL with its title and contract export eligibility', 'Route #/report/received loads h1 Received, stable hash, single h1 and eligible Exports controls from received/Events fixture version 7, but the required decision question \'What was received and when?\' is absent (line 43).', 'failing', 'Product/integration defect: app/dashboard/pages/received/index.jsx ReportFrame omits question/explanation props.'],
  'A-40': ['e2e/v3-fixtures.js installAcceptanceRoutes synthetic route mocks (no SAP data); direct hash route #/report/po-counts with title/question/export-eligibility and Information alias', 'e2e/v3-acceptance-routes.spec.js > every report and reference route opens by direct URL with its title and contract export eligibility', 'Route #/report/po-counts loads h1 PO counts, stable hash, single h1 and eligible Exports controls from po-counts Companies/Vendors fixture version 8, but the required decision question \'How many orders and lines were placed?\' is absent (line 43).', 'failing', 'Product/integration defect: app/dashboard/pages/po-counts/index.jsx ReportFrame omits question/explanation props.'],
  'A-41': ['e2e/v3-fixtures.js installAcceptanceRoutes synthetic route mocks (no SAP data); direct hash route #/report/po-overview with title/question/export-eligibility and Information alias', 'e2e/v3-acceptance-routes.spec.js > every report and reference route opens by direct URL with its title and contract export eligibility', 'Route #/report/po-overview loads h1 PO Overview, required question and Exports tab with eligible export controls across po-counts, open-commitment, commitment-ageing and lifecycle fixture versions.', 'partial', 'Detailed PO Overview contract remains in existing e2e/po-overview.spec.js.'],
  'A-42': ['e2e/v3-fixtures.js installAcceptanceRoutes synthetic route mocks (no SAP data); direct hash route #/report/people with title/question/export-eligibility and Information alias', 'e2e/v3-acceptance-routes.spec.js > every report and reference route opens by direct URL with its title and contract export eligibility', 'Route #/report/people loads h1 People, stable hash, single h1 and no CSV/Excel export controls as required, but the required decision question \'Who is creating the orders?\' is absent (line 43).', 'failing', 'Product/integration defect: app/dashboard/pages/people/index.jsx ReportFrame omits question/explanation props.'],
  'A-43': ['e2e/v3-fixtures.js installAcceptanceRoutes synthetic route mocks (no SAP data); direct hash route #/report/down-payment-summary with title/question/export-eligibility and Information alias', 'e2e/v3-acceptance-routes.spec.js > every report and reference route opens by direct URL with its title and contract export eligibility', 'Route #/report/down-payment-summary loads h1 Down Payment Chains, required question and Exports tab with eligible Coverage/Groups CSV/Excel buttons from down-payment-chains fixture version 11.', 'partial', 'Detailed Down Payment Chains contract remains in existing e2e/down-payment-summary.spec.js.'],
  'A-44': ['e2e/v3-fixtures.js installAcceptanceRoutes synthetic route mocks (no SAP data); direct hash route #/report/dpc-chain-list with title/question/export-eligibility and Information alias', 'e2e/v3-acceptance-routes.spec.js > every report and reference route opens by direct URL with its title and contract export eligibility', 'Route #/report/dpc-chain-list loads h1 Down Payment Chain List, required question and Exports tab with eligible Chains CSV/Excel buttons from fixture version 11.', 'partial', 'Detailed Down Payment Chain List contract remains in existing e2e/dpc-chain-list.spec.js.'],
  'A-45': ['e2e/v3-fixtures.js installAcceptanceRoutes synthetic route mocks (no SAP data); direct hash route #/report/supplier-classes with title/question/export-eligibility and Information alias', 'e2e/v3-acceptance-routes.spec.js > every report and reference route opens by direct URL with its title and contract export eligibility', 'Route #/report/supplier-classes loads h1 Spend by supplier class, required question and an Exports tab with explicit unavailable state and no CSV/Excel controls as required.', 'partial', 'Detailed supplier-class contract remains in existing e2e/supplier-classes.spec.js.'],
  'A-46': ['e2e/v3-fixtures.js installAcceptanceRoutes synthetic route mocks (no SAP data); direct hash route #/report/supplier-po-counts with title/question/export-eligibility and Information alias', 'e2e/v3-acceptance-routes.spec.js > every report and reference route opens by direct URL with its title and contract export eligibility', 'Route #/report/supplier-po-counts loads h1 Suppliers by PO count, required question and Exports tab with eligible Vendors CSV/Excel buttons from po-counts fixture version 8.', 'partial', 'Detailed Suppliers by PO count contract remains in existing e2e/supplier-po-counts.spec.js.'],
  'A-47': ['e2e/v3-fixtures.js installAcceptanceRoutes synthetic route mocks (no SAP data); direct hash route #/report/fiscal-trend with title/question/export-eligibility and Information alias', 'e2e/v3-acceptance-routes.spec.js > every report and reference route opens by direct URL with its title and contract export eligibility', 'Route #/report/fiscal-trend loads h1 Fiscal Trend, required question, stable hash, single h1 and Exports tab with eligible Export CSV/Excel controls from fiscal-periods fixture version 7; registry exportFormats now declares csv and xlsx after #358.', 'partial', 'Detailed Fiscal Trend paging, sort and export contract remains in existing e2e/fiscal-trend.spec.js and e2e/export-integrity-v3.spec.js; original Acceptance.csv row text is preserved verbatim.'],
  'A-48': ['e2e/v3-fixtures.js installAcceptanceRoutes synthetic route mocks (no SAP data); direct hash route #/report/invoiced-by-company with title/question/export-eligibility and Information alias', 'e2e/v3-acceptance-routes.spec.js > every report and reference route opens by direct URL with its title and contract export eligibility', 'Route #/report/invoiced-by-company loads h1 Invoiced by company, required question and Exports tab with explicit no-export explanation and no CSV/Excel controls as required.', 'partial', 'Detailed Invoiced by company contract remains in existing e2e/invoiced-by-company.spec.js.'],
  'A-49': ['e2e/v3-fixtures.js installAcceptanceRoutes synthetic route mocks (no SAP data); direct hash route #/report/information with title/question/export-eligibility and Information alias', 'e2e/v3-acceptance-routes.spec.js > every report and reference route opens by direct URL with its title and contract export eligibility', 'Route #/report/information loads h1 Information, single h1, no export controls and no decision question required; #/information alias resolves to the same page.', 'partial', 'V3 route check proves direct URL, title, single h1, no export and alias; detailed reference content is covered by the repository reference-page tests.'],
  'A-50': ['e2e/v3-fixtures.js installAcceptanceRoutes synthetic route mocks (no SAP data); roles permits/denies #/admin/data-feeds; admin feeds/snapshots/settings/access mocks', 'e2e/v3-redesign-admin-prefs.spec.js > Admin role matrix: data feeds for technical/admin only, other admin pages admin only, viewer/analyst denied; no fake role switch; e2e/v3-redesign-admin-prefs.spec.js > Admin pages: Data Feeds, Snapshots, Admin Settings and Users & Access load with their headings and safe empty/denied states', 'Admin pages test passed: Data Feeds, Snapshots, Admin Settings and Users & Access load their headings under admin fixture with safe unavailable/empty states, no practice wording, rollback disabled/absent; legacy admin/settings-admin alias canonicalises.', 'automated', 'none'],
  'A-51': ['e2e/v3-fixtures.js installAcceptanceRoutes synthetic route mocks (no SAP data); roles permits/denies #/admin/snapshots; admin feeds/snapshots/settings/access mocks', 'e2e/v3-redesign-admin-prefs.spec.js > Admin role matrix: data feeds for technical/admin only, other admin pages admin only, viewer/analyst denied; no fake role switch; e2e/v3-redesign-admin-prefs.spec.js > Admin pages: Data Feeds, Snapshots, Admin Settings and Users & Access load with their headings and safe empty/denied states', 'Admin pages test passed: Data Feeds, Snapshots, Admin Settings and Users & Access load their headings under admin fixture with safe unavailable/empty states, no practice wording, rollback disabled/absent; legacy admin/settings-admin alias canonicalises.', 'automated', 'none'],
  'A-52': ['e2e/v3-fixtures.js installAcceptanceRoutes synthetic route mocks (no SAP data); roles permits/denies #/admin/admin-settings; admin feeds/snapshots/settings/access mocks', 'e2e/v3-redesign-admin-prefs.spec.js > Admin role matrix: data feeds for technical/admin only, other admin pages admin only, viewer/analyst denied; no fake role switch; e2e/v3-redesign-admin-prefs.spec.js > Admin pages: Data Feeds, Snapshots, Admin Settings and Users & Access load with their headings and safe empty/denied states', 'Admin pages test passed: Data Feeds, Snapshots, Admin Settings and Users & Access load their headings under admin fixture with safe unavailable/empty states, no practice wording, rollback disabled/absent; legacy admin/settings-admin alias canonicalises.', 'automated', 'none'],
  'A-53': ['e2e/v3-fixtures.js installAcceptanceRoutes synthetic route mocks (no SAP data); roles permits/denies #/admin/users-access; admin feeds/snapshots/settings/access mocks', 'e2e/v3-redesign-admin-prefs.spec.js > Admin role matrix: data feeds for technical/admin only, other admin pages admin only, viewer/analyst denied; no fake role switch; e2e/v3-redesign-admin-prefs.spec.js > Admin pages: Data Feeds, Snapshots, Admin Settings and Users & Access load with their headings and safe empty/denied states', 'Admin pages test passed: Data Feeds, Snapshots, Admin Settings and Users & Access load their headings under admin fixture with safe unavailable/empty states, no practice wording, rollback disabled/absent; legacy admin/settings-admin alias canonicalises.', 'automated', 'none'],
  'A-54': ['e2e/v3-fixtures.js genuine CSV/XLSX exportLines (toCsv/toXlsx from srv/files.ts, srv/files.ts @jod export column contract); export fixture test', 'e2e/v3-redesign-states.spec.js > Exports + test/v3-acceptance-fixtures.test.js > acceptance XLSX fixture/export proof (genuine CSV/XLSX workbook, scope and 409/422/403)', 'Fixture test opens genuine CSV/XLSX outputs (Rows and About this export sheets, 12-column header, exact currency-scale values, currency codes, row_count 2, scope IE01) and negative precision cases pass; browser Invoiced Exports test fails at states:206 because no export dialog opens.', 'failing', 'Product/integration defect: export dialog is missing on Invoiced page; Lines paging/sort and supplierSpend cap remain covered by existing e2e/invoiced.spec.js, not V3 specs.'],
  'A-55': ['e2e/v3-fixtures.js installAcceptanceRoutes synthetic route mocks (no SAP data); export eligibility only for #/report/paid', 'e2e/v3-acceptance-routes.spec.js > export eligibility only; full contract remains in existing e2e/paid.spec.js', 'Route export-eligibility assertion passed for A-55: actionable CSV/Excel export controls appear on the Exports tab for the fixture-backed report scope (data version present). Full CSV/XLSX download, limits and file-scope contract is not exercised by this V3 route test.', 'partial', 'Detailed export contract remains in existing e2e/paid.spec.js; question/export eligibility route loop also checks all reports with soft assertions.'],
  'A-56': ['e2e/v3-fixtures.js installAcceptanceRoutes synthetic route mocks (no SAP data); export eligibility only for #/report/invoice-timing', 'e2e/v3-acceptance-routes.spec.js > export eligibility only; full contract remains in existing e2e/invoice-timing.spec.js', 'Route export-eligibility assertion passed for A-56: actionable CSV/Excel export controls appear on the Exports tab for the fixture-backed report scope (data version present). Full CSV/XLSX download, limits and file-scope contract is not exercised by this V3 route test.', 'partial', 'Detailed export contract remains in existing e2e/invoice-timing.spec.js.'],
  'A-57': ['e2e/v3-fixtures.js installAcceptanceRoutes synthetic route mocks (no SAP data); export eligibility only for #/report/committed', 'e2e/v3-acceptance-routes.spec.js > export eligibility only; full contract remains in existing e2e/committed-rows.spec.js', 'Route export-eligibility assertion passed for A-57: actionable CSV/Excel export controls appear on the Exports tab for the fixture-backed report scope (data version present). Full CSV/XLSX download, limits and file-scope contract is not exercised by this V3 route test.', 'partial', 'Detailed export contract remains in existing e2e/committed-rows.spec.js; this route fails separately on missing decision question (A-36).'],
  'A-58': ['e2e/v3-fixtures.js installAcceptanceRoutes synthetic route mocks (no SAP data); export eligibility only for #/report/commitment-ageing', 'e2e/v3-acceptance-routes.spec.js > export eligibility only; full contract remains in existing e2e/commitment-ageing.spec.js', 'Route export-eligibility assertion passed for A-58: actionable CSV/Excel export controls appear on the Exports tab for the fixture-backed report scope (data version present). Full CSV/XLSX download, limits and file-scope contract is not exercised by this V3 route test.', 'partial', 'Detailed export contract remains in existing e2e/commitment-ageing.spec.js.'],
  'A-59': ['e2e/v3-fixtures.js installAcceptanceRoutes synthetic route mocks (no SAP data); export eligibility only for #/report/open-commitment', 'e2e/v3-acceptance-routes.spec.js > export eligibility only; full contract remains in existing e2e/open-commitment.spec.js', 'Route export-eligibility assertion passed for A-59: actionable CSV/Excel export controls appear on the Exports tab for the fixture-backed report scope (data version present). Full CSV/XLSX download, limits and file-scope contract is not exercised by this V3 route test.', 'partial', 'Detailed export contract remains in existing e2e/open-commitment.spec.js; this route fails separately on missing decision question (A-38).'],
  'A-60': ['e2e/v3-fixtures.js installAcceptanceRoutes synthetic route mocks (no SAP data); export eligibility only for #/report/received', 'e2e/v3-acceptance-routes.spec.js > export eligibility only; full contract remains in existing e2e/received.spec.js', 'Route export-eligibility assertion passed for A-60: actionable CSV/Excel export controls appear on the Exports tab for the fixture-backed report scope (data version present). Full CSV/XLSX download, limits and file-scope contract is not exercised by this V3 route test.', 'partial', 'Detailed export contract remains in existing e2e/received.spec.js; this route fails separately on missing decision question (A-39).'],
  'A-61': ['e2e/v3-fixtures.js installAcceptanceRoutes synthetic route mocks (no SAP data); export eligibility only for #/report/po-counts', 'e2e/v3-acceptance-routes.spec.js > export eligibility only; full contract remains in existing e2e/po-counts.spec.js', 'Route export-eligibility assertion passed for A-61: actionable CSV/Excel export controls appear on the Exports tab for the fixture-backed report scope (data version present). Full CSV/XLSX download, limits and file-scope contract is not exercised by this V3 route test.', 'partial', 'Detailed export contract remains in existing e2e/po-counts.spec.js; this route fails separately on missing decision question (A-40).'],
  'A-62': ['e2e/v3-fixtures.js installAcceptanceRoutes synthetic route mocks (no SAP data); export eligibility only for #/report/po-overview', 'e2e/v3-acceptance-routes.spec.js > export eligibility only; full contract remains in existing e2e/po-overview.spec.js', 'Route export-eligibility assertion passed for A-62: actionable CSV/Excel export controls appear on the Exports tab for the fixture-backed report scope (data version present). Full CSV/XLSX download, limits and file-scope contract is not exercised by this V3 route test.', 'partial', 'Detailed export contract remains in existing e2e/po-overview.spec.js.'],
  'A-63': ['e2e/v3-fixtures.js installAcceptanceRoutes synthetic route mocks (no SAP data); export eligibility only for #/report/down-payment-summary', 'e2e/v3-acceptance-routes.spec.js > export eligibility only; full contract remains in existing e2e/down-payment-summary.spec.js', 'Route export-eligibility assertion passed for A-63: actionable CSV/Excel export controls appear on the Exports tab for the fixture-backed report scope (data version present). Full CSV/XLSX download, limits and file-scope contract is not exercised by this V3 route test.', 'partial', 'Detailed export contract remains in existing e2e/down-payment-summary.spec.js.'],
  'A-64': ['e2e/v3-fixtures.js installAcceptanceRoutes synthetic route mocks (no SAP data); export eligibility only for #/report/dpc-chain-list', 'e2e/v3-acceptance-routes.spec.js > export eligibility only; full contract remains in existing e2e/dpc-chain-list.spec.js', 'Route export-eligibility assertion passed for A-64: actionable CSV/Excel export controls appear on the Exports tab for the fixture-backed report scope (data version present). Full CSV/XLSX download, limits and file-scope contract is not exercised by this V3 route test.', 'partial', 'Detailed export contract remains in existing e2e/dpc-chain-list.spec.js.'],
  'A-65': ['e2e/v3-fixtures.js installAcceptanceRoutes synthetic route mocks (no SAP data); export eligibility only for #/report/supplier-po-counts', 'e2e/v3-acceptance-routes.spec.js > export eligibility only; full contract remains in existing e2e/supplier-po-counts.spec.js', 'Route export-eligibility assertion passed for A-65: actionable CSV/Excel export controls appear on the Exports tab for the fixture-backed report scope (data version present). Full CSV/XLSX download, limits and file-scope contract is not exercised by this V3 route test.', 'partial', 'Detailed export contract remains in existing e2e/supplier-po-counts.spec.js; Committed/Open Commitment/Received/PO counts route question defects are tracked separately (A-36/A-38/A-39/A-40).'],
};

// Every original acceptance item with requirement/screen/fixture/automated test/
// expected/actual/status/blocker made explicit from the verbatim row and details.
export const ACCEPTANCE_TRACE = ORIGINAL_ACCEPTANCE_ROWS.map(([screen, route, requirement, expected], index) => {
  const id = `A-${String(index + 1).padStart(2, '0')}`;
  const [fixture, automatedTest, actual, status, blocker] = ACCEPTANCE_TRACE_DETAILS[id];
  return {
    id,
    screen,
    route: route || 'cross-screen / shell (no hash route)',
    requirement,
    fixture,
    automatedTest,
    expected,
    actual,
    status,
    blocker,
  };
});

const TRACE_FIELDS = ['id', 'screen', 'route', 'requirement', 'fixture', 'automatedTest', 'expected', 'actual', 'status', 'blocker'];

test('acceptance trace documents every original Acceptance.csv row, including All reports, without lowering the target', () => {
  assert.equal(ORIGINAL_ACCEPTANCE_ROWS.length, 65);
  assert.equal(ACCEPTANCE_TRACE.length, 65);
  assert.deepEqual(Object.keys(ACCEPTANCE_TRACE_DETAILS), ACCEPTANCE_TRACE.map((item) => item.id));
  assert.deepEqual(ACCEPTANCE_TRACE.map((item) => item.id), ORIGINAL_ACCEPTANCE_ROWS.map((_, index) => `A-${String(index + 1).padStart(2, '0')}`));
  for (const [index, item] of ACCEPTANCE_TRACE.entries()) {
    const original = ORIGINAL_ACCEPTANCE_ROWS[index];
    assert.equal(item.screen, original[0], `${item.id} screen preserved`);
    assert.equal(item.requirement, original[2], `${item.id} exercise preserved`);
    assert.equal(item.expected, original[3], `${item.id} proof preserved`);
    for (const key of TRACE_FIELDS) {
      assert.equal(typeof item[key], 'string', `${item.id} ${key} is text`);
      assert.ok(item[key].trim().length > 0, `${item.id} ${key} is documented`);
    }
    assert.match(item.automatedTest, /e2e\/v3-|test\/v3-acceptance-fixtures\.test\.js/, `${item.id} names an automated test`);
    assert.ok(['automated', 'partial', 'blocked', 'failing'].includes(item.status), `${item.id} status`);
  }
  const allReports = ACCEPTANCE_TRACE.find((item) => item.screen === 'All reports');
  assert.ok(allReports, 'All reports row is mapped');
  assert.equal(allReports.requirement, 'Follow each canonical library entry and all five area tiles');
  assert.match(allReports.automatedTest, /v3-acceptance-routes\.spec\.js/);
  // The repeated route screen names (Invoiced, Paid, ...) are preserved as separate route and export requirements.
  assert.equal(ACCEPTANCE_TRACE.filter((item) => item.screen === 'Invoiced').length, 2);
  assert.equal(ACCEPTANCE_TRACE.filter((item) => item.route.startsWith('#/')).length, 34);
  // Every spec header comment names All reports or its mapped cross-cutting rows.
  assert.match(readFileSync(new URL('../e2e/v3-acceptance-routes.spec.js', import.meta.url), 'utf8').split('\n').slice(0, 8).join('\n'), /All reports/);
});
