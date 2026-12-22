// Company First Compare regression tests. Synthetic values only.
//
// These assertions pin the defects reproduced on the old Compare code:
// - topSupplier combined supplier and company reads from different versions
//   and reported an impossible 225% share;
// - invoiceCounts / noPoIndicator chose one global basis and dropped a
//   selected company's DOCUMENT rows while performanceRows said Complete;
// - Compare money used raw/compact strings instead of the shared exact
//   formatter (no grouping, accounting negatives, K/M/B or exact accessible
//   value);
// - a missing publication version was shown as published;
// - activityModel chose one global basis and dropped DOCUMENT months.
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  activityModel,
  compareCoverageChips,
  figureOfRows,
  formatCountDisplay,
  formatMoneyResult,
  formatRateDisplay,
  invoiceCounts,
  measureCoverage,
  noPoIndicator,
  orderVolumeModel,
  performanceRows,
  poCountsCoverage,
  sortCompanyTableRows,
  tableSortMixesBases,
  topSupplier,
} from '../app/dashboard/compare-model.js';

const summary = (overrides = {}) => ({
  readiness: 'ready', version: 5, covered_from: '2026-01-01', covered_to: '2026-02-28',
  not_published: [], totals: [], ...overrides,
});

test('topSupplier never combines mismatched versions into a percent share', () => {
  const vendorState = {
    loading: false,
    error: null,
    data: { version: 8, rows: [
      { company_code: 'IE01', vendor_code: '0001', vendor_name: 'Synthetic Supplier 01', currency: 'EUR', po_count: 7 },
      { company_code: 'AE01', vendor_code: '0001', vendor_name: null, currency: 'AED', po_count: 9 },
    ] },
  };
  const poCompaniesState = {
    loading: false,
    error: null,
    data: { version: 7, rows: [
      { company_code: 'IE01', po_headers: 10, date_from: '2026-01-01', date_to: '2026-02-28' },
      { company_code: 'AE01', po_headers: 4, date_from: '2026-01-01', date_to: '2026-02-28' },
    ] },
  };
  for (const selectedCodesList of [null, ['IE01'], ['AE01']]) {
    const top = topSupplier({ vendorState, poCompaniesState, selectedCodesList });
    assert.equal(top.state, 'count-only');
    assert.equal(top.rate, null, 'no percent card when versions differ');
    assert.match(top.reason, /different publications/);
    assert.ok(top.poCount, 'count-only state still carries the role-safe count');
  }
  // Same version, but a supplier count above the published company PO headers
  // is incompatible and never shown as 225%.
  const sameVersion = { ...poCompaniesState, data: { ...poCompaniesState.data, version: 8 } };
  const over = topSupplier({ vendorState, poCompaniesState: sameVersion, selectedCodesList: null });
  assert.equal(over.state, 'count-only');
  assert.equal(over.rate, null);
  assert.match(over.reason, /exceeds the published company PO headers/);
  const ok = topSupplier({ vendorState, poCompaniesState: sameVersion, selectedCodesList: ['IE01'] });
  assert.equal(ok.state, 'ready');
  assert.equal(ok.rate, '70.0');
  assert.match(ok.shareNote, /not spend/i);
  // A missing version on either read is never treated as published.
  const missing = topSupplier({
    vendorState: { ...vendorState, data: { rows: vendorState.data.rows } },
    poCompaniesState: sameVersion,
    selectedCodesList: ['IE01'],
  });
  assert.equal(missing.state, 'count-only');
  assert.equal(missing.rate, null);
});

test('mixed-basis selection keeps AE01 DOCUMENT rows, reports per-company basis and never claims Complete', () => {
  const companies = [
    { code: 'IE01', name: 'Synthetic Euro One', currency: 'EUR' },
    { code: 'AE01', name: 'Synthetic Dirham One', currency: 'AED' },
  ];
  const invoicedState = {
    loading: false,
    error: null,
    data: summary({
      version: 9,
      totals: [
        { company_code: 'IE01', basis: 'LOCAL', currency: 'EUR', origin: 'PO', total: '100.00', lines: 2 },
        { company_code: 'AE01', basis: 'DOCUMENT', currency: 'AED', origin: 'NON_PO', total: '200.00', lines: 4 },
      ],
    }),
  };
  const poCompaniesState = {
    loading: false,
    error: null,
    data: { version: 9, rows: [
      { company_code: 'IE01', po_headers: 3, po_lines: 5, date_from: '2026-01-01', date_to: '2026-02-28' },
      { company_code: 'AE01', po_headers: 2, po_lines: 3, date_from: '2026-01-01', date_to: '2026-02-28' },
    ] },
  };
  const counts = invoiceCounts(invoicedState.data);
  assert.equal(counts.mixed, true);
  assert.equal(counts.basis, null);
  assert.equal(counts.byCompany.get('AE01').basis, 'DOCUMENT');
  assert.equal(counts.byCompany.get('AE01').total, 4n);
  assert.equal(counts.byCompany.get('AE01').nonPo, 4n);

  const indicator = noPoIndicator(invoicedState, ['IE01', 'AE01']);
  assert.equal(indicator.state, 'mixed');
  assert.equal(indicator.rate, null);
  assert.equal(indicator.partial, true);
  assert.deepEqual(indicator.byBasis.map((item) => [item.basis, item.numerator, item.denominator]), [
    ['DOCUMENT', '4', '4'],
    ['LOCAL', '0', '2'],
  ]);
  assert.match(indicator.reason, /different bases/);

  const { rows, mixedBasis } = performanceRows({ companies, invoicedState, poCompaniesState });
  assert.equal(mixedBasis, true);
  const ae = rows.find((row) => row.code === 'AE01');
  assert.equal(ae.totalLines, '4');
  assert.equal(ae.nonPoLines, '4');
  assert.equal(ae.invoiceRate, '100.0');
  assert.equal(ae.invoiceBasis, 'DOCUMENT');
  assert.equal(ae.status, 'PO + Invoiced');
  assert.notEqual(ae.status, 'Complete');
  const ie = rows.find((row) => row.code === 'IE01');
  assert.equal(ie.invoiceBasis, 'LOCAL');
  assert.equal(ie.invoiceRate, '0.0');
  // Single-company DOCUMENT-only selection is ready on its own basis.
  const aeOnly = noPoIndicator(invoicedState, ['AE01']);
  assert.equal(aeOnly.state, 'ready');
  assert.equal(aeOnly.basis, 'DOCUMENT');
  assert.equal(aeOnly.rate, '100.0');
});

test('Compare uses the shared exact formatter with accounting negatives, K/M/B and exact accessible values', () => {
  const exact = formatMoneyResult('4307094.84', { display: 'exact', currency: 'EUR' });
  assert.equal(exact.text, 'EUR 4,307,094.84');
  assert.equal(exact.accessibleText, 'EUR 4,307,094.84');
  assert.equal(formatMoneyResult('-155245.800000', { display: 'exact', currency: 'EUR' }).text, 'EUR (155,245.80)');
  assert.equal(formatMoneyResult('999.999', { display: 'exact', currency: 'EUR' }).text, 'EUR 1,000.00');
  assert.equal(formatMoneyResult('9007199254740993.01', { display: 'exact', currency: 'EUR' }).text,
    'EUR 9,007,199,254,740,993.01');
  assert.equal(formatMoneyResult('0', { display: 'exact', currency: 'EUR' }).text, 'EUR 0.00');
  // Tiny residual is suppressed from negative zero in text but inspectable.
  const tiny = formatMoneyResult('-0.004', { display: 'compact', currency: 'BHD' });
  assert.equal(tiny.text, 'BHD 0.00');
  assert.equal(tiny.residualNonZero, true);
  assert.equal(tiny.accessibleText, 'BHD 0.00 (exact -BHD 0.004)');
  // Compact uses uppercase K/M/B per the approved formatter.
  assert.equal(formatMoneyResult('4307094.84', { display: 'compact', currency: 'EUR' }).text, 'EUR 4.31M');
  assert.equal(formatMoneyResult('9007199254740993.01', { display: 'compact', currency: 'EUR' }).text, 'EUR 9007199.25B');
  // Preferences apply (point grouping here); counts stay integers, rates one decimal.
  assert.equal(formatMoneyResult('4307094.84', {
    display: 'exact', currency: 'EUR', preferences: { grouping: 'point' },
  }).text, 'EUR 4.307.094,84');
  assert.equal(formatCountDisplay('100100'), '100,100');
  assert.equal(formatRateDisplay('50.0'), '50.0%');

  const figures = figureOfRows([
    { company_code: 'IE01', basis: 'LOCAL', currency: 'EUR', origin: 'PO', total: '1200.00', lines: 2 },
    { company_code: 'IE01', basis: 'LOCAL', currency: 'EUR', origin: 'NON_PO', total: '-25.50', lines: 1 },
  ], true, { display: 'exact' });
  assert.equal(figures[0].text, 'EUR 1,200.00 (PO)');
  assert.equal(figures[1].text, 'EUR (25.50) (No PO)');
  assert.equal(figures[0].exactAmount, '1200.00');
  assert.equal(figures[0].accessibleText, 'EUR 1,200.00');
});

test('missing publication versions require refresh and are never shown as published', () => {
  const data = summary({ totals: [{ company_code: 'IE01', basis: 'LOCAL', currency: 'EUR', origin: 'PO', total: '10.00', lines: 1 }] });
  delete data.version;
  const coverage = measureCoverage({ loading: false, error: null, data }, ['IE01']);
  assert.equal(coverage.refreshRequired, true);
  assert.equal(coverage.status, 'unknown');
  assert.match(coverage.label, /Version unavailable · refresh required/);

  const poCoverage = poCountsCoverage({ loading: false, error: null, data: { rows: [] } }, ['IE01']);
  assert.equal(poCoverage.refreshRequired, true);
  assert.match(poCoverage.label, /refresh required/);

  const order = orderVolumeModel({ companies: [{ code: 'IE01', currency: 'EUR' }], poState: { loading: false, error: null, data: { rows: [] } } });
  assert.equal(order.status, 'stale');
  assert.equal(order.refreshRequired, true);

  const performance = performanceRows({
    companies: [{ code: 'IE01', name: 'Synthetic One', currency: 'EUR' }],
    invoicedState: { loading: false, error: null, data },
    poCompaniesState: { loading: false, error: null, data: { version: 4, rows: [{ company_code: 'IE01', po_headers: 2, po_lines: 3 }] } },
  });
  assert.equal(performance.rows[0].status, 'Refresh required');
});

test('per-measure coverage chips report each measure on its own and never an overall Complete', () => {
  const companies = [
    { code: 'IE01', currency: 'EUR' },
    { code: 'AE01', currency: 'AED' },
  ];
  const chips = compareCoverageChips({
    companies,
    states: {
      invoiced: { loading: false, error: null, data: summary({
        readiness: 'partial', not_published: ['AE01'],
        totals: [{ company_code: 'IE01', basis: 'LOCAL', currency: 'EUR', origin: 'PO', total: '10.00', lines: 1 }],
      }) },
      paid: { loading: false, error: null, data: summary({ readiness: 'no-data' }) },
      committed: { loading: false, error: { status: 424, code: 'SourceNotPublished' }, data: null },
      open: { loading: false, error: null, data: summary({ version: 4, readiness: 'ready', totals: [
        { company_code: 'IE01', basis: 'LOCAL', currency: 'EUR', total: '5.00', lines: 1 },
        { company_code: 'AE01', basis: 'LOCAL', currency: 'AED', total: '6.00', lines: 1 },
      ] }) },
    },
    poState: { loading: false, error: null, data: { version: 3, rows: [
      { company_code: 'IE01', date_from: '2026-01-01', date_to: '2026-02-28', po_headers: 0, po_lines: 0 },
    ] } },
  });
  const byKey = Object.fromEntries(chips.chips.map((chip) => [chip.key, chip]));
  assert.deepEqual(chips.chips.map((chip) => chip.key), ['invoiced', 'paid', 'committed', 'open', 'po']);
  assert.equal(byKey.invoiced.status, 'partial');
  assert.equal(byKey.invoiced.statusLabel, 'Partial · 1 of 2 reporting');
  assert.equal(byKey.paid.status, 'empty');
  assert.match(byKey.paid.statusLabel, /No reported activity/);
  assert.equal(byKey.committed.status, 'unpublished');
  assert.equal(byKey.open.status, 'ready');
  assert.equal(byKey.open.statusLabel, 'Published · 2 of 2 reporting');
  assert.equal(byKey.po.status, 'partial');
  assert.equal(byKey.po.statusLabel, 'Partial · 1 of 2 with published PO counts');
  assert.match(byKey.po.detail, /Published zero PO counts: IE01/);
  assert.equal(chips.chips.some((chip) => /^Complete$/i.test(chip.statusLabel)), false);
  assert.equal(chips.refreshRequired, false);
});

test('table amount sorts group by basis and never interleave mixed Local/Document rows, while same-basis sort still works', () => {
  const mixed = [
    { code: 'EU02', invoicedBasis: 'LOCAL', invoicedPoValue: '100.00' },
    { code: 'EU03', invoicedBasis: 'DOCUMENT', invoicedPoValue: '200.00' },
    { code: 'EU04', invoicedBasis: 'LOCAL', invoicedPoValue: '300.00' },
    { code: 'EU05', invoicedBasis: 'DOCUMENT', invoicedPoValue: '50.00' },
    { code: 'EU06', invoicedBasis: null, invoicedPoValue: null },
  ];
  assert.equal(tableSortMixesBases(mixed, 'invPo'), true);
  assert.equal(tableSortMixesBases(mixed, 'name'), false);
  // Descending sorts inside Local (EU04 300, EU02 100), then Document
  // (EU03 200, EU05 50), then the row with no basis; bases stay contiguous.
  const desc = sortCompanyTableRows(mixed, { key: 'invPo', dir: 'desc' });
  assert.deepEqual(desc.map((row) => row.code), ['EU04', 'EU02', 'EU03', 'EU05', 'EU06']);
  assert.deepEqual(desc.map((row) => row.invoicedBasis), ['LOCAL', 'LOCAL', 'DOCUMENT', 'DOCUMENT', null]);
  // Ascending reverses within each group only; it never interleaves bases.
  const asc = sortCompanyTableRows(mixed, { key: 'invPo', dir: 'asc' });
  assert.deepEqual(asc.map((row) => row.code), ['EU02', 'EU04', 'EU05', 'EU03', 'EU06']);
  assert.deepEqual(asc.map((row) => row.invoicedBasis), ['LOCAL', 'LOCAL', 'DOCUMENT', 'DOCUMENT', null]);
  // Counts and names are not monetary basis columns, so their sort is unaffected.
  assert.deepEqual(sortCompanyTableRows(mixed, { key: 'name', dir: 'asc' }).map((row) => row.code),
    ['EU02', 'EU03', 'EU04', 'EU05', 'EU06']);

  const sameBasis = [
    { code: 'EU02', invoicedBasis: 'LOCAL', invoicedPoValue: '100.00' },
    { code: 'EU03', invoicedBasis: 'LOCAL', invoicedPoValue: '300.00' },
    { code: 'EU04', invoicedBasis: 'LOCAL', invoicedPoValue: null },
    { code: 'EU05', invoicedBasis: 'LOCAL', invoicedPoValue: '200.00' },
  ];
  assert.equal(tableSortMixesBases(sameBasis, 'invPo'), false);
  assert.deepEqual(sortCompanyTableRows(sameBasis, { key: 'invPo', dir: 'desc' }).map((row) => row.code),
    ['EU03', 'EU05', 'EU02', 'EU04']);
  assert.deepEqual(sortCompanyTableRows(sameBasis, { key: 'invPo', dir: 'asc' }).map((row) => row.code),
    ['EU02', 'EU05', 'EU03', 'EU04']);
});

test('activityModel chooses the basis per company so DOCUMENT months are not dropped', () => {
  const fiscalState = {
    loading: false,
    error: null,
    data: {
      version: 7,
      rows: [
        { company_code: 'IE01', fiscal_year: '2026', fiscal_period: 1, basis: 'LOCAL', currency: 'EUR', origin: 'PO', lines: 2 },
        { company_code: 'AE01', fiscal_year: '2026', fiscal_period: 2, basis: 'DOCUMENT', currency: 'AED', origin: 'NON_PO', lines: 4 },
      ],
    },
  };
  const model = activityModel({
    fiscalState,
    view: { companies: 'IE01,AE01' },
    selectedCodesList: ['IE01', 'AE01'],
    selectedCurrency: null,
  });
  assert.equal(model.status, 'ready');
  assert.equal(model.mixedBasis, true);
  assert.equal(model.basis, 'MIXED');
  assert.deepEqual(model.rows.map((row) => [row.month, row.value]), [['2026-01', '2'], ['2026-02', '4']]);
});
