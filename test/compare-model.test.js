// Unit tests for the pure Overview and Compare companies model helpers.
// Synthetic values only. Money stays exact strings; counts and ratios use BigInt.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  THRESHOLDS,
  SUPPLIER_RANK_ORDER,
  activityModel,
  buildActivityDrill,
  buildCompanies,
  compareDescThenCode,
  currencyGroups,
  exactBarWidth,
  formatCompactMoney,
  formatCompactMoneyResult,
  formatMoney,
  initialCurrency,
  invoiceCounts,
  maxExactMagnitude,
  measureCoverage,
  noPoIndicator,
  orderVolumeModel,
  performanceRows,
  publicationGaps,
  rankedOrderVolume,
  ratioPercent,
  rowsForCompany,
  scopeSummary,
  supplierNarrowSuggestion,
  supplierRankUrl,
  topSupplier,
} from '../app/dashboard/compare-model.js';

const summary = (overrides = {}) => ({
  readiness: 'ready', version: 5, covered_from: '2026-01-01', covered_to: '2026-02-28',
  not_published: [], totals: [], ...overrides,
});

test('compare money formatting delegates to the shared exact formatter with K/M/B and accounting negatives', () => {
  assert.equal(formatCompactMoney('100'), '100.00');
  assert.equal(formatCompactMoney('1004.9995'), '1.00K');
  assert.equal(formatCompactMoney('1234999.995'), '1.23M');
  assert.equal(formatCompactMoney('999995'), '1.00M');
  assert.equal(formatCompactMoney('999994.995'), '999.99K');
  // A tiny signed value suppresses negative rounded zero; the exact residual
  // stays available through the shared formatter's result object.
  assert.equal(formatCompactMoney('-0.004'), '0.00');
  assert.equal(formatCompactMoneyResult('-0.004').accessibleText, '0.00 (exact -0.004)');
  assert.equal(formatCompactMoneyResult('-0.004').residualNonZero, true);
  assert.equal(formatCompactMoney('0'), '0.00');
  assert.equal(formatCompactMoney('9007199254740993.125'), '9007199.25B');
  assert.equal(formatCompactMoney('not a number'), null);
  // Exact is grouped, two decimals and accounting negatives, never raw text.
  assert.equal(formatMoney('100.0000', true), '100.00');
  assert.equal(formatMoney('100.0000', false), '100.00');
  assert.equal(formatMoney('4307094.84', true), '4,307,094.84');
  assert.equal(formatMoney('-155245.800000', true), '(155,245.80)');
  assert.equal(formatMoney('999.999', true), '1,000.00');
  assert.equal(formatMoney('9007199254740993.01', true), '9,007,199,254,740,993.01');
  assert.equal(formatMoney('100.0000', true, { preferences: { grouping: 'point' } }), '100,00');
});

test('ratioPercent is a BigInt ratio over the same population and needs a denominator', () => {
  assert.equal(ratioPercent(1n, 2n), '50.0');
  assert.equal(ratioPercent('1', '2'), '50.0');
  assert.equal(ratioPercent(9n, 98n), '9.2');
  assert.equal(ratioPercent(0n, 5n), '0.0');
  assert.equal(ratioPercent(3n, 0n), null);
  assert.equal(ratioPercent(null, 2n), null);
  assert.equal(ratioPercent(2n, 3n), '66.7');
});

test('buildCompanies resolves authorised rows, explicit selection, role-safe names and inferred ISO', () => {
  const rows = [
    { code: 'IE01', name: 'Synthetic Euro Company One', currency: 'EUR' },
    { code: 'AE01', name: null, currency: 'AED' },
    { code: 'EU04', name: 'Synthetic Four', currency: 'EUR' },
  ];
  const explicit = buildCompanies({ rows, view: { companies: 'IE01,AE01' } });
  assert.deepEqual(explicit.map((company) => company.code), ['IE01', 'AE01']);
  assert.equal(explicit[1].name, null);
  assert.equal(explicit[1].nameWithheld, true);
  assert.equal(explicit[0].currency, 'EUR');
  const all = buildCompanies({ rows, view: { companies: 'all' } });
  assert.deepEqual(all.map((company) => company.code), ['IE01', 'AE01', 'EU04']);
  // No scope resolves to no companies, never to all authorised companies.
  assert.deepEqual(buildCompanies({ rows, view: { companies: '' } }), []);
  // Local currency can be inferred from a LOCAL summary row when the company endpoint omits it.
  const inferred = buildCompanies({
    rows: [{ code: 'S001', name: 'Synthetic Company 01' }],
    view: { companies: 'S001' },
    summaries: [summary({ totals: [{ company_code: 'S001', basis: 'LOCAL', currency: 'JPY', total: '1' }] })],
  });
  assert.equal(inferred[0].currency, 'JPY');
});

test('currency groups count companies and keep a stable default without changing selection', () => {
  const companies = [
    { code: 'IE01', currency: 'EUR' },
    { code: 'AE01', currency: 'AED' },
    { code: 'EU02', currency: 'EUR' },
  ];
  const groups = currencyGroups(companies);
  assert.deepEqual(groups.map((group) => [group.currency, group.count]), [['EUR', 2], ['AED', 1]]);
  assert.equal(initialCurrency(companies, groups), 'EUR');
  const mixed = [{ code: 'IE01', currency: 'EUR' }, { code: 'AE01', currency: 'AED' }];
  const mixedGroups = currencyGroups(mixed);
  assert.deepEqual(mixedGroups.map((group) => group.currency), ['AED', 'EUR']);
  // First selected company's own ISO decides the initial view.
  assert.equal(initialCurrency(mixed, mixedGroups), 'EUR');
  assert.equal(initialCurrency([{ code: 'AE01', currency: 'AED' }], mixedGroups), 'AED');
});

test('invoiceCounts counts one basis only, prefers LOCAL for the company-currency dashboard, and falls back to DOCUMENT', () => {
  const data = summary({
    totals: [
      { company_code: 'IE01', basis: 'DOCUMENT', currency: 'EUR', origin: 'PO', total: '100.00', lines: 4 },
      { company_code: 'IE01', basis: 'DOCUMENT', currency: 'EUR', origin: 'NON_PO', total: '60.00', lines: 1 },
      { company_code: 'IE01', basis: 'LOCAL', currency: 'EUR', origin: 'PO', total: '100.00', lines: 1 },
      { company_code: 'IE01', basis: 'LOCAL', currency: 'EUR', origin: 'NON_PO', total: '60.00', lines: 1 },
    ],
  });
  const counts = invoiceCounts(data);
  assert.equal(counts.basis, 'LOCAL');
  assert.equal(counts.byCompany.get('IE01').total, 2n);
  assert.equal(counts.byCompany.get('IE01').nonPo, 1n);
  const fallback = invoiceCounts(summary({
    totals: [{ company_code: 'IE01', basis: 'DOCUMENT', currency: 'BHD', origin: 'PO', total: '10.00', lines: 4 }],
  }));
  assert.equal(fallback.basis, 'DOCUMENT');
  assert.equal(fallback.byCompany.get('IE01').total, 4n);
  const indicator = noPoIndicator({ loading: false, data, error: null }, null);
  assert.equal(indicator.state, 'ready');
  assert.equal(indicator.numerator, '1');
  assert.equal(indicator.denominator, '2');
  assert.equal(indicator.rate, '50.0');
  assert.equal(indicator.text, '1 of 2 invoice lines');
  // 424 never becomes zero activity.
  const unpublished = noPoIndicator({ loading: false, data: null, error: { status: 424, code: 'SourceNotPublished' } }, null);
  assert.equal(unpublished.state, 'unavailable');
  // wrong period has no figure for the selected dates.
  const wrong = noPoIndicator({ loading: false, data: summary({ readiness: 'wrong-period' }), error: null }, null);
  assert.equal(wrong.state, 'unavailable');
});

test('measureCoverage reports 2 of 3 partial and names the unpublished company', () => {
  const state = {
    loading: false,
    error: null,
    data: summary({
      readiness: 'partial',
      not_published: ['EU04'],
      totals: [
        { company_code: 'EU02', basis: 'LOCAL', currency: 'EUR', total: '100.00', lines: 1 },
        { company_code: 'EU03', basis: 'LOCAL', currency: 'EUR', total: '200.00', lines: 1 },
      ],
    }),
  };
  const coverage = measureCoverage(state, ['EU02', 'EU03', 'EU04']);
  assert.equal(coverage.total, 3);
  assert.equal(coverage.reported, 2);
  assert.deepEqual(coverage.missing, ['EU04']);
  assert.equal(coverage.partial, true);
  assert.equal(coverage.label, '2 of 3 reporting · Partial coverage');
  const unpublished = measureCoverage({ loading: false, data: null, error: { status: 424 } }, ['IE01']);
  assert.equal(unpublished.status, 'unpublished');
  assert.equal(unpublished.missing[0], 'IE01');
});

test('rowsForCompany prefers LOCAL, falls back to DOCUMENT and never mixes currencies', () => {
  const data = summary({
    totals: [
      { company_code: 'IE01', basis: 'DOCUMENT', currency: 'USD', total: '10.00', lines: 1 },
      { company_code: 'IE01', basis: 'LOCAL', currency: 'EUR', origin: 'PO', total: '100.00', lines: 1 },
      { company_code: 'IE01', basis: 'LOCAL', currency: 'EUR', origin: 'NON_PO', total: '60.00', lines: 1 },
    ],
  });
  const local = rowsForCompany(data, 'IE01', 'EUR');
  assert.equal(local.basis, 'LOCAL');
  assert.equal(local.rows.length, 2);
  const documentOnly = rowsForCompany(summary({
    totals: [{ company_code: 'EU02', basis: 'DOCUMENT', currency: 'EUR', total: '50.00', lines: 1 }],
  }), 'EU02', 'EUR');
  assert.equal(documentOnly.basis, 'DOCUMENT');
  assert.equal(documentOnly.rows.length, 1);
  // A different currency never borrows another currency's row.
  assert.deepEqual(rowsForCompany(data, 'IE01', 'AED').rows, []);
});

test('fiscal periods become aligned monthly count buckets with gaps and no invented months', () => {
  const fiscalState = {
    loading: false,
    error: null,
    data: {
      version: 7,
      more: false,
      rows: [
        { version: 7, company_code: 'IE01', fiscal_year: '2025', fiscal_period: 13, basis: 'DOCUMENT', currency: 'EUR', origin: 'NON_PO', total: '10.00', lines: 1 },
        { version: 7, company_code: 'IE01', fiscal_year: '2026', fiscal_period: 1, basis: 'DOCUMENT', currency: 'EUR', origin: 'PO', total: '100.00', lines: 2 },
        { version: 7, company_code: 'IE01', fiscal_year: '2026', fiscal_period: 1, basis: 'DOCUMENT', currency: 'EUR', origin: 'NON_PO', total: '60.00', lines: 1 },
        // February is missing: gap, never zero.
        { version: 7, company_code: 'IE01', fiscal_year: '2026', fiscal_period: 3, basis: 'DOCUMENT', currency: 'EUR', origin: 'PO', total: '30.00', lines: 4 },
        { version: 7, company_code: 'AE01', fiscal_year: '2026', fiscal_period: 1, basis: 'DOCUMENT', currency: 'AED', origin: 'NON_PO', total: '200.00', lines: 1 },
      ],
    },
  };
  const model = activityModel({
    fiscalState, view: { companies: 'IE01', from: '2026-01-01', to: '2026-03-31' },
    selectedCodesList: ['IE01'], selectedCurrency: 'EUR', mode: 'volume', originChoice: 'all',
  });
  assert.equal(model.status, 'ready');
  assert.equal(model.basis, 'DOCUMENT');
  assert.deepEqual(model.rows.map((row) => row.month), ['2026-01', '2026-02', '2026-03']);
  assert.equal(model.rows[0].value, '3');
  assert.equal(model.rows[1].gap, true);
  assert.equal(model.rows[1].value, null);
  assert.equal(model.rows[2].value, '4');
  assert.equal(model.specialExcluded, 1);
  assert.match(model.ordersUnavailable, /placed-order counts are not published/i);
  // Exceptions uses only published No-PO invoice lines; overdue stays unavailable.
  const exceptions = activityModel({
    fiscalState, view: { companies: 'IE01', from: '2026-01-01', to: '2026-03-31' },
    selectedCodesList: ['IE01'], selectedCurrency: 'EUR', mode: 'exceptions',
  });
  assert.equal(exceptions.rows[0].value, '1');
  assert.equal(exceptions.rows[1].gap, true);
  assert.equal(exceptions.rows[2].gap, true);
  assert.equal(exceptions.overdueUnavailable, true);
  assert.equal(exceptions.seriesLabel, 'Invoice lines without PO');
  // Single-company PO-only trend is distinct from all origins.
  const poOnly = activityModel({
    fiscalState, view: { companies: 'IE01', from: '2026-01-01', to: '2026-03-31' },
    selectedCodesList: ['IE01'], selectedCurrency: 'EUR', mode: 'volume', originChoice: 'PO',
  });
  assert.equal(poOnly.rows[0].value, '2');
  assert.equal(poOnly.rows[1].gap, true);
  assert.equal(poOnly.rows[2].value, '4');
  assert.equal(poOnly.seriesLabel, 'PO-only invoice lines');
  // Applied date range filters months; outside range is empty, not fabricated.
  const narrowed = activityModel({
    fiscalState, view: { companies: 'IE01', from: '2026-01-01', to: '2026-01-31' },
    selectedCodesList: ['IE01'], selectedCurrency: 'EUR', mode: 'volume', originChoice: 'all',
  });
  assert.deepEqual(narrowed.rows.map((row) => row.month), ['2026-01']);
  const outside = activityModel({
    fiscalState, view: { companies: 'IE01', from: '2026-04-01', to: '2026-04-30' },
    selectedCodesList: ['IE01'], selectedCurrency: 'EUR',
  });
  assert.equal(outside.status, 'empty');
});

test('buildActivityDrill carries the exact month and selection into Invoiced rows', () => {
  const drill = buildActivityDrill({
    month: '2026-01', company: 'IE01', basis: 'DOCUMENT', currency: 'EUR',
    view: { from: '2026-01-01', to: '2026-02-28' },
  });
  assert.equal(drill.ok, true);
  assert.equal(drill.serialized, 'month=2026-01;company=IE01;basis=DOCUMENT;currency=EUR');
  assert.equal(drill.hash, `#/report/invoiced/rows?slice=${encodeURIComponent('month=2026-01;company=IE01;basis=DOCUMENT;currency=EUR')}`);
  const invalid = buildActivityDrill({ month: '2026-13' });
  assert.equal(invalid.ok, false);
  const outOfRange = buildActivityDrill({
    month: '2026-03', company: 'IE01', basis: 'DOCUMENT', currency: 'EUR',
    view: { from: '2026-01-01', to: '2026-02-28' },
  });
  assert.equal(outOfRange.ok, false);
  assert.match(outOfRange.reason, /outside the applied posting-date range/);
  const noCompany = buildActivityDrill({ month: '2026-01', basis: 'DOCUMENT', origin: 'NON_PO' });
  assert.equal(noCompany.serialized, 'month=2026-01;basis=DOCUMENT;origin=NON_PO');
});

test('performance rows never fabricate overdue or margin, use count context and stable code order', () => {
  const companies = [
    { code: 'IE01', name: 'Synthetic Euro Company One', currency: 'EUR' },
    { code: 'AE01', name: 'Synthetic Dirham Company One', currency: 'AED' },
    { code: 'EU04', name: 'Synthetic Four', currency: 'EUR' },
  ];
  const invoicedState = {
    loading: false,
    error: null,
    data: summary({
      not_published: ['EU04'],
      readiness: 'partial',
      totals: [
        { company_code: 'IE01', basis: 'LOCAL', currency: 'EUR', origin: 'PO', total: '100.00', lines: 1 },
        { company_code: 'IE01', basis: 'LOCAL', currency: 'EUR', origin: 'NON_PO', total: '60.00', lines: 1 },
        { company_code: 'AE01', basis: 'LOCAL', currency: 'AED', origin: 'NON_PO', total: '200.00', lines: 1 },
      ],
    }),
  };
  const poCompaniesState = {
    loading: false,
    error: null,
    data: { version: 8, rows: [
      { company_code: 'IE01', po_headers: 10, po_lines: 25, date_from: '2026-01-01', date_to: '2026-02-28' },
      { company_code: 'AE01', po_headers: 4, po_lines: 9, date_from: '2026-01-01', date_to: '2026-02-28' },
    ] },
  };
  const { rows } = performanceRows({ companies, invoicedState, poCompaniesState });
  // All overdue counts are unavailable, so the stable code order is used.
  assert.deepEqual(rows.map((row) => row.code), ['AE01', 'EU04', 'IE01']);
  const ie = rows.find((row) => row.code === 'IE01');
  assert.equal(ie.overdue, null);
  assert.equal(ie.marginPp, null);
  assert.equal(ie.nonPoLines, '1');
  assert.equal(ie.totalLines, '2');
  assert.equal(ie.invoiceRate, '50.0');
  assert.equal(ie.invoiceBasis, 'LOCAL');
  // Never "Complete": this column checks PO counts and Invoiced only.
  assert.equal(ie.status, 'PO + Invoiced');
  assert.doesNotMatch(ie.status, /^Complete$/);
  assert.match(ie.statusDetail, /Paid, Committed and Open commitment have separate coverage/);
  const ae = rows.find((row) => row.code === 'AE01');
  assert.equal(ae.invoiceRate, '100.0');
  const missing = rows.find((row) => row.code === 'EU04');
  assert.equal(missing.invoiceRate, null);
  assert.equal(missing.status, 'Missing');
  assert.equal(THRESHOLDS.overduePct, 8);
  assert.equal(THRESHOLDS.directPct, 14);
  assert.equal(THRESHOLDS.marginPp, 2);
  assert.match(THRESHOLDS.note, /Illustration defaults only/i);
  assert.match(THRESHOLDS.note, /Direct invoices may be legitimate/i);
});

test('Order volume lists its date ranges in date order, not as written text', () => {
  const companies = [{ code: 'IE01', currency: 'EUR' }, { code: 'AE01', currency: 'AED' }];
  const poState = { loading: false, error: null, data: { version: 8, rows: [
    { company_code: 'IE01', po_headers: 1, po_lines: 1, date_from: '2026-04-01', date_to: '2026-04-30' },
    { company_code: 'AE01', po_headers: 1, po_lines: 1, date_from: '2026-02-01', date_to: '2026-02-28' },
  ] } };
  assert.equal(orderVolumeModel({ companies, poState }).coverageText, '1 Feb 2026 to 28 Feb 2026 · 1 Apr 2026 to 30 Apr 2026');
});

test('Order volume ranks PO counts with zero-based BigInt bars, stable ties and excluded states', () => {
  const companies = [
    { code: 'IE01', currency: 'EUR' },
    { code: 'AE01', currency: 'AED' },
    { code: 'EU04', currency: 'EUR' },
    { code: 'GB01', currency: 'GBP' },
  ];
  const poState = {
    loading: false,
    error: null,
    data: { version: 8, rows: [
      { company_code: 'IE01', po_headers: 10, po_lines: 25, date_from: '2026-01-01', date_to: '2026-02-28' },
      { company_code: 'AE01', po_headers: 10, po_lines: 9, date_from: '2026-01-01', date_to: '2026-02-28' },
      { company_code: 'GB01', po_headers: 0, po_lines: 0, date_from: '2026-01-01', date_to: '2026-02-28' },
    ] },
  };
  const model = orderVolumeModel({ companies, poState });
  assert.equal(model.status, 'ready');
  assert.equal(model.coverageText, '1 Jan 2026 to 28 Feb 2026');
  const ranked = rankedOrderVolume(model.rows, 'po');
  assert.equal(ranked.unavailable, false);
  assert.deepEqual(ranked.ranked.map((row) => row.code), ['AE01', 'IE01', 'GB01']);
  assert.equal(ranked.ranked[0].width, '100.00');
  assert.equal(ranked.ranked[1].width, '100.00');
  assert.equal(ranked.ranked[2].width, '0.00');
  assert.deepEqual(ranked.excluded.map((row) => row.code), ['EU04']);
  const lines = rankedOrderVolume(model.rows, 'lines');
  assert.deepEqual(lines.ranked.map((row) => row.code), ['IE01', 'AE01', 'GB01']);
  const overdue = rankedOrderVolume(model.rows, 'overdue');
  assert.equal(overdue.unavailable, true);
  assert.match(overdue.reason, /not published/i);
  const rate = rankedOrderVolume(model.rows, 'rate');
  assert.equal(rate.unavailable, true);
});

test('top supplier uses a role-safe label and never joins supplier identity across companies', () => {
  const vendorState = {
    loading: false,
    error: null,
    data: { version: 8, rows: [
      { company_code: 'IE01', vendor_code: '0001', vendor_name: 'Synthetic Supplier 01', currency: 'EUR', po_count: 7 },
      { company_code: 'IE01', vendor_code: '0002', vendor_name: 'Synthetic Supplier 02', currency: 'EUR', po_count: 3 },
      { company_code: 'AE01', vendor_code: '0001', vendor_name: null, currency: 'AED', po_count: 9 },
    ] },
  };
  const poCompaniesState = {
    loading: false,
    error: null,
    data: { version: 8, rows: [
      { company_code: 'IE01', po_headers: 10, date_from: '2026-01-01', date_to: '2026-02-28' },
      { company_code: 'AE01', po_headers: 4, date_from: '2026-01-01', date_to: '2026-02-28' },
    ] },
  };
  const top = topSupplier({ vendorState, poCompaniesState, selectedCodesList: null });
  // AE01 vendor 0001 leads by count; its 9 POs exceed the 4 published company
  // PO headers, so the incompatible share is withheld and returned count-only.
  assert.equal(top.state, 'count-only');
  assert.equal(top.companyCode, 'AE01');
  assert.equal(top.vendorName, null);
  assert.equal(top.roleSafeLabel, 'Supplier name withheld for your role');
  assert.equal(top.poCount, '9');
  assert.equal(top.rate, null);
  assert.match(top.reason, /exceeds the published company PO headers/i);
  const scoped = topSupplier({ vendorState, poCompaniesState, selectedCodesList: ['IE01'] });
  assert.equal(scoped.state, 'ready');
  assert.equal(scoped.companyCode, 'IE01');
  assert.equal(scoped.vendorName, 'Synthetic Supplier 01');
  assert.equal(scoped.rate, '70.0');
  assert.match(scoped.shareNote, /not spend/i);
  // Different publication versions never combine into a percent.
  const mismatched = topSupplier({
    vendorState: { ...vendorState, data: { ...vendorState.data, version: 8 } },
    poCompaniesState: { ...poCompaniesState, data: { ...poCompaniesState.data, version: 7 } },
    selectedCodesList: ['IE01'],
  });
  assert.equal(mismatched.state, 'count-only');
  assert.equal(mismatched.rate, null);
  assert.match(mismatched.reason, /different publications/);
  const unavailable = topSupplier({
    vendorState: { loading: false, error: { status: 424 }, data: null },
    poCompaniesState,
    selectedCodesList: null,
  });
  assert.equal(unavailable.state, 'unavailable');
});

test('supplier PO count reads rank the full published population before the 200-row bound', () => {
  const url = supplierRankUrl('odata/v4/po-counts/', 'IE01,AE01', 200);
  assert.equal(SUPPLIER_RANK_ORDER, 'po_count desc,company_code,vendor_code,currency');
  assert.match(decodeURIComponent(url), /\$orderby=po_count desc,company_code,vendor_code,currency/);
  assert.match(url, /[?&]\$top=200(&|$)/);
  assert.match(url, /companies=IE01%2CAE01/);
  assert.throws(() => supplierRankUrl('odata/v4/po-counts/', ''), /company scope is required/);
  assert.throws(() => supplierRankUrl('odata/v4/po-counts', 'IE01'), /service path/);
});

test('Home and Compare supplier reads use the server-ranked query, never the alphabetical first 200', () => {
  const home = readFileSync(new URL('../app/dashboard/home.jsx', import.meta.url), 'utf8');
  const compare = readFileSync(new URL('../app/dashboard/compare-data.js', import.meta.url), 'utf8');
  assert.match(home, /supplierRankUrl\(HOME_PO_COUNTS,\s*companiesList,\s*HOME_ENTITY_PAGE\)/);
  assert.match(compare, /supplierRankUrl\(PO_COUNTS,\s*companiesList,\s*ENTITY_PAGE\)/);
  assert.doesNotMatch(home, /\$orderby=company_code,vendor_code,currency/);
  assert.doesNotMatch(compare, /\$orderby=company_code,vendor_code,currency/);
});

test('top supplier tie order matches the supplier PO counts report (numeric-aware ties)', () => {
  const vendorState = {
    loading: false,
    error: null,
    data: { version: 8, rows: [
      { company_code: 'IE01', vendor_code: '10', vendor_name: null, currency: 'EUR', po_count: 5 },
      { company_code: 'IE01', vendor_code: '9', vendor_name: null, currency: 'EUR', po_count: 5 },
    ] },
  };
  const poCompaniesState = {
    loading: false,
    error: null,
    data: { version: 8, rows: [{ company_code: 'IE01', po_headers: 10, date_from: '2026-01-01', date_to: '2026-02-28' }] },
  };
  const top = topSupplier({ vendorState, poCompaniesState, selectedCodesList: null });
  assert.equal(top.state, 'ready');
  // sort-utils compares text numerically, so vendor 9 sorts before vendor 10 exactly as the report does.
  assert.equal(top.vendorCode, '9');
});

test('publication gaps use the service not_published lists without disclosing restricted entities', () => {
  const gaps = publicationGaps({
    invoiced: { loading: false, error: null, data: summary({ not_published: ['EU04'] }) },
    paid: { loading: false, error: null, data: summary({ not_published: ['EU04'] }) },
    committed: { loading: false, error: { status: 424 }, data: null },
    open: { loading: false, error: null, data: summary({ not_published: [] }) },
  });
  assert.deepEqual(gaps.companies, ['EU04']);
  assert.equal(gaps.count, 1);
  assert.deepEqual(gaps.partialSources, ['committed']);
  assert.deepEqual(gaps.unavailableSources, ['committed']);
  assert.equal(gaps.allClear, false);
});

test('publication gaps stay checking while any required source is unsettled and never claim all clear', () => {
  const checking = publicationGaps({
    invoiced: { loading: true, data: null, error: null },
    paid: { loading: false, data: summary({ not_published: ['A001'] }), error: null },
    committed: { loading: false, data: summary({ not_published: [] }), error: null },
    open: { loading: false, data: summary({ not_published: [] }), error: null },
    fiscal: { loading: false, data: { rows: [{ version: 1 }], version: 1 }, error: null },
    poCompanies: { loading: false, data: { rows: [{ version: 2 }], version: 2 }, error: null },
    poVendors: { loading: false, data: { rows: [{ version: 2 }], version: 2 }, error: null },
  });
  assert.equal(checking.checking, true);
  assert.equal(checking.settled, false);
  assert.equal(checking.allClear, false);
  assert.equal(checking.status, 'checking');
  assert.deepEqual(checking.checkingSources, ['invoiced']);
  assert.deepEqual(checking.companies, ['A001']);
});

test('publication gaps count failed and successful panels together without hiding settled gaps', () => {
  const gaps = publicationGaps({
    invoiced: { loading: false, data: summary({ not_published: ['A001', 'A002'] }), error: null },
    paid: { loading: false, data: null, error: { status: 503, message: 'Synthetic outage' } },
    committed: { loading: false, data: summary({ not_published: [] }), error: null },
    open: { loading: false, data: summary({ not_published: [] }), error: null },
    fiscal: { loading: false, data: { rows: [{ version: 1 }], version: 1 }, error: null },
    poCompanies: { loading: false, data: { rows: [{ version: 2 }], version: 2 }, error: null },
    poVendors: { loading: false, data: { rows: [{ version: 2 }], version: 2 }, error: null },
  });
  assert.deepEqual(gaps.companies, ['A001', 'A002']);
  assert.equal(gaps.count, 2);
  assert.deepEqual(gaps.failedSources, ['paid']);
  assert.deepEqual(gaps.unavailableSources, ['paid']);
  assert.equal(gaps.allClear, false);
  assert.equal(gaps.status, 'gaps');
  // A failed source with no other gaps still blocks all clear.
  const failedOnly = publicationGaps({
    invoiced: { loading: false, data: summary({ not_published: [] }), error: null },
    paid: { loading: false, data: null, error: { status: 500 } },
    committed: { loading: false, data: summary({ not_published: [] }), error: null },
    open: { loading: false, data: summary({ not_published: [] }), error: null },
  });
  assert.equal(failedOnly.allClear, false);
  assert.equal(failedOnly.status, 'unavailable');
  assert.deepEqual(failedOnly.failedSources, ['paid']);
});

test('publication gaps are all clear only when every required check settles and succeeds', () => {
  const clear = publicationGaps({
    invoiced: { loading: false, data: summary({ readiness: 'ready', not_published: [] }), error: null },
    paid: { loading: false, data: summary({ readiness: 'no-data', not_published: [] }), error: null },
    committed: { loading: false, data: summary({ readiness: 'ready', not_published: [] }), error: null },
    open: { loading: false, data: summary({ readiness: 'ready', not_published: [] }), error: null },
    fiscal: { loading: false, data: { rows: [], version: 4, more: false }, error: null },
    poCompanies: { loading: false, data: { rows: [{ version: 2 }], version: 2 }, error: null },
    poVendors: { loading: false, data: { rows: [{ version: 2 }], version: 2 }, error: null },
  });
  assert.equal(clear.allClear, true);
  assert.equal(clear.status, 'clear');
  assert.equal(clear.unavailableCount, 0);
  assert.equal(clear.checks.every((check) => ['published', 'empty'].includes(check.status)), true);
  // Empty 200 without a version is unknown, not a settled success.
  const unknown = publicationGaps({
    invoiced: { loading: false, data: summary({ not_published: [] }), error: null },
    paid: { loading: false, data: summary({ not_published: [] }), error: null },
    committed: { loading: false, data: null, error: null },
    open: { loading: false, data: summary({ not_published: [] }), error: null },
  });
  assert.equal(unknown.allClear, false);
  assert.deepEqual(unknown.unknownSources, ['committed']);
  // Version conflict is stale, not published and not zero.
  const stale = publicationGaps({
    invoiced: { loading: false, data: null, error: { status: 409, code: 'VersionChanged' } },
    paid: { loading: false, data: summary({ not_published: [] }), error: null },
    committed: { loading: false, data: summary({ not_published: [] }), error: null },
    open: { loading: false, data: summary({ not_published: [] }), error: null },
  });
  assert.equal(stale.allClear, false);
  assert.deepEqual(stale.staleSources, ['invoiced']);
});

test('scope summary matches the actual All, specific or truly none selection without contradiction', () => {
  const rows = [
    { code: 'A001', name: 'Synthetic One', currency: 'EUR' },
    { code: 'A002', name: 'Synthetic Two', currency: 'EUR' },
  ];
  // All while the authorised list is still loading: never "No company selected".
  const allLoading = scopeSummary({ companies: [], view: { companies: 'all' }, companyList: { loading: true, rows: [], error: null } });
  assert.equal(allLoading.state, 'checking');
  assert.notEqual(allLoading.desc, 'No company selected');
  assert.match(allLoading.desc, /All companies/);
  assert.match(allLoading.desc, /checking authorised companies/i);
  assert.match(allLoading.selectionText, /^All companies/);
  // All with authorised rows.
  const allLoaded = scopeSummary({
    companies: buildCompanies({ rows, view: { companies: 'all' } }),
    groups: currencyGroups(buildCompanies({ rows, view: { companies: 'all' } })),
    view: { companies: 'all' },
  });
  assert.match(allLoaded.desc, /All companies \(2\)/);
  assert.match(allLoaded.desc, /EUR · same currency/);
  // Explicit multi selection with currencies not known yet: still states the selection, never none.
  const explicitLoading = scopeSummary({
    companies: buildCompanies({ rows: [], view: { companies: 'A001,A002' } }),
    view: { companies: 'A001,A002' },
    companyList: { loading: true, rows: [], error: null },
  });
  assert.equal(explicitLoading.desc, '2 companies selected · checking currency…');
  assert.equal(explicitLoading.selectionText, '2 companies');
  // One currency already known from published invoices, the list still loading: never "2 currencies".
  const partlyKnown = buildCompanies({
    rows: [], view: { companies: 'A001,A002' },
    summaries: [{ totals: [{ company_code: 'A001', basis: 'LOCAL', currency: 'EUR', total: '100.00' }] }],
  });
  assert.equal(scopeSummary({
    companies: partlyKnown, view: { companies: 'A001,A002' }, companyList: { loading: true, rows: [], error: null },
  }).desc, '2 companies selected · checking currency…');
  // The list has settled and one company still has no currency.
  assert.equal(scopeSummary({
    companies: partlyKnown, view: { companies: 'A001,A002' }, companyList: { loading: false, rows: [], error: null },
  }).desc, '2 companies selected · currency unavailable');
  // Truly none.
  const none = scopeSummary({ companies: [], view: null });
  assert.equal(none.desc, 'No company selected');
  assert.equal(none.selectionText, 'Choose companies');
  // All with no authorised companies is an empty selection, not "No company selected".
  const allEmpty = scopeSummary({ companies: [], view: { companies: 'all' }, companyList: { loading: false, rows: [], error: null } });
  assert.equal(allEmpty.state, 'empty');
  assert.match(allEmpty.desc, /no authorised companies/i);
});

test('exact bar widths and max magnitudes use exact decimals only', () => {
  assert.equal(maxExactMagnitude(['100.00', '200.00', '50.5']), '200.00');
  assert.equal(exactBarWidth('100.00', '200.00'), '50.00');
  assert.equal(exactBarWidth('0.00', '200.00'), '0.00');
  assert.equal(exactBarWidth('200.00', '0.00'), '0.00');
  assert.equal(exactBarWidth('9007199254740993', '9007199254740994'), '100.00');
});

test('compare sorts exact values descending with stable code tie-break', () => {
  assert.ok(compareDescThenCode(2n, 1n, 'A', 'B') < 0);
  assert.ok(compareDescThenCode(1n, 1n, 'A', 'B') < 0);
  assert.ok(compareDescThenCode(null, 1n, 'A', 'B') > 0);
  assert.ok(compareDescThenCode('100.00', '99.99', 'A', 'B') < 0);
});

test('supplier narrowing suggestion never widens the applied posting-date range', () => {
  const rows = [
    { fiscal_year: '2026', fiscal_period: 1 },
    { fiscal_year: '2026', fiscal_period: 2 },
  ];
  const suggestion = supplierNarrowSuggestion(rows, { from: '2026-01-15', to: '2026-02-15' });
  assert.equal(suggestion.month, '2026-02');
  assert.equal(suggestion.from, '2026-02-01');
  assert.equal(suggestion.to, '2026-02-15');
  // A single-month range already covered by one returned period has nothing narrower to suggest.
  assert.equal(supplierNarrowSuggestion([{ fiscal_year: '2026', fiscal_period: 1 }], { from: '2026-01-01', to: '2026-01-31' }), null);
});
