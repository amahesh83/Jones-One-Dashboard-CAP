// Unit tests for the Company First pure presentation helpers.
// Synthetic values only. Exact decimal strings are used for money; the tests
// assert no Number coercion of monetary values and no mixed-currency ranking.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import Module from 'node:module';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { buildSync } from 'esbuild';
import {
  COMPANY_FIRST_STATES,
  amountAriaLabel,
  applyVisibleExpansion,
  authorisedFlagClass,
  barGeometry,
  canSortMeasure,
  cellPresentation,
  chartCaption,
  compactTickLabel,
  companyKey,
  companyToggleLabel,
  comparisonGuard,
  compositionGuard,
  currencySummaryLabel,
  draftValid,
  expansionIds,
  filterCompanies,
  formattedWithIso,
  formatterIso,
  formatterResult,
  lineSegments,
  matchesCompany,
  normalizeCell,
  normalizeState,
  orderCompanies,
  permittedCompanyName,
  reportingSummaryLabel,
  ringSegments,
  rovingTabIndex,
  scopeSummaryLabel,
  seriesBars,
  showXLabel,
  sortCompanyRows,
  stateClass,
  toggleExpanded,
  trendGeometry,
  trendPointAriaLabel,
  visibleExpansionState,
} from '../app/dashboard/company-first/model.js';
import {
  EXAMPLE_AGEING_MODEL,
  EXAMPLE_COMPANY_ROWS,
  EXAMPLE_COMPARISON_MODEL,
  EXAMPLE_COMPOSITION_MODEL,
  EXAMPLE_FILTER_APPLIED,
  EXAMPLE_FILTER_DRAFT,
  EXAMPLE_KPI_CELL,
  EXAMPLE_KPI_PROPS,
  EXAMPLE_PANELS,
  EXAMPLE_TREND_MODEL,
} from '../app/dashboard/company-first/example-fixture.js';

const row = (key, label, value, extra = {}) => ({ key, label, value, ...extra });
const cell = (value, extra = {}) => ({ state: 'ready', value, ...extra });

test('stateClass merges state classes without duplicates and falls back to unsupported', () => {
  for (const state of COMPANY_FIRST_STATES) {
    assert.equal(normalizeState(state), state);
    assert.match(stateClass(state), new RegExp(`cf-state cf-state-${state}`));
  }
  assert.equal(stateClass('partial'), 'cf-state cf-state-partial cf-partial');
  assert.equal(stateClass('partial', 'cf-widget  cf-partial cf-extra'), 'cf-state cf-state-partial cf-partial cf-widget cf-extra');
  assert.equal(stateClass('made-up'), 'cf-state cf-state-unsupported cf-unsupported');
  assert.equal(normalizeState('made-up'), null);
});

test('compactTickLabel uses BigInt rounding only', () => {
  assert.equal(compactTickLabel('0'), '0');
  assert.equal(compactTickLabel('999.4'), '999');
  assert.equal(compactTickLabel('999.999'), '1000');
  assert.equal(compactTickLabel('1000'), '1.0k');
  assert.equal(compactTickLabel('1500'), '1.5k');
  assert.equal(compactTickLabel('4307094.84'), '4.3m');
  assert.equal(compactTickLabel('-22008067.69'), '-22.0m');
  assert.equal(compactTickLabel('9007199254740993.125'), '9007.2t');
  assert.equal(compactTickLabel('not a number'), '');
});

test('trendGeometry keeps gaps, zero and negatives exact and never bridges a gap', () => {
  const rows = [row('jan', 'Jan', '100.00'), row('feb', 'Feb', '-50.00'), row('mar', 'Mar', null), row('apr', 'Apr', '0.00'), row('may', 'May', '25.00')];
  const geo = trendGeometry(rows);
  assert.equal(geo.points.length, 5);
  assert.deepEqual(geo.points.map((point) => point.hasValue), [true, true, false, true, true]);
  assert.equal(geo.points[2].y, null);
  assert.equal(geo.points[1].negative, true);
  assert.equal(geo.points[3].zero, true);
  assert.equal(geo.points[0].value, '100.00');
  assert.equal(geo.points[2].value, null);
  // Positions stay inside the bounded 0..100 plot and move left to right.
  assert.equal(geo.points[0].x, 4);
  assert.equal(geo.points[4].x, 96);
  for (let i = 1; i < geo.points.length; i += 1) {
    assert.ok(geo.points[i].x > geo.points[i - 1].x);
  }
  for (const point of geo.points) {
    if (point.hasValue) assert.ok(point.y >= 5 && point.y <= 95);
  }
  assert.ok(geo.baselineY > 5 && geo.baselineY < 95);
  // A gap splits the line: Feb is not joined to Apr.
  const segments = lineSegments(geo.points);
  assert.equal(segments.length, 2);
  assert.deepEqual(segments[0].map((point) => point.x), [geo.points[0].x, geo.points[1].x]);
  assert.deepEqual(segments[1].map((point) => point.x), [geo.points[3].x, geo.points[4].x]);
  assert.ok(geo.ticks.length >= 2);
  assert.ok(geo.ticks.every((tick) => Number.isFinite(tick.y) && typeof tick.label === 'string'));
});

test('trendGeometry handles a single period, all zero and all negative series', () => {
  const single = trendGeometry([row('only', 'Jan', '0.00')]);
  assert.equal(single.points.length, 1);
  assert.equal(single.points[0].x, 50);
  assert.equal(single.points[0].zero, true);
  assert.ok(Number.isFinite(single.points[0].y));
  assert.equal(lineSegments(single.points).length, 0);

  const zeros = trendGeometry([row('a', 'Jan', '0.00'), row('b', 'Feb', '0.00')]);
  assert.ok(zeros.points.every((point) => point.hasValue && point.zero && Number.isFinite(point.y)));
  assert.ok(zeros.points.every((point) => point.y === zeros.baselineY));

  const negatives = trendGeometry([row('a', 'Jan', '-10.00'), row('b', 'Feb', '-20.00')]);
  assert.ok(negatives.points.every((point) => point.hasValue && point.negative));
  assert.ok(negatives.points[1].y > negatives.points[0].y);
  assert.ok(negatives.baselineY < negatives.points[0].y);
  // A JS number is not a valid money value: it stays a gap, never zero.
  const numeric = trendGeometry([row('bad', 'Jan', 12.5)]);
  assert.equal(numeric.points[0].hasValue, false);
});

test('barGeometry and seriesBars baseline negatives from zero and keep gaps empty', () => {
  const { bars, baselineY } = barGeometry([
    row('a', 'Jan', '10.00'), row('b', 'Feb', '-5.00'), row('c', 'Mar', null), row('d', 'Apr', '0.00'),
  ]);
  assert.equal(bars[0].hasValue, true);
  assert.equal(bars[0].negative, false);
  assert.ok(bars[0].top + bars[0].height <= baselineY + 0.01);
  assert.equal(bars[1].negative, true);
  assert.ok(bars[1].top >= baselineY - 0.01);
  assert.ok(bars[1].height > 0);
  assert.equal(bars[2].hasValue, false);
  assert.equal(bars[2].height, null);
  assert.equal(bars[3].zero, true);
  assert.equal(bars[3].height, 0);

  const bars2 = seriesBars([
    row('a', 'A', '100'), row('b', 'B', '-50'), row('c', 'C', null), row('d', 'D', '0'),
  ]);
  assert.equal(bars2[0].fraction, 100);
  assert.equal(bars2[1].fraction, 50);
  assert.equal(bars2[1].negative, true);
  assert.equal(bars2[2].fraction, null);
  assert.equal(bars2[3].fraction, 0);
});

test('search and stable default order use permitted names, codes and ISO only', () => {
  const rows = [
    { code: 'ZZ01', permittedName: 'Zulu Synthetic', iso: 'AED' },
    { code: 'AA01', name: 'Hidden Name', nameWithheld: true, iso: 'EUR' },
    { code: 'BB01', permittedName: 'alpha synthetic', iso: 'EUR' },
    { code: 'AA02', permittedName: 'Alpha Synthetic', iso: 'GBP' },
  ];
  const ordered = orderCompanies(rows);
  assert.deepEqual(ordered.map(companyKey), ['AA01', 'AA02', 'BB01', 'ZZ01']);
  assert.equal(matchesCompany(rows[1], 'hidden'), false);
  assert.equal(matchesCompany(rows[1], 'AA01'), true);
  assert.equal(matchesCompany(rows[1], 'eur'), true);
  assert.deepEqual(filterCompanies(rows, 'eur').map(companyKey), ['AA01', 'BB01']);
  assert.deepEqual(filterCompanies(rows, 'zz').map(companyKey), ['ZZ01']);
  assert.equal(filterCompanies(rows, '   ').length, 4);
  // An unvetted `name` is never displayed or searchable without permittedName.
  const unvetted = { code: 'XX01', name: 'Unvetted Secret', iso: 'EUR' };
  assert.equal(permittedCompanyName(unvetted), '');
  assert.equal(matchesCompany(unvetted, 'unvetted'), false);
  assert.equal(permittedCompanyName({ code: 'XX02', permittedName: 'Permitted Name' }), 'Permitted Name');
  assert.equal(permittedCompanyName({ code: 'XX03', permittedName: 'Permitted Name', nameWithheld: true }), '');
});

test('sortCompanyRows sorts exact decimals within one ISO and refuses cross-currency money ranking', () => {
  const mixed = [
    { code: 'AE01', permittedName: 'A', iso: 'AED', cells: { invoiced: cell('100') } },
    { code: 'BE01', permittedName: 'B', iso: 'EUR', cells: { invoiced: cell('200') } },
  ];
  assert.equal(canSortMeasure(mixed), false);
  assert.deepEqual(sortCompanyRows(mixed, { key: 'invoiced', direction: 'desc' }).map(companyKey), ['AE01', 'BE01']);
  // Counts may be sorted across currencies; missing values stay last.
  assert.equal(canSortMeasure(mixed, { monetary: false }), true);
  const counts = sortCompanyRows([
    { code: 'A', iso: 'AED', cells: { po: cell('9') } },
    { code: 'B', iso: 'EUR', cells: { po: cell('100') } },
    { code: 'C', iso: 'GBP', cells: { po: { state: 'unpublished' } } },
    { code: 'D', iso: 'USD', cells: { po: cell('1000') } },
  ], { key: 'po', direction: 'desc' }, { measureIsMonetary: false });
  assert.deepEqual(counts.map(companyKey), ['D', 'B', 'A', 'C']);

  const same = [
    { code: 'A', iso: 'EUR', cells: { invoiced: cell('9007199254740993.01') } },
    { code: 'B', iso: 'EUR', cells: { invoiced: cell('9007199254740993.02') } },
    { code: 'C', iso: 'EUR', cells: { invoiced: cell('0.00') } },
    { code: 'D', iso: 'EUR', cells: { invoiced: { state: 'empty' } } },
    { code: 'E', iso: 'EUR', cells: { invoiced: cell('-5.00') } },
  ];
  const asc = sortCompanyRows(same, { key: 'invoiced', direction: 'asc' });
  assert.deepEqual(asc.map(companyKey), ['E', 'C', 'A', 'B', 'D']);
  const desc = sortCompanyRows(same, { key: 'invoiced', direction: 'desc' });
  assert.deepEqual(desc.map(companyKey), ['B', 'A', 'C', 'E', 'D']);
});

test('expansion IDs are stable, sanitised and bulk actions only touch visible matches', () => {
  const ids = expansionIds('AE01', 'home');
  assert.deepEqual(ids, { toggleId: 'home-row-AE01', detailId: 'home-detail-AE01' });
  assert.deepEqual(expansionIds('a b/c'), expansionIds('a b/c'));
  assert.equal(expansionIds('a b/c').toggleId, 'cf-row-a_b_c');
  assert.equal(expansionIds('').toggleId, 'cf-row-unknown');

  const start = new Set(['AE01', 'BE01']);
  const toggled = toggleExpanded(start, 'AE01');
  assert.deepEqual([...toggled].sort(), ['BE01']);
  assert.equal(start.has('AE01'), true, 'toggleExpanded never mutates the input set');

  const visible = [{ code: 'AE01' }, { code: 'BE01' }];
  const expanded = visibleExpansionState(visible, new Set(['AE01', 'DE01']));
  assert.equal(expanded.count, 2);
  assert.equal(expanded.allExpanded, false);
  assert.equal(expanded.nextExpanded, true);
  assert.equal(expanded.label, 'Expand all (2)');
  assert.equal(expanded.ariaLabel, 'Expand all 2 visible companies');
  const applied = applyVisibleExpansion(new Set(['DE01']), ['AE01', 'BE01'], true);
  assert.deepEqual([...applied].sort(), ['AE01', 'BE01', 'DE01']);
  const collapsed = applyVisibleExpansion(applied, ['AE01', 'BE01'], false);
  assert.deepEqual([...collapsed], ['DE01']);
  const all = visibleExpansionState(visible, new Set(['AE01', 'BE01']));
  assert.equal(all.label, 'Collapse all (2)');
  const none = visibleExpansionState([], new Set());
  assert.equal(none.disabled, true);
  assert.equal(none.label, 'Expand all (0)');
});

test('accessible labels include company, exact amount, ISO, dates and status', () => {
  assert.equal(companyToggleLabel({ code: 'AE01', permittedName: 'Alpha' }, false), 'Expand details for AE01 Alpha');
  assert.equal(companyToggleLabel({ code: 'AE01', name: 'Hidden', nameWithheld: true }, true), 'Collapse details for AE01');
  const amount = amountAriaLabel({
    companyCode: 'AE01', companyName: 'Alpha', measure: 'Invoiced',
    exactValue: '4307094.84', iso: 'AED', effectiveDates: '2025-01-01 to 2025-12-31',
    status: 'partial', country: 'United Arab Emirates',
  });
  assert.match(amount, /AE01 Alpha/);
  assert.match(amount, /Invoiced/);
  assert.match(amount, /AED 4307094\.84/);
  assert.match(amount, /partial/);
  assert.match(amount, /effective 1 Jan 2025 to 31 Dec 2025/);
  const gap = trendPointAriaLabel({ periodLabel: 'Mar 2025', value: null });
  assert.equal(gap, 'Mar 2025: No data (gap)');
  const point = trendPointAriaLabel({
    periodLabel: 'Jan 2025', value: '0.00', iso: 'EUR', unit: 'invoiced',
    status: 'ready', country: 'Ireland', company: 'IE01',
  });
  assert.match(point, /Jan 2025: EUR 0\.00/);
  assert.match(point, /Ireland/);
  assert.equal(
    chartCaption({ metric: 'Invoice lines', unit: 'lines', population: 'Reporting companies', period: 'FY 2025', coverage: '5 of 6 companies' }),
    'Invoice lines · Unit: lines · Population: Reporting companies · Period: FY 2025 · Coverage: 5 of 6 companies',
  );
});

test('cellPresentation distinguishes zero, missing, unpublished and partial states', () => {
  assert.deepEqual(normalizeCell(null).state, 'empty');
  assert.equal(normalizeCell({ state: 'ready', value: { kind: 'money', decimal: '0.00', iso: 'AED' } }).value, '0.00');
  let called = null;
  const zero = cellPresentation({ state: 'ready', value: '0.00' }, (value, meta) => {
    called = [value, meta.kind];
    return `F(${value})`;
  }, { measure: 'Invoiced' });
  assert.equal(zero.display, 'F(0.00)');
  assert.equal(zero.isZero, true);
  assert.deepEqual(called, ['0.00', null]);
  assert.equal(zero.display.includes('0.00'), true);

  for (const state of ['empty', 'unpublished', 'error', 'denied', 'unsupported', 'truncated', 'loading']) {
    const presentation = cellPresentation({ state, reason: 'Because' });
    assert.notEqual(presentation.display, '0');
    assert.notEqual(presentation.display, '0.00');
    assert.equal(presentation.isZero, false);
    assert.match(presentation.spoken, /Because|published|activity|Unavailable|Not available|Not supported|Incomplete|Loading/);
  }
  assert.equal(cellPresentation({ state: 'empty' }).display, 'No activity');
  assert.equal(cellPresentation({ state: 'unpublished' }).display, 'Not published');
  assert.equal(cellPresentation({ state: 'denied' }).display, 'Not available');
  const partial = cellPresentation({ state: 'partial', value: '4307094.84', iso: 'AED', source: { coverage: 'Jan-Nov 2025' }, hint: 'December pending' });
  assert.equal(partial.display, '4307094.84');
  assert.equal(partial.badge, 'Partial');
  assert.match(partial.spoken, /partial/);
  assert.match(partial.spoken, /AED 4307094\.84/);
  const readyWithoutValue = normalizeCell({ state: 'ready' });
  assert.equal(readyWithoutValue.state, 'empty');
});

const originModel = (overrides = {}) => ({
  variant: 'origin',
  originSupported: true,
  denominator: '7',
  denominatorLabel: '7 invoice lines',
  parts: [
    { key: 'po', label: 'PO linked', value: '5' },
    { key: 'no-po', label: 'No PO', value: '2' },
  ],
  ...overrides,
});

test('compositionGuard accepts supported part-to-whole rings and rejects unsafe shares', () => {
  const valid = compositionGuard(originModel());
  assert.equal(valid.ok, true);
  assert.equal(valid.segments.length, 2);
  assert.equal(valid.segments[0].shareLabel, '71.4');
  assert.equal(valid.segments[1].shareLabel, '28.6');
  assert.equal(valid.segments[0].startPercent, 0);
  assert.equal(valid.segments[1].endPercent, 100);
  assert.equal(valid.center.label, 'PO linked');
  assert.equal(valid.center.shareLabel, '71.4');
  assert.equal(valid.denominatorLabel, '7 invoice lines');

  const segments = ringSegments(
    [{ key: 'a', label: 'A', value: '1' }, { key: 'b', label: 'B', value: '2' }],
    '3',
  );
  assert.equal(segments[0].shareLabel, '33.3');
  assert.equal(segments[1].shareLabel, '66.7');
  assert.equal(segments[1].endPercent, 100);

  // Direct-invoice neutral labels are passed through verbatim.
  const neutral = compositionGuard(originModel({ centerKey: 'no-po', parts: [
    { key: 'po', label: 'Direct invoice', value: '5' },
    { key: 'no-po', label: 'Other origin', value: '2' },
  ] }));
  assert.equal(neutral.ok, true);
  assert.equal(neutral.center.label, 'Other origin');

  assert.match(compositionGuard(originModel({ supported: false, reason: 'Not returned' })).reason, /Not returned/);
  assert.match(compositionGuard(originModel({ originSupported: false })).reason, /origin/i);
  assert.match(compositionGuard({ variant: 'order-status', orderStatusSupported: false, denominator: '2', parts: [{ value: '2' }] }).reason, /Order status/i);
  assert.match(compositionGuard(originModel({ denominator: '0' })).reason, /zero/i);
  assert.match(compositionGuard(originModel({ denominator: '-7' })).reason, /negative/i);
  assert.match(compositionGuard(originModel({ denominator: null })).reason, /denominator/i);
  assert.match(compositionGuard(originModel({ denominator: '8' })).reason, /add up/i);
  assert.match(compositionGuard(originModel({ parts: [{ key: 'a', label: 'A', value: '-1' }, { key: 'b', label: 'B', value: '8' }] })).reason, /negative/i);
  assert.equal(compositionGuard(originModel({ parts: [{ key: 'a', label: 'A', value: '5.00' }, { key: 'b', label: 'B', value: '2.00' }] })).ok, true);
  assert.match(compositionGuard(originModel({ parts: [{ key: 'a', label: 'A', value: null }, { key: 'b', label: 'B', value: '7' }] })).reason, /no value/i);

  const withExcluded = compositionGuard(originModel({ parts: [
    { key: 'po', label: 'PO linked', value: '5' },
    { key: 'no-po', label: 'No PO', value: '2' },
    { key: 'unresolved', label: 'Unresolved origin', value: '4', kind: 'unresolved' },
    { key: 'excluded', label: 'Excluded', value: '1', kind: 'excluded' },
  ] }));
  assert.equal(withExcluded.ok, true);
  assert.equal(withExcluded.segments.length, 2);
  assert.deepEqual(withExcluded.excluded.map((part) => part.key), ['unresolved', 'excluded']);
});

test('comparisonGuard never ranks monetary values across ISO currencies', () => {
  const mixed = comparisonGuard([
    { key: 'a', value: '10', iso: 'EUR' },
    { key: 'b', value: '20', iso: 'GBP' },
  ], { kind: 'money', iso: 'EUR' });
  assert.equal(mixed.ok, false);
  assert.match(mixed.reason, /one ISO/);
  assert.equal(comparisonGuard([{ key: 'a', value: '10', iso: 'EUR' }, { key: 'b', value: '20', iso: 'EUR' }], { kind: 'money', iso: 'EUR' }).ok, true);
  assert.equal(comparisonGuard([{ key: 'a', value: '10' }], { kind: 'money' }).ok, false);
  assert.equal(comparisonGuard([{ key: 'a', value: '10', iso: 'AED' }], { kind: 'money', iso: 'EUR' }).ok, false);
  assert.equal(comparisonGuard([{ key: 'a', value: '10', iso: 'AED' }, { key: 'b', value: '20', iso: 'EUR' }], { kind: 'count' }).ok, true);
});

test('filter helpers never equate an empty selection with All companies', () => {
  assert.equal(draftValid({ companies: [] }), false);
  assert.equal(draftValid({ companies: '' }), false);
  assert.equal(draftValid({ companies: null }), false);
  assert.equal(draftValid(null), false);
  assert.equal(draftValid({ companies: ['IE01'] }), true);
  assert.equal(draftValid({ companies: 'IE01,BE01' }), true);
  assert.equal(draftValid({ companies: 'IE01,' }), false);
  assert.equal(draftValid({ companies: 'all' }), true);

  assert.equal(scopeSummaryLabel([]), 'No companies selected');
  assert.equal(scopeSummaryLabel(''), 'No companies selected');
  assert.equal(scopeSummaryLabel(null), 'No companies selected');
  assert.equal(scopeSummaryLabel('all'), 'All authorised companies');
  assert.equal(scopeSummaryLabel(['IE01']), 'IE01');
  assert.equal(scopeSummaryLabel(['IE01', 'BE01', 'IE01']), '2 companies');

  assert.equal(currencySummaryLabel({ currency: 'company', currencyCount: 10 }), 'Company currencies · 10 currencies kept separate');
  assert.equal(currencySummaryLabel({ currency: 'company', currencyCount: 1, iso: 'EUR' }), 'Company currency · EUR');
  assert.equal(currencySummaryLabel({ currency: 'company', iso: 'EUR' }), 'Company currency · EUR');
  assert.equal(currencySummaryLabel({ currency: 'document' }), 'Document currency');
  assert.equal(currencySummaryLabel({ currency: 'eur' }), 'Group EUR');

  assert.equal(
    reportingSummaryLabel({ count: 5, total: 6, measure: 'Invoice lines', currencyCount: 3 }),
    '5 of 6 companies reporting · Invoice lines · 3 currencies',
  );
  assert.equal(
    reportingSummaryLabel({ count: 1, measure: 'PO count', currencyCount: 1 }),
    '1 company reporting · PO count · 1 currency',
  );
  assert.equal(reportingSummaryLabel({ count: null }), '');
});

test('showXLabel matches the reference label density on narrow plots', () => {
  assert.equal(showXLabel(1, 12, 600), true);
  assert.equal(showXLabel(1, 12, 459), false);
  assert.equal(showXLabel(2, 12, 459), true);
  assert.equal(showXLabel(1, 4, 300), true);
  assert.equal(showXLabel(1, 5, 459), false);
});

test('comparisonGuard accepts a single model ISO when rows omit per-row ISO', () => {
  const ok = comparisonGuard([{ key: 'a', value: '10' }, { key: 'b', value: '-2' }], { kind: 'money', iso: 'EUR' });
  assert.equal(ok.ok, true);
  assert.equal(ok.iso, 'EUR');
  assert.equal(comparisonGuard([{ key: 'a', value: '10' }], { kind: 'money', iso: '' }).ok, false);
  assert.equal(comparisonGuard([{ key: 'a', value: '10', iso: 'GBP' }], { kind: 'money', iso: 'EUR' }).ok, false);
});

test('flags require explicit authorised flagClass metadata and never infer from ISO or code', () => {
  assert.equal(authorisedFlagClass({ code: 'IE01', iso: 'IE', country: 'IE' }), '');
  assert.equal(authorisedFlagClass({ code: 'IE01', iso: 'IE', flag: 'cf-flag-ie' }), '');
  assert.equal(authorisedFlagClass({ flagClass: 'cf-flag-ie' }), 'cf-flag-ie');
  assert.equal(authorisedFlagClass({ flagClass: 'ie' }), '');
  assert.equal(authorisedFlagClass({ flagClass: 'cf-flag-ie malicious' }), '');
  assert.equal(authorisedFlagClass({ flagClass: 'cf-flag-xx' }), 'cf-flag-xx');
  const styleSource = readFileSync(path.join(projectRoot, 'app/dashboard/company-first/styles.js'), 'utf8');
  assert.match(styleSource, /\.cf-flag\.cf-flag-ie/);
  assert.doesNotMatch(styleSource, /cf-flag[^\n]*(?:iso|country|data-code)/i);
});

// --- JSX primitive render tests (esbuild + ReactDOMServer, no new deps) -----

const testDir = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(testDir, '..');

function loadPrimitivesForRender() {
  const entry = `
    import { createElement } from 'react';
    import { renderToStaticMarkup } from 'react-dom/server';
    import { StatePanel, KpiWidget, FinancialTable, FilterBar } from './app/dashboard/company-first/primitives.jsx';
    import { TrendChart, CompositionChart, AgeingChart, ComparisonChart } from './app/dashboard/company-first/charts.jsx';
    import { CompanyHierarchy } from './app/dashboard/company-first/company-table.jsx';
    import { PanelRenderer, resolvePanelRenderer, panelGate, readPanelData, PANEL_RENDERERS } from './app/dashboard/company-first/renderers.jsx';
    import * as publicIndex from './app/dashboard/company-first/index.js';
    import * as fixtures from './app/dashboard/company-first/example-fixture.js';
    export {
      createElement, renderToStaticMarkup, StatePanel, KpiWidget, FinancialTable, FilterBar,
      TrendChart, CompositionChart, AgeingChart, ComparisonChart, CompanyHierarchy, PanelRenderer,
      resolvePanelRenderer, panelGate, readPanelData, PANEL_RENDERERS, publicIndex, fixtures,
    };
  `;
  const built = buildSync({
    stdin: {
      contents: entry,
      resolveDir: projectRoot,
      loader: 'jsx',
      sourcefile: 'cf-primitives-render-test.jsx',
    },
    bundle: true,
    write: false,
    format: 'cjs',
    platform: 'node',
    jsx: 'automatic',
    external: ['react', 'react-dom', 'react-dom/server', 'react/jsx-runtime'],
    logLevel: 'silent',
  });
  const code = built.outputFiles[0].text;
  const filename = path.join(testDir, '__cf_primitives_render_test__.cjs');
  const mod = new Module(filename);
  mod.filename = filename;
  mod.paths = Module._nodeModulePaths(testDir);
  mod._compile(code, filename);
  return mod.exports;
}

const primitives = loadPrimitivesForRender();
const fixtures = primitives.fixtures;
const h = (...args) => primitives.createElement(...args);
const render = (node) => primitives.renderToStaticMarkup(node);
const fmt = (value) => `FMT(${value})`;

test('StatePanel renders loading skeleton and ready children', () => {
  const loading = render(h(primitives.StatePanel, { state: 'loading', skeleton: 'panel' }));
  assert.match(loading, /aria-busy="true"/);
  assert.match(loading, /cf-skeleton-panel/);
  assert.match(loading, /Loading/);
  assert.doesNotMatch(loading, /cf-state-ready/);
  const ready = render(h(primitives.StatePanel, { state: 'ready' }, h('p', null, 'Ready content')));
  assert.match(ready, /cf-state-ready/);
  assert.match(ready, /Ready content/);
  assert.doesNotMatch(ready, /cf-skeleton/);
  const error = render(h(primitives.StatePanel, { state: 'error', reason: 'Boom', onRetry: () => {} }));
  assert.match(error, /role="alert"/);
  assert.match(error, /Boom/);
  assert.match(error, /Retry/);
});

test('KpiWidget renders loading, formatted zero, partial and withheld-name states', () => {
  const loading = render(h(primitives.KpiWidget, { title: 'Invoiced', state: 'loading' }));
  assert.match(loading, /cf-skeleton-metric/);
  assert.match(loading, /aria-busy="true"/);
  assert.doesNotMatch(loading, /FMT\(/);

  const zero = render(h(primitives.KpiWidget, {
    title: 'Invoiced',
    cell: { state: 'ready', value: '0.00', iso: 'EUR', kind: 'money' },
    company: { code: 'AA01', permittedName: 'Permitted Alpha' },
    effectiveDates: '2025-01-01 to 2025-12-31',
    formatValue: fmt,
    formatExact: fmt,
  }));
  assert.match(zero, /FMT\(0\.00\)/);
  assert.match(zero, /AA01 Permitted Alpha/);
  assert.match(zero, /EUR/);
  assert.doesNotMatch(zero, /No matching data/);

  const partial = render(h(primitives.KpiWidget, {
    title: 'Invoiced',
    cell: {
      state: 'partial',
      value: '6513502.44',
      iso: 'EUR',
      kind: 'money',
      reason: 'December pending',
      source: { coverage: '2025-01-01 to 2025-11-30', version: 2 },
    },
    formatValue: fmt,
    formatExact: fmt,
  }));
  assert.match(partial, /FMT\(6513502\.44\)/);
  assert.match(partial, /Partial data/);
  assert.match(partial, /December pending/);
  assert.match(partial, /1 Jan 2025 to 30 Nov 2025/);
  assert.match(partial, /version 2/);

  const withheld = render(h(primitives.KpiWidget, {
    title: 'Invoiced',
    cell: { state: 'ready', value: '1.00', iso: 'EUR', kind: 'money' },
    company: { code: 'AA01', name: 'Unvetted Secret', nameWithheld: true },
    formatValue: fmt,
  }));
  assert.doesNotMatch(withheld, /Unvetted Secret/);
  assert.match(withheld, /AA01/);

  const unvetted = render(h(primitives.KpiWidget, {
    title: 'Invoiced',
    cell: { state: 'ready', value: '1.00', iso: 'EUR', kind: 'money' },
    company: { code: 'AA01', name: 'Unvetted Secret' },
    formatValue: fmt,
  }));
  assert.doesNotMatch(unvetted, /Unvetted Secret/);
  assert.match(unvetted, /AA01/);

  // ISO from an injected formatter is not appended a second time in title/aria.
  const isoFormatter = (value, meta) => `${meta.iso} ${value}`;
  const isoKpi = render(h(primitives.KpiWidget, {
    title: 'Invoiced',
    cell: { state: 'ready', value: '1.00', iso: 'EUR', kind: 'money' },
    company: { code: 'AA01', permittedName: 'Permitted Alpha' },
    formatValue: isoFormatter,
    formatExact: isoFormatter,
  }));
  assert.match(isoKpi, /EUR 1\.00/);
  assert.doesNotMatch(isoKpi, /EUR 1\.00 EUR/);
  assert.doesNotMatch(isoKpi, /EUR EUR/);
});

test('FinancialTable renders loading, ready, partial, error and denied states', () => {
  const columns = [
    { key: 'name', label: 'Name' },
    { key: 'amount', label: 'Amount', align: 'right' },
  ];
  const rows = [{
    key: 'r1',
    cells: {
      name: { state: 'ready', value: 'Alpha' },
      amount: { state: 'ready', value: '0.00', iso: 'EUR', kind: 'money' },
    },
  }];

  const loading = render(h(primitives.FinancialTable, { caption: 'Synthetic table', columns, rows, state: 'loading' }));
  assert.match(loading, /cf-skeleton-row/);
  assert.doesNotMatch(loading, /<table/);

  const ready = render(h(primitives.FinancialTable, {
    caption: 'Synthetic table', columns, rows, state: 'ready', formatValue: fmt,
  }));
  assert.match(ready, /<table/);
  assert.match(ready, /Synthetic table/);
  assert.match(ready, /FMT\(0\.00\)/);
  assert.match(ready, /<caption/);

  const partial = render(h(primitives.FinancialTable, {
    caption: 'Synthetic table', columns, rows, state: 'partial',
    reason: 'December pending', source: { coverage: '2025-01-01 to 2025-11-30' },
  }));
  assert.match(partial, /<table/);
  assert.match(partial, /Partial data/);
  assert.match(partial, /December pending/);
  assert.match(partial, /1 Jan 2025 to 30 Nov 2025/);

  const error = render(h(primitives.FinancialTable, {
    caption: 'Synthetic table', columns, rows, state: 'error', reason: 'Boom', onRetry: () => {},
  }));
  assert.match(error, /role="alert"/);
  assert.match(error, /Boom/);
  assert.match(error, /Retry/);
  assert.doesNotMatch(error, /<table/);

  const denied = render(h(primitives.FinancialTable, { caption: 'Synthetic table', columns, rows, state: 'denied' }));
  assert.match(denied, /Access denied/);
  assert.doesNotMatch(denied, /<table/);

  const truncated = render(h(primitives.FinancialTable, {
    caption: 'Synthetic table', columns, rows, state: 'truncated', reason: 'More rows exist', onRetry: () => {},
  }));
  assert.match(truncated, /Results truncated/);
  assert.match(truncated, /Next step/);
});

test('FilterBar renders applied summary once, partial warning, EUR explanation and disabled empty draft Apply', () => {
  const bar = render(h(primitives.FilterBar, {
    applied: {
      companies: 'all',
      periodLabel: 'FY 2025',
      currency: 'company',
      currencyCount: 10,
      reporting: { count: 5, total: 6, measure: 'Invoice lines', currencyCount: 3 },
      coverage: { partial: true, missingCount: 1, label: '1 company has missing data' },
    },
    draft: { companies: [] },
    onApply: () => {},
    onCancel: () => {},
    onCurrencyChange: () => {},
    onReviewCoverage: () => {},
  }));
  assert.match(bar, /All authorised companies/);
  assert.match(bar, /FY 2025/);
  assert.match(bar, /Company currencies · 10 currencies kept separate/);
  assert.match(bar, /5 of 6 companies reporting · Invoice lines · 3 currencies/);
  assert.match(bar, /1 company has missing data/);
  assert.match(bar, /Review coverage/);
  assert.match(bar, /Group EUR \(not on this page\)/);
  assert.match(bar, /Group EUR is not shown on this page; amounts stay in each company&#x27;s own currency and are never converted or combined\./);
  assert.doesNotMatch(bar, /unavailable|no approved/i);
  assert.match(bar, /No companies selected/);
  assert.match(bar, /Select at least one company to apply/);
  const optionsCount = (bar.match(/Group EUR \(not on this page\)/g) || []).length;
  assert.equal(optionsCount, 1);
});

test('primitive hooks are declared before early returns (stable hook order)', () => {
  const source = readFileSync(path.join(projectRoot, 'app/dashboard/company-first/primitives.jsx'), 'utf8');
  for (const fn of ['StatePanel', 'KpiWidget', 'FinancialTable']) {
    const start = source.indexOf(`export function ${fn}(`);
    assert.ok(start >= 0, `missing ${fn}`);
    const rest = source.slice(start + 1);
    const nextBoundary = rest.search(/\n(?:export function |function |const [A-Z_]+)/);
    const body = source.slice(start, nextBoundary >= 0 ? start + 1 + nextBoundary : source.length);
    const boundaries = [
      body.search(/\n\s*if\s*\(/),
      body.search(/\n\s*return\s*\(/),
    ].filter((index) => index >= 0);
    assert.ok(boundaries.length > 0, `${fn} should have a branch or return`);
    const firstBoundary = Math.min(...boundaries);
    for (const hook of ['useId()', 'useState(', 'useRef(', 'useEffect(', 'useSettledAnnouncement(']) {
      const position = body.indexOf(hook);
      if (position >= 0) {
        assert.ok(position < firstBoundary, `${fn} calls ${hook} after an early branch/return`);
      }
    }
    if (fn === 'FinancialTable') {
      const tableIdPosition = body.indexOf('useId()');
      const tableBranchPosition = body.indexOf('if (!readyish)');
      assert.ok(tableIdPosition >= 0 && tableBranchPosition >= 0);
      assert.ok(tableIdPosition < tableBranchPosition, 'FinancialTable must call useId before the non-ready branch');
    }
  }
});

test('synthetic example fixtures are internally consistent and clearly demo-only', () => {
  const composition = compositionGuard(EXAMPLE_COMPOSITION_MODEL);
  assert.equal(composition.ok, true);
  assert.equal(composition.segments[0].shareLabel, '77.0');
  assert.equal(composition.segments[1].shareLabel, '23.0');
  assert.equal(composition.excluded.length, 1);
  assert.equal(comparisonGuard(EXAMPLE_AGEING_MODEL.buckets, { kind: 'money', iso: EXAMPLE_AGEING_MODEL.iso }).ok, true);
  assert.equal(comparisonGuard(EXAMPLE_COMPARISON_MODEL.rows, { kind: EXAMPLE_COMPARISON_MODEL.kind }).ok, true);
  const trend = trendGeometry(EXAMPLE_TREND_MODEL.rows);
  assert.equal(trend.points.some((point) => !point.hasValue), true);
  assert.equal(trend.points.some((point) => point.zero), true);
  assert.equal(trend.points.some((point) => point.negative), true);
  assert.equal(EXAMPLE_COMPANY_ROWS.length, 3);
  assert.equal(EXAMPLE_COMPANY_ROWS[2].published, false);
  assert.equal(scopeSummaryLabel(EXAMPLE_FILTER_APPLIED.companies), 'All authorised companies');
  assert.equal(draftValid(EXAMPLE_FILTER_DRAFT), true, 'example draft has a valid multi-company selection');
  assert.equal(draftValid({ companies: [] }), false, 'empty draft stays invalid');
  assert.equal(EXAMPLE_KPI_CELL.state, 'partial');
  assert.equal(EXAMPLE_PANELS.every((panel) => panel.schema === 1), true);
  assert.deepEqual(
    EXAMPLE_PANELS.map((panel) => panel.kind).sort(),
    ['ageing', 'comparison', 'composition', 'kpi', 'table', 'trend'],
  );
  // Fixture rows use only permittedName and explicit authorised flagClass.
  for (const row of EXAMPLE_COMPANY_ROWS) {
    assert.equal(permittedCompanyName(row), row.permittedName);
    assert.equal(authorisedFlagClass(row), row.flagClass ?? '');
  }
  // KPI fixture carries only a permitted name, never an unvetted `name`.
  assert.equal(EXAMPLE_KPI_PROPS.company.permittedName, 'Synthetic Beta Ltd');
  assert.equal(permittedCompanyName(EXAMPLE_KPI_PROPS.company), 'Synthetic Beta Ltd');
  assert.equal(Object.prototype.hasOwnProperty.call(EXAMPLE_KPI_PROPS.company, 'name'), false);
  // Every example panel's data is a plain presentation-props object.
  for (const panel of EXAMPLE_PANELS) {
    assert.equal(typeof panel.data, 'object');
    assert.notEqual(panel.data, null);
    assert.equal(Array.isArray(panel.data), false);
  }
});

test('charts render synthetic fixtures and guard unsupported slices and mixed ISOs', () => {
  const trend = render(h(primitives.TrendChart, {
    model: fixtures.EXAMPLE_TREND_MODEL,
    selectedKey: '2025-07',
    onDrill: () => {},
    formatValue: fmt,
  }));
  assert.match(trend, /cf-point/);
  assert.match(trend, /View exact chart data/);
  assert.match(trend, /No data \(gap\)/);
  assert.match(trend, /Reset/);
  assert.match(trend, /Open period/);

  const single = render(h(primitives.TrendChart, {
    model: {
      state: 'ready',
      meta: { metric: 'Invoiced', unit: 'EUR', population: 'Synthetic', period: 'Jan 2025', coverage: 'Single period' },
      rows: [{ key: 'jan', label: 'Jan', value: '12.50', iso: 'EUR' }],
    },
    formatValue: fmt,
    formatExact: fmt,
  }));
  assert.match(single, /Single period/);
  assert.match(single, /FMT\(12\.50\)/);
  assert.match(single, /View exact chart data/);

  const composition = render(h(primitives.CompositionChart, {
    model: fixtures.EXAMPLE_COMPOSITION_MODEL,
    onSelect: () => {},
  }));
  assert.match(composition, /Denominator: 6,430 synthetic invoice lines/);
  assert.match(composition, /Unresolved origin/);
  assert.match(composition, /PO linked/);
  assert.match(composition, /77\.0%/);
  assert.match(composition, /View composition data/);

  const unsupportedComposition = render(h(primitives.CompositionChart, {
    model: { ...fixtures.EXAMPLE_COMPOSITION_MODEL, originSupported: false },
  }));
  assert.match(unsupportedComposition, /Not supported/);

  const ageing = render(h(primitives.AgeingChart, {
    model: fixtures.EXAMPLE_AGEING_MODEL,
    formatValue: fmt,
  }));
  assert.match(ageing, /Unknown bucket/);
  assert.match(ageing, /No data/);
  assert.match(ageing, /Credits \(synthetic\)/);
  assert.match(ageing, /View ageing data/);

  const comparison = render(h(primitives.ComparisonChart, {
    model: fixtures.EXAMPLE_COMPARISON_MODEL,
  }));
  assert.match(comparison, /Synthetic Beta Ltd/);
  assert.match(comparison, /View comparison data/);

  const mixed = render(h(primitives.ComparisonChart, {
    model: {
      state: 'ready',
      title: 'Mixed synthetic comparison',
      meta: { metric: 'PO value', unit: 'currency', population: 'Synthetic', period: 'FY 2025', coverage: 'Synthetic' },
      kind: 'money',
      iso: 'EUR',
      rows: [
        { key: 'a', label: 'A', value: '10.00', iso: 'EUR' },
        { key: 'b', label: 'B', value: '20.00', iso: 'GBP' },
      ],
    },
  }));
  assert.match(mixed, /Not supported/);
  assert.match(mixed, /one ISO currency/);
});

test('CompanyHierarchy renders expandable rows, coverage, search count, procurement columns and flag/name gating', () => {
  const expanded = new Set(['SY01', 'SY02', 'SY03']);
  const table = render(h(primitives.CompanyHierarchy, {
    rows: fixtures.EXAMPLE_COMPANY_ROWS,
    expanded,
    periodLabel: 'FY 2025',
    onFocus: () => {},
    onDrill: () => {},
  }));
  assert.match(table, /aria-expanded="true"/);
  assert.match(table, /id="cf-detail-SY01"/);
  assert.match(table, /cf-detail-SY03/);
  assert.match(table, /No publication for SY03/);
  assert.match(table, /Focus chart/);
  assert.match(table, /View report/);
  assert.match(table, /Collapse all \(3\)/);
  assert.match(table, /Coverage/);
  assert.match(table, /cf-flag-ie/);
  assert.match(table, /Synthetic Alpha Ltd/);

  const filtered = render(h(primitives.CompanyHierarchy, {
    rows: fixtures.EXAMPLE_COMPANY_ROWS,
    query: 'gamma',
    mode: 'procurement',
  }));
  assert.match(filtered, /Expand all \(1\)/);
  assert.match(filtered, /Synthetic Gamma Ltd/);
  assert.doesNotMatch(filtered, /Synthetic Alpha Ltd/);
  assert.match(filtered, /PO count/);

  const isoOnlyFlag = render(h(primitives.CompanyHierarchy, {
    rows: [{
      code: 'IE01', permittedName: 'No Flag Synthetic', iso: 'IE', country: 'IE', flag: 'cf-flag-ie',
      cells: { invoiced: { state: 'ready', value: '1.00', iso: 'EUR' } },
    }],
    mode: 'finance',
  }));
  assert.doesNotMatch(isoOnlyFlag, /cf-flag-ie/);
  assert.match(isoOnlyFlag, /No Flag Synthetic/);

  const unvettedName = render(h(primitives.CompanyHierarchy, {
    rows: [{
      code: 'IE02', name: 'Unvetted Secret', iso: 'EUR',
      cells: { invoiced: { state: 'ready', value: '1.00', iso: 'EUR' } },
    }],
    mode: 'finance',
  }));
  assert.doesNotMatch(unvettedName, /Unvetted Secret/);
  assert.match(unvettedName, /IE02/);
});

test('PanelRenderer rejects unknown schema, denied access and unsupported slices', () => {
  const unknown = render(h(primitives.PanelRenderer, { panel: { schema: 2, kind: 'trend' } }));
  assert.match(unknown, /Unknown panel schema/);
  const denied = render(h(primitives.PanelRenderer, { panel: { schema: 1, kind: 'trend', denied: true } }));
  assert.match(denied, /Access denied/);
  const unsupported = render(h(primitives.PanelRenderer, {
    panel: { schema: 1, kind: 'trend', supported: false, reason: 'Synthetic unsupported slice' },
  }));
  assert.match(unsupported, /Synthetic unsupported slice/);
});

test('resolvePanelRenderer and panelGate share every rejection and valid resolution', () => {
  const rejections = [
    [null, 'unsupported'],
    ['not-an-object', 'unsupported'],
    [{}, 'unsupported'],
    [{ schema: 2, kind: 'trend' }, 'unsupported'],
    [{ schema: 1, kind: 'trend', access: false }, 'denied'],
    [{ schema: 1, kind: 'trend', denied: true }, 'denied'],
    [{ schema: 1, kind: 'unknown' }, 'unsupported'],
    [{ schema: 1, kind: 'toString' }, 'unsupported'],
    [{ schema: 1, kind: 'trend', compatible: false }, 'unsupported'],
    [{ schema: 1, kind: 'trend', sliceSupported: false }, 'unsupported'],
    [{ schema: 1, kind: 'trend', supported: false }, 'unsupported'],
  ];
  for (const [panel, expectedState] of rejections) {
    assert.equal(primitives.resolvePanelRenderer(panel), null);
    const gate = primitives.panelGate(panel);
    assert.equal(gate.ok, false);
    assert.equal(gate.state, expectedState);
    const html = render(h(primitives.PanelRenderer, { panel }));
    assert.match(html, expectedState === 'denied' ? /Access denied/ : /Not supported|Unknown panel schema/);
  }
  const valid = [
    ['table', primitives.CompanyHierarchy],
    ['trend', primitives.TrendChart],
    ['composition', primitives.CompositionChart],
    ['ageing', primitives.AgeingChart],
    ['comparison', primitives.ComparisonChart],
    ['kpi', primitives.KpiWidget],
  ];
  for (const [kind, component] of valid) {
    const panel = { schema: 1, kind };
    assert.equal(primitives.resolvePanelRenderer(panel), component);
    assert.equal(primitives.panelGate(panel).ok, true);
    assert.equal(primitives.PANEL_RENDERERS[kind], component);
  }
  assert.equal(primitives.panelGate({ schema: 1, kind: 'trend', supported: false, reason: 'Exact reason' }).reason, 'Exact reason');
  assert.equal(primitives.panelGate({ schema: 1, kind: 'trend', compatible: false, reason: 'Exact compat' }).reason, 'Exact compat');
});

test('PanelRenderer passes panel.data as props and renders every example panel', () => {
  const expectations = {
    'cf-example-trend': [/Invoice trend/, /View exact chart data/, /cf-point/],
    'cf-example-composition': [/Invoice mix/, /Denominator: 6,430 synthetic invoice lines/, /PO linked/],
    'cf-example-ageing': [/Commitment ageing/, /Unknown bucket/, /View ageing data/],
    'cf-example-comparison': [/Synthetic Beta Ltd/, /View comparison data/],
    'cf-example-table': [/Company breakdown/, /Synthetic Alpha Ltd/, /<table/, /Coverage/],
    'cf-example-kpi': [/Invoiced \(synthetic\)/, /6513502\.44/, /Partial data/, /Synthetic Beta Ltd/],
  };
  for (const panel of fixtures.EXAMPLE_PANELS) {
    const html = render(h(primitives.PanelRenderer, { panel }));
    for (const pattern of expectations[panel.id]) {
      assert.match(html, pattern, `${panel.id} should render its panel.data through ${panel.kind}`);
    }
  }
  // Explicit props override panel.data without mutating frozen config.
  const trendPanel = fixtures.EXAMPLE_PANELS.find((panel) => panel.kind === 'trend');
  const overridden = render(h(primitives.PanelRenderer, { panel: trendPanel, formatValue: fmt, formatExact: fmt }));
  assert.match(overridden, /FMT\(/);
  assert.equal(trendPanel.data.model.title, 'Invoice trend');

  // Invalid or non-plain data is rejected visibly, never eval'd or spread.
  for (const badData of ['https://example.invalid', [], 42, new Map()]) {
    const invalid = render(h(primitives.PanelRenderer, {
      panel: { schema: 1, kind: 'trend', data: badData },
    }));
    assert.match(invalid, /Panel data is not a valid presentation object/);
  }
  assert.deepEqual(primitives.readPanelData({ schema: 1, kind: 'trend' }), {});
  assert.deepEqual(primitives.readPanelData({ schema: 1, kind: 'trend', data: { model: {} } }), { model: {} });
  assert.equal(primitives.readPanelData({ schema: 1, kind: 'trend', data: 'text' }), null);
  assert.equal(primitives.readPanelData({ schema: 1, kind: 'trend', data: { constructor: 'x' } }), null);
});

test('formatterIso avoids duplicate ISO codes, handles structured results and mixed contexts', () => {
  assert.equal(formattedWithIso('4,307,094.84', 'EUR'), '4,307,094.84 EUR');
  assert.equal(formattedWithIso('EUR 4,307,094.84', 'EUR'), 'EUR 4,307,094.84');
  assert.equal(formattedWithIso('4,307,094.84 EUR', 'eur'), '4,307,094.84 EUR');
  assert.equal(formattedWithIso({ text: '€4,307,094.84', isoIncluded: true }, 'EUR'), '€4,307,094.84');
  assert.equal(formattedWithIso({ text: '4,307,094.84', isoIncluded: false }, 'EUR'), '4,307,094.84 EUR');
  assert.equal(formattedWithIso('4,307,094.84', 'EUR', { isoIncluded: true }), '4,307,094.84');
  assert.equal(formattedWithIso('4,307,094.84', 'EUR', { isoIncluded: false }), '4,307,094.84 EUR');
  assert.equal(formattedWithIso('EURO 4,307,094.84', 'EUR'), 'EURO 4,307,094.84 EUR');
  assert.equal(formattedWithIso('USD 4,307,094.84', 'EUR'), 'USD 4,307,094.84 EUR');
  assert.equal(formattedWithIso('4,307,094.84', ''), '4,307,094.84');
  assert.equal(formattedWithIso('', 'EUR'), 'EUR');
  const shown = formatterIso('EUR 10.00', 'eur');
  assert.equal(shown.isoIncluded, true);
  assert.equal(shown.display, 'EUR 10.00');
  const raw = formatterIso('10.00', 'EUR');
  assert.equal(raw.isoIncluded, false);
  assert.equal(raw.iso, 'EUR');
  assert.equal(raw.display, '10.00 EUR');
  assert.deepEqual(formatterResult({ text: '10.00', isoIncluded: true }), { text: '10.00', isoIncluded: true });
  assert.deepEqual(formatterResult('10.00'), { text: '10.00', isoIncluded: undefined });
  assert.equal(rovingTabIndex('a', 'a'), 0);
  assert.equal(rovingTabIndex('b', 'a'), -1);
  assert.equal(rovingTabIndex('a', null), -1);
});

test('TrendChart uses one roving point tab stop and avoids duplicate ISO in single-period text', () => {
  const pointTags = (html) => html.match(/<button[^>]*data-cf-point="true"[^>]*>/g) || [];
  const line = render(h(primitives.TrendChart, { model: fixtures.EXAMPLE_TREND_MODEL }));
  const linePoints = pointTags(line);
  assert.ok(linePoints.length > 1);
  assert.equal(linePoints.filter((tag) => /tabindex="0"/.test(tag)).length, 1);
  assert.equal(linePoints.filter((tag) => /tabindex="-1"/.test(tag)).length, linePoints.length - 1);

  const selected = render(h(primitives.TrendChart, {
    model: fixtures.EXAMPLE_TREND_MODEL,
    selectedKey: '2025-07',
  }));
  const selectedPoints = pointTags(selected);
  const tabStop = selectedPoints.filter((tag) => /tabindex="0"/.test(tag));
  assert.equal(tabStop.length, 1);
  assert.match(tabStop[0], /aria-pressed="true"/);
  assert.equal(selectedPoints.filter((tag) => /tabindex="-1"/.test(tag)).length, selectedPoints.length - 1);

  const bars = render(h(primitives.TrendChart, {
    model: { ...fixtures.EXAMPLE_TREND_MODEL, mode: 'bars' },
  }));
  const barPoints = pointTags(bars);
  assert.ok(barPoints.length > 1);
  assert.equal(barPoints.filter((tag) => /tabindex="0"/.test(tag)).length, 1);
  assert.equal(barPoints.filter((tag) => /tabindex="-1"/.test(tag)).length, barPoints.length - 1);

  const singleModel = {
    state: 'ready',
    meta: { metric: 'Invoiced', unit: 'EUR', population: 'Synthetic', period: 'Jan 2025', coverage: 'Single period' },
    rows: [{ key: 'jan', label: 'Jan', value: '12.50', iso: 'EUR' }],
  };
  const isoFormatter = (value, meta) => `${meta.iso} ${value}`;
  const isoRendered = render(h(primitives.TrendChart, {
    model: singleModel,
    formatExact: isoFormatter,
    formatValue: fmt,
  }));
  assert.match(isoRendered, /EUR 12\.50/);
  assert.doesNotMatch(isoRendered, /EUR 12\.50 EUR/);
  const rawRendered = render(h(primitives.TrendChart, {
    model: singleModel,
    formatExact: (value) => `EX(${value})`,
    formatValue: fmt,
  }));
  assert.match(rawRendered, /EX\(12\.50\) EUR/);
  assert.doesNotMatch(rawRendered, /EX\(12\.50\) EUR EUR/);
});

test('CompanyHierarchy formats detail ISO once and supports trendRenderer/detailRenderer', () => {
  const baseRow = fixtures.EXAMPLE_COMPANY_ROWS[0];
  const withDetail = {
    ...baseRow,
    detail: { ...baseRow.detail, trendModel: fixtures.EXAMPLE_TREND_MODEL },
  };
  const isoFormatter = (value, meta) => `${meta.iso} ${value}`;
  const isoHtml = render(h(primitives.CompanyHierarchy, {
    rows: [withDetail],
    expanded: new Set(['SY01']),
    formatValue: isoFormatter,
    formatExact: isoFormatter,
  }));
  assert.match(isoHtml, /EUR 4307094\.84/);
  assert.doesNotMatch(isoHtml, /EUR 4307094\.84 EUR/);
  assert.match(isoHtml, /EUR 3300000\.00/);
  assert.doesNotMatch(isoHtml, /EUR 3300000\.00 EUR/);

  const rawHtml = render(h(primitives.CompanyHierarchy, {
    rows: [withDetail],
    expanded: new Set(['SY01']),
    formatValue: (value) => `V(${value})`,
    formatExact: (value) => `EX(${value})`,
  }));
  assert.match(rawHtml, /EX\(4307094\.84\) EUR/);
  assert.match(rawHtml, /EX\(3300000\.00\) EUR/);
  assert.doesNotMatch(rawHtml, /EUR EUR/);

  // Supplied trendRenderer embeds a compact TrendChart in the detail.
  const withTrend = render(h(primitives.CompanyHierarchy, {
    rows: [withDetail],
    expanded: new Set(['SY01']),
    trendRenderer: (model) => h(primitives.TrendChart, { model, formatValue: fmt, formatExact: fmt }),
  }));
  assert.match(withTrend, /cf-detail-trend/);
  assert.match(withTrend, /aria-label="Trend for SY01 Synthetic Alpha Ltd"/);
  assert.match(withTrend, /View exact chart data/);

  // Default without renderer stays the supplied KPI summary, no invented trend.
  const noTrend = render(h(primitives.CompanyHierarchy, {
    rows: [withDetail],
    expanded: new Set(['SY01']),
  }));
  assert.doesNotMatch(noTrend, /cf-detail-trend/);
  assert.match(noTrend, /Invoiced in EUR/);

  // detailRenderer replaces the default detail and receives helpers.
  const custom = render(h(primitives.CompanyHierarchy, {
    rows: [baseRow],
    expanded: new Set(['SY01']),
    detailRenderer: (row, helpers) => h('p', { 'data-cf': 'custom-detail' }, `Custom ${row.code} ${typeof helpers.trendRenderer}`),
  }));
  assert.match(custom, /data-cf="custom-detail"/);
  assert.match(custom, /Custom SY01 undefined/);
});

test('CompositionChart excluded list handles structured formatter results and ISO once', () => {
  const baseModel = { ...fixtures.EXAMPLE_COMPOSITION_MODEL, iso: 'EUR' };
  const withIso = render(h(primitives.CompositionChart, {
    model: baseModel,
    formatValue: (value) => ({ text: `EUR ${value}`, isoIncluded: true }),
    formatExact: (value) => ({ text: `EUR ${value}`, isoIncluded: true }),
  }));
  assert.match(withIso, /Unresolved origin:(?:<!-- -->|\s)*EUR 40/);
  assert.doesNotMatch(withIso, /EUR 40 EUR/);
  assert.doesNotMatch(withIso, /\[object Object\]/);

  const addsIso = render(h(primitives.CompositionChart, {
    model: baseModel,
    formatValue: (value) => ({ text: `${value}`, isoIncluded: false }),
    formatExact: (value) => ({ text: `${value}`, isoIncluded: false }),
  }));
  assert.match(addsIso, /Unresolved origin:(?:<!-- -->|\s)*40 EUR/);
  assert.doesNotMatch(addsIso, /40 EUR EUR/);
  assert.doesNotMatch(addsIso, /\[object Object\]/);
});

test('public index exports panelGate and readPanelData for integration', () => {
  const index = primitives.publicIndex;
  assert.equal(typeof index.panelGate, 'function');
  assert.equal(typeof index.readPanelData, 'function');
  assert.equal(index.panelGate, primitives.panelGate);
  assert.equal(index.readPanelData, primitives.readPanelData);
  assert.equal(index.resolvePanelRenderer, primitives.resolvePanelRenderer);
  assert.equal(index.PANEL_SCHEMA, 1);
  assert.equal(index.CompanyHierarchy, primitives.CompanyHierarchy);
  assert.equal(index.TrendChart, primitives.TrendChart);
  assert.equal(index.CompositionChart, primitives.CompositionChart);
  assert.equal(index.AgeingChart, primitives.AgeingChart);
  assert.equal(index.ComparisonChart, primitives.ComparisonChart);
  assert.equal(index.KpiWidget, primitives.KpiWidget);
  assert.equal(index.resolvePanelRenderer({ schema: 1, kind: 'trend', supported: false }), null);
  assert.equal(index.panelGate({ schema: 1, kind: 'trend', supported: false }).ok, false);
  assert.equal(index.readPanelData({ schema: 1, kind: 'trend', data: { model: { state: 'ready' } } }).model.state, 'ready');
});
