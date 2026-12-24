// Company First formatting, coverage, conservation, export disclosure and page
// wiring tests for the Allocation report (18th report). Pure logic is imported
// directly; JSX and CSS are checked as source text like the existing
// allocation-page tests. All values are synthetic exact decimal strings.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { NUMBER_FORMAT_DEFAULTS } from '../app/dashboard/number-format.js';
import {
  COVERAGE_COLUMNS, EXPORT_ENTITIES, GROUP_COLUMNS, LINE_COLUMNS,
  allocationConservationNote, allocationCoverageInfo, companyScopeText, conservationSummary,
  exportDisclosure, exportFileName, formatAllocationAmount, formatAllocationCount,
  formatAllocationIdentifier, presentAllocationCell, resolveNumberPreferences,
} from '../app/dashboard/pages/allocation/logic.js';
import styles from '../app/dashboard/pages/allocation/styles.js';

const source = readFileSync(new URL('../app/dashboard/pages/allocation/index.jsx', import.meta.url), 'utf8');
const logicSource = readFileSync(new URL('../app/dashboard/pages/allocation/logic.js', import.meta.url), 'utf8');

const amountColumn = (key) => GROUP_COLUMNS.find((column) => column.key === key);
const lineColumn = (key) => LINE_COLUMNS.find((column) => column.key === key);
const coverageColumn = (key) => COVERAGE_COLUMNS.find((column) => column.key === key);

test('allocated amounts use the shared exact formatter with ISO, precision, negatives, zero and residuals preserved', () => {
  const row = {
    company_code: 'IE01', basis: 'DOCUMENT', currency: 'EUR', category: 'PO',
    source_total: '4307094.84', allocated_total: '-155245.800000',
  };
  const positive = presentAllocationCell(amountColumn('source_total'), row, NUMBER_FORMAT_DEFAULTS);
  assert.equal(positive.ok, true);
  assert.equal(positive.text, 'EUR 4,307,094.84');
  assert.equal(positive.sourceValue, '4307094.84');
  assert.equal(positive.title, 'Exact source value: EUR 4307094.84');
  assert.equal(positive.isZero, false);
  assert.equal(positive.negative, false);

  const negative = presentAllocationCell(amountColumn('allocated_total'), row, NUMBER_FORMAT_DEFAULTS);
  assert.equal(negative.text, 'EUR (155,245.80)');
  assert.equal(negative.negative, true);
  assert.equal(negative.status, 'ok');
  assert.equal(negative.sourceValue, '-155245.800000');
  assert.equal(negative.exactText, 'EUR (155,245.800000)');
  assert.equal(negative.hiddenExact, '(exact EUR (155,245.800000))');
  assert.equal(negative.title, 'Exact source value: EUR -155245.800000');

  const zero = presentAllocationCell(amountColumn('allocated_total'), {
    ...row, allocated_total: '0.000000000',
  });
  assert.equal(zero.text, 'EUR 0.00');
  assert.equal(zero.status, 'zero');
  assert.equal(zero.isZero, true);
  assert.equal(zero.negative, false);
  assert.equal(zero.hiddenExact, '(exact EUR 0.000000000)');

  const carry = presentAllocationCell(amountColumn('source_total'), { ...row, source_total: '999.999' });
  assert.equal(carry.text, 'EUR 1,000.00');
  assert.equal(carry.hiddenExact, '(exact EUR 999.999)');

  const huge = presentAllocationCell(amountColumn('source_total'), {
    ...row, source_total: '9007199254740993.01',
  });
  assert.equal(huge.text, 'EUR 9,007,199,254,740,993.01');
  assert.equal(huge.sourceValue, '9007199254740993.01');

  const tiny = presentAllocationCell(amountColumn('source_total'), { ...row, source_total: '0.004' });
  assert.equal(tiny.text, 'EUR 0.00');
  assert.equal(tiny.isZero, false);
  assert.equal(tiny.roundedToZero, true);
  assert.equal(tiny.residualNonZero, true);
  assert.equal(tiny.hiddenExact, '(exact EUR 0.004)');
});

test('amount display follows numberPreferences without changing source strings and keeps ISO truthful', () => {
  const row = {
    company_code: 'IE01', basis: 'DOCUMENT', currency: 'EUR',
    source_total: '1234567.89', allocated_total: '-155245.8',
  };
  const point = { ...NUMBER_FORMAT_DEFAULTS, grouping: 'point' };
  assert.equal(presentAllocationCell(amountColumn('source_total'), row, point).text, 'EUR 1.234.567,89');
  assert.equal(presentAllocationCell(amountColumn('source_total'), row, {
    ...NUMBER_FORMAT_DEFAULTS, grouping: 'indian',
  }).text, 'EUR 12,34,567.89');
  const indian = presentAllocationCell(amountColumn('source_total'), row, {
    ...NUMBER_FORMAT_DEFAULTS, grouping: 'indian',
  });
  assert.equal(indian.sourceValue, '1234567.89');

  const compact = presentAllocationCell(amountColumn('source_total'), {
    ...row, source_total: '4307094.84',
  }, { ...NUMBER_FORMAT_DEFAULTS, display: 'compact' });
  assert.equal(compact.text, 'EUR 4.31M');
  assert.equal(compact.compactApplied, true);
  assert.equal(compact.hiddenExact, '(exact EUR 4,307,094.84)');

  const minus = presentAllocationCell(amountColumn('allocated_total'), row, {
    ...NUMBER_FORMAT_DEFAULTS, negativeStyle: 'minus',
  });
  assert.equal(minus.text, '-EUR 155,245.80');

  const noIso = presentAllocationCell(amountColumn('source_total'), {
    ...row, currency: null, source_total: '1234.5',
  });
  assert.equal(noIso.text, '1,234.50', 'no ISO is guessed when the service returns no currency');
  assert.equal(noIso.iso, null);
  assert.match(noIso.title, /Exact source value: 1234\.5$/);
});

test('BHD and JPY keep their ISO and support default, currency and original precision', () => {
  const bhd = { company_code: 'S002', basis: 'DOCUMENT', currency: 'BHD', source_total: '2.000000000' };
  const bhdDefault = presentAllocationCell(amountColumn('source_total'), bhd, NUMBER_FORMAT_DEFAULTS);
  assert.equal(bhdDefault.text, 'BHD 2.00');
  assert.equal(bhdDefault.hiddenExact, '(exact BHD 2.000000000)');
  assert.equal(presentAllocationCell(amountColumn('source_total'), bhd, {
    ...NUMBER_FORMAT_DEFAULTS, decimalPlaces: 'currency',
  }).text, 'BHD 2.000');
  assert.equal(presentAllocationCell(amountColumn('source_total'), bhd, {
    ...NUMBER_FORMAT_DEFAULTS, decimalPlaces: 'original',
  }).text, 'BHD 2.000000000');

  const jpy = { company_code: 'S001', basis: 'LOCAL', currency: 'JPY', source_total: '10' };
  assert.equal(presentAllocationCell(amountColumn('source_total'), jpy, NUMBER_FORMAT_DEFAULTS).text, 'JPY 10.00');
  assert.equal(presentAllocationCell(amountColumn('source_total'), jpy, {
    ...NUMBER_FORMAT_DEFAULTS, decimalPlaces: 'currency',
  }).text, 'JPY 10');
  assert.equal(presentAllocationCell(amountColumn('source_total'), jpy, {
    ...NUMBER_FORMAT_DEFAULTS, decimalPlaces: 'original',
  }).text, 'JPY 10');
});

test('counts stay whole integers and invalid or missing values never become zero', () => {
  const countColumn = coverageColumn('source_line_count');
  assert.equal(presentAllocationCell(countColumn, { source_line_count: 100100 }).text, '100,100');
  assert.equal(presentAllocationCell(countColumn, { source_line_count: '1000' }).text, '1,000');
  assert.equal(presentAllocationCell(countColumn, { source_line_count: 0 }).text, '0');
  assert.equal(presentAllocationCell(countColumn, { source_line_count: 0 }).status, 'zero');
  assert.equal(presentAllocationCell(countColumn, { source_line_count: -2 }).text, '-2');
  for (const bad of ['1.5', 1.5, null, undefined, '', 'abc']) {
    const cell = presentAllocationCell(countColumn, { source_line_count: bad });
    assert.equal(cell.ok, false, String(bad));
    assert.equal(cell.text, '—', String(bad));
    assert.equal(cell.isZero, false, String(bad));
  }
  assert.deepEqual(formatAllocationCount(0), formatAllocationCount('0'));
});

test('company, document, line, account-line and assignment keys stay verbatim without grouping', () => {
  const longKey = '4500000001234567890123456789012345678901';
  const row = {
    company_code: 'IE01', document_key: longKey, line_key: '00010', account_line: '001',
    gl_account: '0000600000', cost_center: 'CC1000', wbs_element: '',
  };
  assert.equal(presentAllocationCell(lineColumn('company_code'), row).text, 'IE01');
  assert.equal(presentAllocationCell(lineColumn('company_code'), row).kind, 'companyKey');
  assert.equal(presentAllocationCell(lineColumn('document_key'), row).text, longKey);
  assert.equal(presentAllocationCell(lineColumn('line_key'), row).text, '00010');
  assert.equal(presentAllocationCell(lineColumn('account_line'), row).text, '001');
  assert.equal(presentAllocationCell(lineColumn('gl_account'), row).text, '0000600000');
  assert.equal(presentAllocationCell(lineColumn('cost_center'), row).text, 'CC1000');
  const blank = presentAllocationCell(lineColumn('wbs_element'), row);
  assert.equal(blank.text, '—');
  assert.equal(blank.ok, false);
  assert.equal(presentAllocationCell(lineColumn('line_key'), { line_key: '10' }).kind, 'identifier');
  assert.equal(formatAllocationIdentifier('00010').text, '00010');
});

test('conservation check reports exact source vs allocated equality without inventing amounts', () => {
  const rows = [
    { source_total: '2.000', allocated_total: '2.000000000' },
    { source_total: '1.110000000', allocated_total: '1.100000000' },
    { source_total: 'bad', allocated_total: '1.000' },
  ];
  assert.deepEqual(conservationSummary(rows), {
    checked: 3, conserved: 1, differing: 1, invalid: 1, ok: false,
  });
  assert.deepEqual(conservationSummary([
    { source_total: '0.000000000', allocated_total: '0.000000000' },
    { source_total: '-155245.800000', allocated_total: '-155245.8' },
  ]), { checked: 2, conserved: 2, differing: 0, invalid: 0, ok: true });
  const okNote = allocationConservationNote([
    { source_total: '160.000000', allocated_total: '160.000000' },
  ], 'loaded groups');
  assert.match(okNote, /the single row has source_total equal to allocated_total as exact decimals/);
  assert.match(allocationConservationNote([
    { source_total: '160.000000', allocated_total: '160.000000' },
    { source_total: '2.000000000', allocated_total: '2.000' },
  ], 'loaded groups'), /all 2 rows have source_total equal to allocated_total as exact decimals/);
  const badNote = allocationConservationNote(rows, 'loaded groups');
  assert.match(badNote, /1 of 3 conserve source_total equal to allocated_total/);
  assert.match(badNote, /1 differ and 1 is not exact decimal strings/);
  assert.match(badNote, /Neither amount is guessed or replaced here/);
  assert.doesNotMatch(badNote, /1\.11|1\.10/);
  assert.match(allocationConservationNote([], 'summary totals'), /no rows were loaded/);
});

test('coverage info lists published and not-published companies without turning missing into zero', () => {
  const summary = { version: 9, not_published: ['IE02'], readiness: 'ready' };
  const coverage = [
    { version: 9, company_code: 'IE01', source_line_count: 1001, account_row_count: 2 },
  ];
  const info = allocationCoverageInfo(summary, coverage, NUMBER_FORMAT_DEFAULTS);
  assert.equal(info.reporting, 1);
  assert.equal(info.total, 2);
  assert.deepEqual(info.items.map((item) => [item.code, item.state]), [
    ['IE01', 'ready'], ['IE02', 'unpublished'],
  ]);
  assert.match(info.items[0].detail, /Source lines 1,001 · Account rows 2/);
  assert.match(info.items[1].detail, /not an empty result and not zero/);
  assert.match(info.note, /not empty and not zero/);
  assert.equal(allocationCoverageInfo({ not_published: [] }, []), null);
});

test('export disclosure names the real entity, scope, version, cap, precision and file name', () => {
  assert.deepEqual(EXPORT_ENTITIES.map((item) => item.entity), ['Coverage', 'Groups', 'Lines']);
  const groups = exportDisclosure({
    entity: 'Groups', format: 'xlsx', companies: 'IE01,AE01', version: 8,
  });
  assert.equal(groups.fileName, 'jod_allocation-groups_v8.xlsx');
  assert.equal(groups.entityLabel, 'Groups');
  assert.equal(groups.formatLabel, 'Excel');
  assert.equal(groups.scope, 'IE01, AE01');
  assert.equal(groups.version, '8');
  assert.equal(groups.capText, '5,000');
  assert.match(groups.precision, /Exact published decimal strings/);
  const lines = exportDisclosure({
    entity: 'Lines', format: 'csv', companies: 'all', version: 12,
  });
  assert.equal(lines.fileName, 'jod_allocation-lines_v12.csv');
  assert.equal(lines.capText, '500,000', 'AUD-06: a CSV file takes more rows than a workbook');
  assert.equal(lines.entityLabel, 'Share lines');
  assert.equal(lines.scope, 'All companies I can access');
  assert.equal(exportFileName('Coverage', 3, 'csv'), 'jod_allocation-coverage_v3.csv');
  assert.equal(companyScopeText(''), 'No company selected');
});

test('number preferences default to the shared defaults and keep only approved fields', () => {
  assert.deepEqual(resolveNumberPreferences(), { ...NUMBER_FORMAT_DEFAULTS });
  const prefs = resolveNumberPreferences({
    grouping: 'point', decimalPlaces: 'currency', display: 'exact', extra: 'ignored',
  });
  assert.equal(prefs.grouping, 'point');
  assert.equal(prefs.decimalPlaces, 'currency');
  assert.equal(Object.hasOwn(prefs, 'extra'), false);
  assert.equal(formatAllocationAmount('4307094.84', {
    iso: 'EUR', preferences: { grouping: 'point' },
  }).text, 'EUR 4.307.094,84');
});

test('Allocation page adopts the shared formatter, export disclosure dialog, route tabs and scoped styles', () => {
  assert.match(source, /numberPreferences/);
  assert.match(source, /resolveNumberPreferences\(numberPreferences\)/);
  assert.match(source, /import \{[\s\S]*presentAllocationCell[\s\S]*\} from '\.\/logic\.js';/);
  assert.match(logicSource, /from '\.\.\/\.\.\/number-format\.js'/);
  for (const file of [source, logicSource]) {
    assert.doesNotMatch(file, /parseFloat\s*\(/, 'no parseFloat on money');
    assert.doesNotMatch(file, /\bNumber\s*\(\s*(?:row|value|amount|.*total|.*amount)/, 'no Number() on money');
    assert.doesNotMatch(file, /dangerouslySetInnerHTML|innerHTML/, 'no raw server HTML');
    assert.doesNotMatch(file, /<h1[\s>]/, 'no second h1 inside the report page');
  }
  assert.match(source, /role="dialog" aria-modal="true" aria-labelledby=\{titleId\}/);
  assert.match(source, /Applied company scope:/);
  assert.match(source, /Scope change applies here and to every tab and export below/);
  assert.match(source, /allocationConservationNote\(data\.groups/);
  assert.match(source, /allocationConservationNote\(data\.summary\?\.totals/);
  assert.match(source, /event\.key === 'Escape'/);
  assert.match(source, /opener\?\.focus\?\.\(\)/);
  assert.match(source, /role="tab"|tab=\{tab\}/);
  assert.match(source, /const routeTabOf = \(value\) => \(ROUTE_TABS\.has\(value\) \? value : null\)/);
  assert.match(source, /onRouteState\?\.\(\{ tab: normalized, slice: null \}\)/);
  assert.match(source, /aria-describedby=\{cueId\}/);
  assert.match(source, /allocation-scroll-cue/);
  assert.match(source, /allocationCoverageInfo\(data\.summary, data\.coverage, preferences\)/);
  assert.match(source, /serviceState=\{data && data\.version !== null \? 'ready' : undefined\}/);
  assert.match(source, /EXPORT_LIMIT_TEXT/);
  assert.match(source, /No fake|Export CSV[\s\S]*Export Excel/);
  assert.doesNotMatch(source, /href=["']#[\s\S]*slice=|onClick=\{\(\) => \{\}\}/, 'no inert slice links');

  assert.doesNotMatch(styles, /(^|\n)\s*(?:body|html|\*|:root)\s*(?:\{|,)/, 'styles stay scoped without global selectors');
  assert.match(styles, /\.allocation \{[\s\S]*container-type: inline-size/);
  assert.match(styles, /@container \(max-width: 590px\)/);
  assert.match(styles, /@container \(max-width: 850px\)/);
  assert.match(styles, /prefers-reduced-motion: reduce/);
  assert.match(styles, /:focus-visible/);
  assert.match(styles, /var\(--line, var\(--border/);
  assert.match(styles, /:root\[data-theme='dark'\] \.allocation/);
  assert.match(styles, /\.allocation \.allocation-dialog \{[\s\S]*max-height: 92dvh/);
});
