// Unit tests for the pure Home Company First integration model (lane F).
// Synthetic exact decimal strings only; no SAP or business data.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  addExactDecimals, appliedSummary, buildAmountTrendModel, buildCompanyRows,
  buildCountTrendModel, buildInvoiceMixModel, buildMeasureCell, buildMonthCompanyCounts,
  chartFocus, companyCoverage, createFormatters, defaultHomeUiState, invoicedDrillHash,
  monthSlots, reconcileHomeUiState, resolveNumberPreferences,
  shortMonthLabel, sourceFailureState, sumCountValues, summaryRowsForCompany,
} from '../app/dashboard/home-company-first.js';

const readyState = (data) => ({ loading: false, error: null, data });
const summaryData = (totals, extra = {}) => ({
  readiness: 'ready', version: 11, covered_from: '2026-01-01', covered_to: '2026-03-31',
  not_published: [], totals, ...extra,
});
const company = (code, extra = {}) => ({
  code, name: `Synthetic ${code}`, currency: 'EUR', nameWithheld: false, ...extra,
});
const measure = (overrides = {}) => ({
  company_code: 'S001', basis: 'LOCAL', currency: 'EUR', origin: 'PO', total: '100.0000', lines: 2, ...overrides,
});
const fiscal = (rows, extra = {}) => readyState({ rows, version: 7, more: false, ...extra });
const fiscalRow = (overrides = {}) => ({
  version: 7, company_code: 'S001', fiscal_year: '2026', fiscal_period: 1,
  basis: 'LOCAL', currency: 'EUR', origin: 'PO', total: '100.0000', lines: 2, ...overrides,
});

test('addExactDecimals sums signed exact decimals with BigInt and rejects missing values', () => {
  assert.equal(addExactDecimals(['100.00', '50.5']), '150.50');
  assert.equal(addExactDecimals(['-125.2500', '125.2500']), '0.0000');
  assert.equal(addExactDecimals(['-1.005', '-1.005']), '-2.010');
  assert.equal(addExactDecimals(['9007199254740993.125000', '0.000001']), '9007199254740993.125001');
  assert.equal(addExactDecimals(['0.00', '-0.00']), '0.00');
  assert.equal(addExactDecimals([]), null);
  assert.equal(addExactDecimals(['1.00', null]), null);
  assert.equal(addExactDecimals(['1.00', 'not-a-number']), null);
  assert.equal(addExactDecimals([12]), null);
});

test('sumCountValues sums counts exactly and rejects missing counts', () => {
  assert.equal(sumCountValues([2, '3', '0']), '5');
  assert.equal(sumCountValues(['9007199254740993', '1']), '9007199254740994');
  assert.equal(sumCountValues([2, null]), null);
  assert.equal(sumCountValues([2, '1.5']), null);
});

test('shortMonthLabel and monthSlots keep returned months and internal gaps only', () => {
  assert.equal(shortMonthLabel('2026-01'), 'Jan 2026');
  assert.equal(shortMonthLabel('2025-12'), 'Dec 2025');
  assert.equal(shortMonthLabel('bad'), 'bad');
  assert.deepEqual(monthSlots('2025-11', '2026-02'), ['2025-11', '2025-12', '2026-01', '2026-02']);
  assert.deepEqual(monthSlots('2026-02', '2026-01'), []);
});

test('shared formatter wiring uses exact number-format defaults and preferences', () => {
  const defaults = createFormatters(undefined);
  const amount = defaults.formatAmount('4307094.84', { iso: 'AED' });
  assert.equal(amount.text, 'AED 4,307,094.84');
  assert.equal(amount.fullText, 'AED 4,307,094.84');
  assert.equal(defaults.formatAmount('-155245.800000', { iso: 'EUR' }).text, 'EUR (155,245.80)');
  assert.equal(defaults.formatAmount('100100100').text, '100,100,100.00');
  assert.equal(defaults.formatAmount('0').text, '0.00');
  assert.equal(defaults.formatCount('100100').text, '100,100');
  assert.equal(defaults.formatValue('1000', { kind: 'count' }).text, '1,000');
  assert.equal(defaults.formatValue('125.2500', { kind: 'money', iso: 'JPY' }).text, 'JPY 125.25');
  const exact = defaults.formatExact('125.2500', { kind: 'money', iso: 'JPY' });
  assert.equal(exact.text, 'JPY 125.2500');
  const point = createFormatters({ grouping: 'point', decimalPlaces: 2 });
  assert.equal(point.formatAmount('4307094.84').text, '4.307.094,84');
  const zeroDp = createFormatters({ grouping: 'space', decimalPlaces: 0, negativeStyle: 'minus' });
  assert.equal(zeroDp.formatValue('-1234', { kind: 'money', iso: 'EUR' }).text, '-EUR 1\u00A0234');
  const resolved = resolveNumberPreferences({ preferences: { grouping: 'indian' } });
  assert.equal(resolved.grouping, 'indian');
  assert.equal(resolved.decimalPlaces, 2);
});

test('summaryRowsForCompany prefers LOCAL matching ISO, falls back to DOCUMENT and refuses ambiguous currency', () => {
  const data = summaryData([
    measure({ basis: 'DOCUMENT', currency: 'USD', origin: 'PO', total: '50.00' }),
    measure({ basis: 'LOCAL', currency: 'EUR', origin: 'PO', total: '100.00' }),
    measure({ basis: 'LOCAL', currency: 'EUR', origin: 'NON_PO', total: '25.00' }),
  ]);
  const local = summaryRowsForCompany(data, company('S001'));
  assert.equal(local.basis, 'LOCAL');
  assert.equal(local.currency, 'EUR');
  assert.equal(local.rows.length, 2);
  const docFallback = summaryRowsForCompany(summaryData([
    measure({ basis: 'DOCUMENT', currency: 'USD', origin: 'PO', total: '50.00' }),
  ]), company('S001'));
  assert.equal(docFallback.basis, 'DOCUMENT');
  assert.equal(docFallback.currency, 'USD');
  const ambiguous = summaryRowsForCompany(summaryData([
    measure({ basis: 'LOCAL', currency: 'EUR', total: '1.00' }),
    measure({ basis: 'LOCAL', currency: 'AED', total: '2.00' }),
  ]), company('S001', { currency: null }));
  assert.equal(ambiguous.ambiguous, true);
  assert.equal(ambiguous.rows.length, 0);
});

test('buildMeasureCell distinguishes loading, zero, empty, unpublished, partial and error without inventing values', () => {
  const s001 = company('S001');
  assert.equal(buildMeasureCell({ state: { loading: true }, company: s001, measureKey: 'invoiced' }).state, 'loading');
  const zero = buildMeasureCell({
    state: readyState(summaryData([measure({ total: '0.0000', lines: 0 })])), company: s001, measureKey: 'invoiced',
  });
  assert.equal(zero.state, 'ready');
  assert.equal(zero.value, '0.0000');
  const summed = buildMeasureCell({
    state: readyState(summaryData([
      measure({ origin: 'PO', total: '100.0000' }),
      measure({ origin: 'NON_PO', total: '25.5000' }),
    ])),
    company: s001,
    measureKey: 'invoiced',
  });
  assert.equal(summed.value, '125.5000');
  assert.equal(summed.iso, 'EUR');
  assert.equal(summed.state, 'ready');
  assert.equal(summed.rows.length, 2);

  const empty = buildMeasureCell({
    state: readyState(summaryData([], { readiness: 'no-data' })), company: s001, measureKey: 'paid',
  });
  assert.equal(empty.state, 'empty');
  assert.equal(empty.value, undefined);
  const notPublishedCompany = buildMeasureCell({
    state: readyState(summaryData([], { readiness: 'partial', not_published: ['S002'] })),
    company: company('S002'), measureKey: 'invoiced',
  });
  assert.equal(notPublishedCompany.state, 'unpublished');
  const unpublishedSource = buildMeasureCell({
    state: { loading: false, data: null, error: Object.assign(new Error('x'), { status: 424, code: 'SourceNotPublished' }) },
    company: s001, measureKey: 'invoiced',
  });
  assert.equal(unpublishedSource.state, 'unpublished');
  const version = buildMeasureCell({
    state: { loading: false, data: null, error: Object.assign(new Error('x'), { status: 409, code: 'VersionChanged' }) },
    company: s001, measureKey: 'paid',
  });
  assert.equal(version.state, 'error');
  assert.match(version.reason, /version changed/i);
  const wrongPeriod = buildMeasureCell({
    state: readyState(summaryData([], { readiness: 'wrong-period', covered_from: '2026-01-01', covered_to: '2026-01-31' })),
    company: s001, measureKey: 'committed',
  });
  assert.equal(wrongPeriod.state, 'error');
  assert.match(wrongPeriod.reason, /outside the published period/i);
  const partial = buildMeasureCell({
    state: readyState(summaryData([measure()], { readiness: 'partial' })),
    company: s001, measureKey: 'invoiced',
  });
  assert.equal(partial.state, 'partial');
  assert.equal(partial.value, '100.0000');
  assert.match(partial.reason, /coverage/i);
  const invalid = buildMeasureCell({
    state: readyState(summaryData([measure({ total: 'abc' })])), company: s001, measureKey: 'invoiced',
  });
  assert.equal(invalid.state, 'error');
});

test('companyCoverage uses per-measure truth and never says Complete', () => {
  const ready = { state: 'ready', value: '1.00' };
  const all = companyCoverage({ invoiced: ready, paid: ready, committed: ready, openCommitment: ready });
  assert.equal(all.label, '4 of 4 measures published');
  assert.equal(all.label.includes('Complete'), false);
  assert.equal(all.tone, 'good');
  const missing = companyCoverage({ invoiced: ready, paid: { state: 'unpublished' }, committed: ready, openCommitment: ready });
  assert.equal(missing.label, '3 of 4 measures · Missing Paid');
  assert.equal(missing.label.includes('Complete'), false);
  const partial = companyCoverage({ invoiced: { state: 'partial', value: '1' }, paid: ready, committed: ready, openCommitment: ready });
  assert.match(partial.label, /Partial coverage/);
  const loading = companyCoverage({ invoiced: { state: 'loading' }, paid: ready, committed: ready, openCommitment: ready });
  assert.equal(loading.label, 'Checking measures');
  const none = companyCoverage({
    invoiced: { state: 'unpublished' }, paid: { state: 'unpublished' },
    committed: { state: 'unpublished' }, openCommitment: { state: 'unpublished' },
  });
  assert.equal(none.label, 'Not published');
  const noActivity = companyCoverage({
    invoiced: { state: 'empty' }, paid: { state: 'empty' }, committed: { state: 'empty' }, openCommitment: { state: 'empty' },
  });
  assert.equal(noActivity.label, '4 of 4 measures published');
});

test('buildCompanyRows represents every company and keeps explicit missing/unpublished states', () => {
  const states = {
    invoiced: readyState(summaryData([
      measure({ company_code: 'S001', origin: 'PO', total: '100.0000' }),
      measure({ company_code: 'S001', origin: 'NON_PO', total: '25.0000' }),
    ], { not_published: ['S002'] })),
    paid: readyState(summaryData([measure({ company_code: 'S001', total: '40.000' })], { not_published: ['S002'] })),
    committed: { loading: false, data: null, error: Object.assign(new Error('no'), { status: 424, code: 'SourceNotPublished' }) },
    open: readyState({
      readiness: 'ready', version: 12, covered_from: null, covered_to: null, not_published: ['S002'], totals: [],
    }),
  };
  const rows = buildCompanyRows({
    companies: [company('S002', { name: 'Long Synthetic Company Name', currency: 'AED' }), company('S001')],
    states,
    view: { companies: 'S001,S002', from: '2026-01-01', to: '2026-03-31' },
    fiscalState: fiscal([fiscalRow()]),
  });
  assert.equal(rows.length, 2);
  const byCode = Object.fromEntries(rows.map((row) => [row.code, row]));
  assert.equal(byCode.S001.iso, 'EUR');
  assert.equal(byCode.S001.cells.invoiced.value, '125.0000');
  assert.equal(byCode.S001.cells.paid.value, '40.000');
  assert.equal(byCode.S001.cells.committed.state, 'unpublished');
  assert.equal(byCode.S001.cells.openCommitment.state, 'empty');
  assert.equal(byCode.S001.coverage, '3 of 4 measures · Missing Committed');
  assert.deepEqual(byCode.S001.detail.breakdown.map((item) => item.label), ['Invoiced · PO linked', 'Invoiced · No PO']);
  assert.equal(byCode.S001.detail.breakdown[0].value, '100.0000');
  assert.equal(byCode.S001.detail.trendModel.state, 'ready');
  assert.equal(byCode.S001.drill.company, 'S001');
  assert.equal(byCode.S002.cells.invoiced.state, 'unpublished');
  assert.equal(byCode.S002.cells.paid.state, 'unpublished');
  assert.equal(byCode.S002.coverage, 'Not published');
  assert.equal(byCode.S002.detail.breakdown.length, 0);
  assert.equal(byCode.S002.detail.message.includes('No published measures'), true);
  // Invoiced must be usable to show a company trend; a denied/failed summary omits it.
  const gated = buildCompanyRows({
    companies: [company('S001')],
    states: { ...states, invoiced: { loading: false, data: null, error: Object.assign(new Error('x'), { status: 403 }) } },
    view: { companies: 'S001' },
    fiscalState: fiscal([fiscalRow()]),
  });
  assert.equal(gated[0].detail.trendModel, null);
  assert.match(gated[0].detail.trendNote, /not available|loading|could not/i);
});

test('buildAmountTrendModel sums same-currency origins per month with gaps and no invented months', () => {
  const rows = [
    fiscalRow({ fiscal_period: 1, origin: 'PO', total: '100.0000' }),
    fiscalRow({ fiscal_period: 1, origin: 'NON_PO', total: '25.5000' }),
    fiscalRow({ fiscal_period: 3, origin: 'PO', total: '40.0000' }),
    fiscalRow({ fiscal_period: 13, origin: 'PO', total: '999.0000' }),
  ];
  const model = buildAmountTrendModel({
    fiscalState: fiscal(rows), company: company('S001'), view: { from: '2026-01-01', to: '2026-03-31' },
  });
  assert.equal(model.state, 'ready');
  assert.equal(model.basis, 'LOCAL');
  assert.equal(model.currency, 'EUR');
  assert.deepEqual(model.rows.map((row) => row.key), ['2026-01', '2026-02', '2026-03']);
  assert.equal(model.rows[0].value, '125.5000');
  assert.equal(model.rows[1].value, null);
  assert.equal(model.rows[2].value, '40.0000');
  assert.equal(model.specialExcluded, 1);
  const more = buildAmountTrendModel({
    fiscalState: fiscal(rows, { more: true }), company: company('S001'), view: {},
  });
  // AUD-04: S001 is the last company on a full page, so its trend is withheld.
  assert.equal(more.state, 'truncated');
  assert.deepEqual(more.rows, []);
  const empty = buildAmountTrendModel({
    fiscalState: fiscal([]), company: company('S001'), view: {},
  });
  assert.equal(empty.state, 'empty');
  assert.equal(empty.rows.length, 0);
  const unpublished = buildAmountTrendModel({
    fiscalState: { loading: false, data: null, error: Object.assign(new Error('x'), { status: 424, code: 'SourceNotPublished' }) },
    company: company('S001'),
    view: {},
  });
  assert.equal(unpublished.state, 'unpublished');
  const version = buildAmountTrendModel({
    fiscalState: { loading: false, data: null, error: Object.assign(new Error('x'), { status: 409, code: 'VersionChanged' }) },
    company: company('S001'),
    view: {},
  });
  assert.equal(version.state, 'error');
});

test('buildCountTrendModel sums comparable monthly line counts and keeps gaps', () => {
  const rows = [
    fiscalRow({ company_code: 'S001', fiscal_period: 1, lines: 2, origin: 'PO' }),
    fiscalRow({ company_code: 'S002', fiscal_period: 1, lines: 4, origin: 'NON_PO', currency: 'AED' }),
    fiscalRow({ company_code: 'S001', fiscal_period: 3, lines: 1, origin: 'PO' }),
  ];
  const model = buildCountTrendModel({
    fiscalState: fiscal(rows),
    view: { from: '2026-01-01', to: '2026-03-31' },
    selectedCodes: ['S001', 'S002'],
  });
  assert.equal(model.state, 'ready');
  assert.deepEqual(model.rows.map((row) => row.key), ['2026-01', '2026-02', '2026-03']);
  assert.equal(model.rows[0].value, '6');
  assert.equal(model.rows[1].value, null);
  assert.equal(model.rows[2].value, '1');
  assert.equal(model.total, '7');
  const empty = buildCountTrendModel({
    fiscalState: fiscal([]), view: {}, selectedCodes: ['S001'],
  });
  assert.equal(empty.state, 'empty');
  assert.equal(empty.rows.length, 0);
});

test('buildMonthCompanyCounts returns per-company counts for one month without money', () => {
  const state = fiscal([
    fiscalRow({ company_code: 'S001', fiscal_period: 1, lines: 2, origin: 'PO' }),
    fiscalRow({ company_code: 'S001', fiscal_period: 1, lines: 1, origin: 'NON_PO' }),
    fiscalRow({ company_code: 'S002', fiscal_period: 1, lines: 4, origin: 'PO' }),
    fiscalRow({ company_code: 'S001', basis: 'DOCUMENT', fiscal_period: 1, lines: 9 }),
  ]);
  const result = buildMonthCompanyCounts({
    fiscalState: state, selectedCodes: ['S001', 'S002'], basis: 'LOCAL', month: '2026-01',
  });
  assert.deepEqual(result.rows, [{ code: 'S001', value: '3' }, { code: 'S002', value: '4' }]);
  assert.equal(result.invalid, false);
  assert.deepEqual(buildMonthCompanyCounts({ fiscalState: state, month: 'bad' }).rows, []);
});

test('buildInvoiceMixModel offers a ring only when PO and No PO counts sum to a positive denominator', () => {
  const companies = [company('S001')];
  const ready = buildInvoiceMixModel({
    invoicedState: readyState(summaryData([
      measure({ origin: 'PO', lines: 5, total: '10.00' }),
      measure({ origin: 'NON_PO', lines: 2, total: '5.00' }),
    ])),
    companies,
  });
  assert.equal(ready.state, 'ready');
  assert.equal(ready.originSupported, true);
  assert.equal(ready.denominator, '7');
  assert.deepEqual(ready.parts, [
    { key: 'po', label: 'PO linked', value: '5' },
    { key: 'nonpo', label: 'No PO', value: '2' },
  ]);
  assert.equal(ready.excluded, undefined);
  assert.equal(ready.parts.length, 2);
  const unresolved = buildInvoiceMixModel({
    invoicedState: readyState(summaryData([
      measure({ origin: 'PO', lines: 5, total: '10.00' }),
      measure({ origin: 'NON_PO', lines: 2, total: '5.00' }),
      measure({ origin: 'UNKNOWN', lines: 3, total: '1.00' }),
    ])),
    companies,
  });
  assert.equal(unresolved.denominator, '7');
  const unresolvedPart = unresolved.parts.find((part) => part.kind === 'unresolved');
  assert.equal(unresolvedPart.value, '3');
  assert.equal(unresolved.parts.filter((part) => !part.kind).reduce((sum, part) => sum + BigInt(part.value), 0n), 7n);
  const onlyUnresolved = buildInvoiceMixModel({
    invoicedState: readyState(summaryData([measure({ origin: 'UNKNOWN', lines: 3 })])),
    companies,
  });
  assert.equal(onlyUnresolved.state, 'unsupported');
  assert.match(onlyUnresolved.reason, /unresolved/i);
  const partial = buildInvoiceMixModel({
    invoicedState: readyState(summaryData([measure({ origin: 'PO', lines: 5 })], {
      readiness: 'partial', not_published: ['S002'],
    })),
    companies: [company('S001'), company('S002')],
  });
  assert.equal(partial.state, 'partial');
  assert.deepEqual(partial.missing, ['S002']);
  assert.match(partial.reason, /Partial coverage/);
  const noData = buildInvoiceMixModel({
    invoicedState: readyState(summaryData([], { readiness: 'no-data' })), companies,
  });
  assert.equal(noData.state, 'empty');
  const unpublished = buildInvoiceMixModel({
    invoicedState: { loading: false, data: null, error: Object.assign(new Error('x'), { status: 424 }) },
    companies,
  });
  assert.equal(unpublished.state, 'unpublished');
  const wrongPeriod = buildInvoiceMixModel({
    invoicedState: readyState(summaryData([], { readiness: 'wrong-period' })), companies,
  });
  assert.equal(wrongPeriod.state, 'empty');
  assert.match(wrongPeriod.reason, /outside the published period/i);
});

test('buildInvoiceMixModel keeps an AE01 DOCUMENT-only company when another company publishes LOCAL rows', () => {
  const data = summaryData([
    measure({ company_code: 'S001', basis: 'LOCAL', currency: 'EUR', origin: 'PO', total: '10.00', lines: 3 }),
    measure({ company_code: 'S001', basis: 'DOCUMENT', currency: 'USD', origin: 'PO', total: '12.00', lines: 9 }),
    measure({ company_code: 'AE01', basis: 'DOCUMENT', currency: 'AED', origin: 'NON_PO', total: '20.00', lines: 4 }),
  ]);
  const model = buildInvoiceMixModel({
    invoicedState: readyState(data),
    companies: [company('S001'), company('AE01', { currency: 'AED' })],
  });
  assert.equal(model.state, 'ready');
  assert.equal(model.basis, 'MIXED');
  assert.deepEqual(model.parts, [
    { key: 'po', label: 'PO linked', value: '3' },
    { key: 'nonpo', label: 'No PO', value: '4' },
  ]);
  assert.equal(model.denominator, '7');
  assert.equal(model.counts.po, '3');
  assert.equal(model.counts.nonPo, '4');
});

test('appliedSummary reports applied scope, currency count, reporting count and partial coverage truthfully', () => {
  const companies = [company('S001'), company('S002', { currency: 'AED' })];
  const loading = appliedSummary({
    companies, view: { companies: 'S001,S002', from: '2026-01-01', to: '2026-03-31' },
    invoicedState: { loading: true }, currencyCount: 2,
  });
  assert.equal(loading.companiesLabel, '2 companies selected · S001, S002');
  assert.equal(loading.periodLabel, '1 Jan 2026 to 31 Mar 2026');
  assert.equal(loading.currencyCount, 2);
  assert.equal(loading.reportingLabel, 'Checking reporting coverage…');
  const partial = appliedSummary({
    companies,
    view: { companies: 'S001,S002', from: '2026-01-01', to: '2026-03-31' },
    invoicedState: readyState(summaryData([measure()], { readiness: 'partial', not_published: ['S002'] })),
    currencyCount: 2,
  });
  assert.equal(partial.reportingLabel, '1 of 2 companies reporting · Invoiced · 2 currencies');
  assert.equal(partial.coverage.partial, true);
  assert.equal(partial.coverage.missingCount, 1);
  const single = appliedSummary({
    companies: [company('S001')],
    view: { companies: 'S001' },
    invoicedState: readyState(summaryData([measure()])),
    currencyCount: 1,
  });
  assert.equal(single.companiesLabel, 'S001 · Synthetic S001');
  assert.equal(single.reportingLabel, '1 of 1 companies reporting · Invoiced · 1 currency');
  const all = appliedSummary({
    companies, view: { companies: 'all' }, invoicedState: readyState(summaryData([measure()])), currencyCount: 2,
  });
  assert.equal(all.companiesLabel, 'All authorised companies (2)');
  const unpublished = appliedSummary({
    companies, view: { companies: 'S001' },
    invoicedState: { loading: false, data: null, error: Object.assign(new Error('x'), { status: 424 }) },
  });
  assert.match(unpublished.reportingLabel, /Not published/);
});

test('Home UI state defaults single to amount focus and never silently focuses a monetary multi-company chart', () => {
  const single = defaultHomeUiState({ singleCode: 'S001' });
  assert.equal(single.focusCode, 'S001');
  assert.equal(single.metricMode, 'amount');
  assert.deepEqual(single.expanded, ['S001']);
  const multi = defaultHomeUiState();
  assert.equal(multi.focusCode, '');
  assert.equal(multi.metricMode, 'count');
  assert.deepEqual(multi.expanded, []);

  const reconciled = reconcileHomeUiState({
    focusCode: 'GONE', metricMode: 'amount', modeTouched: true,
    expanded: ['S001', 'GONE'], query: 's0', sort: { key: 'paid', direction: 'desc' }, selectedPoint: '2026-02',
  }, { companies: [company('S001'), company('S002')], singleCode: '' });
  assert.equal(reconciled.focusCode, '');
  assert.deepEqual(reconciled.expanded, ['S001']);
  assert.equal(reconciled.query, 's0');
  assert.deepEqual(reconciled.sort, { key: 'paid', direction: 'desc' });
  assert.equal(reconciled.selectedPoint, '2026-02');

  const focusMulti = chartFocus({
    ui: { focusCode: '', metricMode: 'amount' }, companies: [company('S001'), company('S002')], metricMode: 'amount',
  });
  assert.equal(focusMulti.needsCompany, true);
  assert.equal(focusMulti.company, null);
  const countNoFocus = chartFocus({
    ui: { focusCode: 'S001', metricMode: 'count' }, companies: [company('S001')], metricMode: 'count',
  });
  assert.equal(countNoFocus.mode, 'count');
  assert.equal(countNoFocus.company, null);
  const focused = chartFocus({
    ui: { focusCode: 'S002', metricMode: 'amount' }, companies: [company('S001'), company('S002')], metricMode: 'amount',
  });
  assert.equal(focused.code, 'S002');
  assert.equal(focused.company.code, 'S002');

  const singleReconciled = reconcileHomeUiState({ focusCode: 'OTHER', metricMode: 'count', modeTouched: true, expanded: [] },
    { companies: [company('S001')], singleCode: 'S001' });
  assert.equal(singleReconciled.focusCode, 'S001');
  assert.equal(singleReconciled.metricMode, 'count');
  const singleDefault = reconcileHomeUiState({ focusCode: '', metricMode: 'count', modeTouched: false }, {
    companies: [company('S001')], singleCode: 'S001',
  });
  assert.equal(singleDefault.metricMode, 'amount');
  assert.equal(singleDefault.focusCode, 'S001');
});

test('drill hashes carry only validated identifiers and never business names or values', () => {
  assert.equal(invoicedDrillHash({ company: 'S001' }), '#/report/invoiced/rows?slice=company%3DS001');
  const monthHash = invoicedDrillHash({ company: 'S001', month: '2026-01', basis: 'LOCAL', currency: 'EUR' });
  assert.equal(
    decodeURIComponent(monthHash),
    '#/report/invoiced/rows?slice=month=2026-01;company=S001;basis=LOCAL;currency=EUR',
  );
  const unsafe = invoicedDrillHash({
    company: 'Synthetic Company Name', month: '2026-13', basis: 'OTHER', currency: 'not-iso',
  });
  assert.equal(unsafe, '#/report/invoiced');
});

test('sourceFailureState maps loading, unpublished, version and generic errors', () => {
  assert.equal(sourceFailureState({ loading: true }, 'Invoiced').state, 'loading');
  assert.equal(sourceFailureState({ loading: false, error: Object.assign(new Error('x'), { status: 424 }) }, 'Paid').state, 'unpublished');
  assert.equal(sourceFailureState({ loading: false, error: Object.assign(new Error('x'), { status: 409 }) }, 'Paid').state, 'error');
  assert.equal(sourceFailureState(readyState({}), 'Paid'), null);
});

test('the Home Company First integration never uses parseFloat or Number on money', () => {
  const source = readFileSync(new URL('../app/dashboard/home-company-first.js', import.meta.url), 'utf8');
  assert.equal(/\bparseFloat\b/.test(source), false);
  assert.equal(/\bNumber\(\s*(?:value|total|amount|decimal)/.test(source), false);
});
