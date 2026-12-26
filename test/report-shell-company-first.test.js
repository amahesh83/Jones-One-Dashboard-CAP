// Shared report shell Company First contracts: typed exact number rendering,
// state components, tab/drill/slice interface and SSR markup. Synthetic values
// only; no SAP or business data. Pure helpers plus esbuild+ReactDOMServer render
// checks, matching test/company-first-components.test.js.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import Module from 'node:module';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { buildSync } from 'esbuild';
import { NUMBER_FORMAT_DEFAULTS } from '../app/dashboard/number-format.js';
import {
  REPORT_VALUE_STATES,
  REPORT_VALUE_STATE_WORDS,
  normalizeReportValueState,
  resolveReportValue,
  resolveTypedColumn,
  typedColumnConfig,
} from '../app/dashboard/report-values.js';
import {
  routeTabFromValue,
  routeTabToHashPart,
  safeReportHref,
  sliceDifferenceNotice,
} from '../app/dashboard/report-slice.js';

const shellDir = new URL('../app/dashboard/', import.meta.url);
const readShell = (name) => readFileSync(new URL(name, shellDir), 'utf8');

const amountMeta = {
  role: 'amount',
  iso: 'EUR',
  company: 'IE01',
  basis: 'LOCAL',
  effectiveDates: '2025-01-01 to 2025-12-31',
};

test('typed values use the shared exact formatter across styles, zero, negatives and long decimals', () => {
  let result = resolveReportValue('4307094.84', amountMeta);
  assert.equal(result.ok, true);
  assert.equal(result.state, 'ready');
  assert.equal(result.display, 'EUR 4,307,094.84');
  assert.match(result.ariaLabel, /currency EUR/);
  assert.match(result.ariaLabel, /company IE01/);
  assert.match(result.ariaLabel, /basis LOCAL/);
  assert.match(result.ariaLabel, /effective 1 Jan 2025 to 31 Dec 2025/);
  assert.match(result.ariaLabel, /status Published/);
  assert.match(result.ariaLabel, /exact source 4307094\.84/);
  assert.match(result.title, /exact source 4307094\.84/);

  result = resolveReportValue('4307094.84', {
    ...amountMeta,
    preferences: { ...NUMBER_FORMAT_DEFAULTS, grouping: 'point' },
  });
  assert.equal(result.display, 'EUR 4.307.094,84');

  result = resolveReportValue('-155245.800000', amountMeta);
  assert.equal(result.display, 'EUR (155,245.80)');

  result = resolveReportValue('0', amountMeta);
  assert.equal(result.state, 'zero');
  assert.equal(result.display, 'EUR 0.00');
  assert.match(result.ariaLabel, /status Published zero/);

  result = resolveReportValue('9007199254740993.01', amountMeta);
  assert.equal(result.display, 'EUR 9,007,199,254,740,993.01');
  assert.match(result.ariaLabel, /exact source 9007199254740993\.01/);

  result = resolveReportValue('0.004', amountMeta);
  assert.equal(result.display, 'EUR 0.00');
  assert.equal(result.residualNonZero, true);
  assert.match(result.ariaLabel, /exact source 0\.004/);
  assert.match(result.title, /0\.004/);

  result = resolveReportValue('999.999', amountMeta);
  assert.equal(result.display, 'EUR 1,000.00');
  assert.equal(result.residualNonZero, true);

  assert.equal(resolveReportValue('00010', { role: 'identifier' }).display, '00010');
  assert.equal(resolveReportValue('100100100', { role: 'count' }).display, '100,100,100');
  assert.equal(resolveReportValue('0.1715', { role: 'ratio' }).display, '17.15%');
  assert.equal(resolveReportValue('-2', { role: 'percentagePoints' }).display, '-2.00 pp');
  assert.equal(resolveReportValue('1.234', {
    role: 'amount', iso: 'BHD', preferences: { ...NUMBER_FORMAT_DEFAULTS, decimalPlaces: 'currency' },
  }).display, 'BHD 1.234');

  // Mixed-currency context never hides the ISO code behind a symbol.
  result = resolveReportValue('12.5', {
    role: 'amount',
    iso: 'USD',
    mixed: true,
    preferences: { ...NUMBER_FORMAT_DEFAULTS, currencyDisplay: 'symbol' },
  });
  assert.match(result.display, /^USD /);
  assert.ok(!result.display.includes('$'));

  // Compact is opt-in and still carries the exact source in text and name.
  result = resolveReportValue('4307094.84', {
    ...amountMeta,
    preferences: { ...NUMBER_FORMAT_DEFAULTS, display: 'compact' },
  });
  assert.equal(result.compactApplied, true);
  assert.match(result.accessibleText, /exact EUR 4,307,094\.84/);
  assert.match(result.ariaLabel, /exact source 4307094\.84/);
});

test('null, blank, invalid and missing metadata never render as zero', () => {
  const cases = [
    [null, 'null'],
    [undefined, 'null'],
    ['', 'blank'],
    ['abc', 'invalid'],
    [12.5, 'invalid'],
    ['1.5', 'invalid'],
  ];
  const seen = new Set();
  for (const [value, expectedState] of cases) {
    const result = resolveReportValue(value, {
      role: value === '1.5' ? 'count' : 'amount', iso: 'EUR',
    });
    assert.equal(result.ok, false, JSON.stringify(value));
    assert.equal(result.state, expectedState, JSON.stringify(value));
    assert.equal(result.display, null, JSON.stringify(value));
    assert.notEqual(result.display, 'EUR 0.00');
    assert.match(result.ariaLabel, /not zero|not a valid/i);
    seen.add(result.stateWord);
  }
  assert.equal(seen.size, 3, 'null, blank and invalid have distinct words');
  assert.equal(REPORT_VALUE_STATE_WORDS.null, 'No value');
  assert.equal(REPORT_VALUE_STATE_WORDS.blank, 'Blank value');
  assert.equal(REPORT_VALUE_STATE_WORDS.invalid, 'Invalid value');

  const missingIso = resolveReportValue('10.00', { role: 'amount' });
  assert.equal(missingIso.ok, false);
  assert.equal(missingIso.state, 'invalid');
  assert.match(missingIso.reason, /ISO 4217/);
  assert.equal(missingIso.display, null);
});

test('partial and stale keep exact values, limitation and effective dates in visible and accessible text', () => {
  const partial = resolveReportValue('6513502.44', {
    ...amountMeta,
    label: 'Invoiced',
    state: 'partial',
    reason: 'December pending',
    effectiveDates: '2025-01-01 to 2025-11-30',
  });
  assert.equal(partial.ok, true);
  assert.equal(partial.state, 'partial');
  assert.equal(partial.display, 'EUR 6,513,502.44');
  assert.equal(partial.limitation, 'December pending');
  assert.equal(partial.effectiveDates, '1 Jan 2025 to 30 Nov 2025');
  assert.match(partial.ariaLabel, /^Invoiced: /);
  assert.match(partial.ariaLabel, /status Partial data: December pending/);
  assert.match(partial.ariaLabel, /effective 1 Jan 2025 to 30 Nov 2025/);
  assert.match(partial.ariaLabel, /exact source 6513502\.44/);

  const noDates = resolveReportValue('10.00', {
    role: 'amount', iso: 'EUR', state: 'partial', reason: 'Late company',
  });
  assert.match(noDates.ariaLabel, /effective dates not supplied/);

  const stale = resolveReportValue('10.00', {
    role: 'amount', iso: 'EUR', state: 'stale', reason: 'Version 1', effectiveDates: '2025-01-01 to 2025-01-31',
  });
  assert.equal(stale.state, 'stale');
  assert.match(stale.ariaLabel, /status Stale data: Version 1/);
  assert.match(stale.ariaLabel, /effective 1 Jan 2025 to 31 Jan 2025/);
});

test('denied returns no value or metadata; withheld states stay distinct and truncated points forward', () => {
  const denied = resolveReportValue('12345.67', {
    ...amountMeta,
    label: 'Invoiced',
    state: 'denied',
    status: 'denied',
    reason: 'Company IE01 secret',
    source: { id: 'InvoicedService', version: 9 },
  });
  assert.equal(denied.ok, false);
  assert.equal(denied.state, 'denied');
  assert.equal(denied.display, null);
  assert.equal(denied.sourceValue, null);
  assert.equal(denied.company, null);
  assert.equal(denied.iso, null);
  assert.equal(denied.basis, null);
  assert.equal(denied.effectiveDates, null);
  assert.match(denied.ariaLabel, /Access denied/);
  for (const secret of ['IE01', 'EUR', '12345', 'InvoicedService', 'secret']) {
    assert.ok(!denied.ariaLabel.includes(secret), `denied omits ${secret}`);
  }

  const unpublished = resolveReportValue('10.00', { role: 'amount', iso: 'EUR', state: 'unpublished' });
  assert.equal(unpublished.display, null);
  assert.equal(unpublished.sourceValue, null);
  assert.match(unpublished.ariaLabel, /not an empty result and does not mean zero/);

  const truncated = resolveReportValue('10.00', {
    role: 'amount', iso: 'EUR', state: 'truncated', reason: 'First 500 rows', nextStep: 'Narrow the dates',
  });
  assert.equal(truncated.display, null);
  assert.match(truncated.ariaLabel, /Incomplete results: First 500 rows/);
  assert.match(truncated.ariaLabel, /Next step: Narrow the dates/);

  const unsupported = resolveReportValue(null, {
    role: 'amount', iso: 'EUR', state: 'unsupported', reason: 'No dated series', alternative: 'Open PO Overview',
  });
  assert.match(unsupported.ariaLabel, /No dated series/);
  assert.match(unsupported.ariaLabel, /Alternative: Open PO Overview/);

  const words = REPORT_VALUE_STATES.map((state) => REPORT_VALUE_STATE_WORDS[state]);
  assert.equal(new Set(words).size, REPORT_VALUE_STATES.length);
  assert.equal(normalizeReportValueState('valid-zero'), 'zero');
  assert.equal(normalizeReportValueState('access-denied'), 'denied');
  assert.equal(normalizeReportValueState('not-a-state'), null);
});

test('typed columns opt in and read explicit value, ISO, basis, company and dates from the row', () => {
  const row = {
    net_document: '-155245.800000',
    currency_document: 'BHD',
    company_code: 'S001',
    basis: 'DOCUMENT',
    posting_range: '2026-01-01 to 2026-01-31',
  };
  const legacy = { key: 'net_document', label: 'Amount', amount: true };
  assert.equal(typedColumnConfig(legacy), null);
  assert.equal(resolveTypedColumn(row, legacy), null);

  const column = {
    key: 'net_document',
    label: 'Document amount',
    amount: true,
    typed: {
      isoField: 'currency_document',
      basisField: 'basis',
      companyField: 'company_code',
      datesField: 'posting_range',
    },
  };
  const typed = resolveTypedColumn(row, column);
  assert.equal(typed.display, 'BHD (155,245.80)');
  assert.equal(typed.iso, 'BHD');
  assert.equal(typed.basis, 'DOCUMENT');
  assert.equal(typed.company, 'S001');
  assert.equal(typed.effectiveDates, '1 Jan 2026 to 31 Jan 2026');
  assert.match(typed.ariaLabel, /company S001/);
  assert.match(typed.ariaLabel, /basis DOCUMENT/);
  assert.match(typed.ariaLabel, /exact source -155245\.800000/);

  const countColumn = { key: 'po_count', label: 'PO count', typed: { role: 'count' } };
  assert.equal(resolveTypedColumn({ po_count: '100100' }, countColumn).display, '100,100');
  assert.equal(resolveTypedColumn({ po_count: '1.5' }, countColumn).ok, false);

  const idColumn = { key: 'vendor', label: 'Vendor', typed: { role: 'identifier' } };
  assert.equal(resolveTypedColumn({ vendor: '00010' }, idColumn).display, '00010');

  const deniedCell = resolveTypedColumn({ amount: '99.00', iso: 'EUR', state: 'denied' }, {
    key: 'amount', label: 'Amount', amount: true, typed: { isoField: 'iso', stateField: 'state' },
  });
  assert.equal(deniedCell.state, 'denied');
  assert.equal(deniedCell.display, null);
  assert.ok(!deniedCell.ariaLabel.includes('99.00'));

  const prefs = { ...NUMBER_FORMAT_DEFAULTS, grouping: 'point' };
  assert.equal(resolveTypedColumn({ amount: '1234.5', iso: 'EUR' }, {
    key: 'amount', label: 'Amount', amount: true, typed: { isoField: 'iso' },
  }, prefs).display, 'EUR 1.234,50');
});

test('route tab and slice difference helpers document the page/router binding', () => {
  assert.equal(routeTabFromValue('rows'), 'rows');
  assert.equal(routeTabFromValue('exports'), 'exports');
  assert.equal(routeTabFromValue('overview'), 'overview');
  assert.equal(routeTabFromValue(null), 'overview');
  assert.equal(routeTabFromValue('other'), 'overview');
  assert.equal(routeTabToHashPart('rows'), 'rows');
  assert.equal(routeTabToHashPart('exports'), 'exports');
  assert.equal(routeTabToHashPart('overview'), null);
  assert.equal(routeTabToHashPart('other'), null);

  const notice = sliceDifferenceNotice({ month: '2026-01', company: 'S001', origin: 'PO' }, ['company']);
  assert.deepEqual(notice.slice, { company: 'S001' });
  assert.deepEqual(notice.dropped, ['month', 'origin']);
  assert.match(notice.notice, /Not carried to this report: Month, Origin\. The destination shows a wider selection\./);
  assert.equal(sliceDifferenceNotice({ company: 'S001' }, ['company']).notice, '');

  assert.equal(safeReportHref('#/report/invoiced'), '#/report/invoiced');
  assert.equal(safeReportHref('#/report/invoiced/rows?slice=month%3D2026-01'), '#/report/invoiced/rows?slice=month%3D2026-01');
  assert.equal(safeReportHref('  /report/invoiced  '), '/report/invoiced');
  for (const unsafe of [
    null, undefined, '', 42, '//evil.example', ' /\\evil', '/\\evil', '\\\\evil', '///evil.example',
    'javascript:alert(1)', 'data:text/html,x', 'https://evil.example', 'http://evil.example',
    '#/report/a b', '/report/\nevil', 'evil.example/path',
  ]) {
    assert.equal(safeReportHref(unsafe), null, JSON.stringify(unsafe));
  }
});

test('report shell sources never render server HTML and typed money never uses Number or parseFloat', () => {
  for (const name of [
    'report-frame.jsx', 'report-rows.jsx', 'report-status.jsx', 'report-unpublished.jsx',
    'report-values.jsx', 'report-values.js', 'report-slice.js',
  ]) {
    const source = readShell(name);
    assert.doesNotMatch(source, /dangerouslySetInnerHTML|insertAdjacentHTML|\.innerHTML\s*=/, name);
  }
  for (const name of ['report-values.js', 'report-values.jsx']) {
    const code = readShell(name).replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
    assert.doesNotMatch(code, /\bparseFloat\b|\bNumber\s*\(/, name);
  }
  // Public API documentation stays in the owned shell modules.
  const frame = readShell('report-frame.jsx');
  for (const token of ['numberPreferences', 'tabs', 'ReportStatePanel', 'routeTabFromValue', 'onSliceChange(null)']) {
    assert.ok(frame.includes(token), `report-frame.jsx documents/uses ${token}`);
  }
  assert.match(readShell('report-rows.jsx'), /Public API locked/);
  assert.match(readShell('report-status.jsx'), /Public API locked/);
});

// --- JSX render tests (esbuild + ReactDOMServer, no new deps) ---------------

const testDir = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(testDir, '..');

function loadShellForRender() {
  const entry = `
    import { createElement } from 'react';
    import { renderToStaticMarkup } from 'react-dom/server';
    import { ReportNumber, ReportNumberProvider } from './app/dashboard/report-values.jsx';
    import { ReportStatePanel, ReportState, UnpublishedStatus } from './app/dashboard/report-status.jsx';
    import { UnpublishedState } from './app/dashboard/report-unpublished.jsx';
    import { ReportFrame, ReportChart, ReportSegmented, ReportTitleLineContext } from './app/dashboard/report-frame.jsx';
    import { ReportRows } from './app/dashboard/report-rows.jsx';
    export {
      createElement, renderToStaticMarkup, ReportNumber, ReportNumberProvider, ReportStatePanel, ReportState,
      UnpublishedStatus, UnpublishedState, ReportFrame, ReportChart, ReportSegmented, ReportTitleLineContext, ReportRows,
    };
  `;
  const built = buildSync({
    stdin: {
      contents: entry,
      resolveDir: projectRoot,
      loader: 'jsx',
      sourcefile: 'report-shell-render-test.jsx',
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
  const filename = path.join(testDir, '__report_shell_render_test__.cjs');
  const mod = new Module(filename);
  mod.filename = filename;
  mod.paths = Module._nodeModulePaths(testDir);
  mod._compile(code, filename);
  return mod.exports;
}

const shell = loadShellForRender();
const h = (...args) => shell.createElement(...args);
const render = (node) => shell.renderToStaticMarkup(node);

test('ReportNumber renders exact value, title, accessible name and distinct states', () => {
  const ready = render(h(shell.ReportNumber, {
    value: '4307094.84', role: 'amount', iso: 'EUR', company: 'IE01', effectiveDates: '2025-01-01 to 2025-12-31',
  }));
  assert.match(ready, /EUR 4,307,094\.84/);
  assert.doesNotMatch(ready, /aria-label=/, 'no bare aria-label on a generic span');
  assert.match(ready, /<span class="visually-hidden">[^<]*currency EUR/);
  assert.match(ready, /<span class="visually-hidden">[^<]*company IE01/);
  assert.match(ready, /<span class="visually-hidden">[^<]*exact source 4307094\.84/);
  assert.match(ready, /<span class="report-number-visible" aria-hidden="true">/);
  assert.match(ready, /title="[^"]*exact source 4307094\.84/);

  const point = render(h(shell.ReportNumberProvider, {
    preferences: { ...NUMBER_FORMAT_DEFAULTS, grouping: 'point' },
  }, h(shell.ReportNumber, { value: '4307094.84', role: 'amount', iso: 'EUR' })));
  assert.match(point, /EUR 4\.307\.094,84/);

  const zero = render(h(shell.ReportNumber, { value: '0.00', role: 'amount', iso: 'EUR' }));
  assert.match(zero, /EUR 0\.00/);
  assert.match(zero, /data-state="zero"/);

  const missing = render(h(shell.ReportNumber, { value: null, role: 'amount', iso: 'EUR' }));
  assert.match(missing, /No value/);
  assert.match(missing, /data-state="null"/);
  assert.doesNotMatch(missing, /0\.00/);

  const blank = render(h(shell.ReportNumber, { value: '  ', role: 'amount', iso: 'EUR' }));
  assert.match(blank, /Blank value/);
  const invalid = render(h(shell.ReportNumber, { value: 'bad', role: 'amount', iso: 'EUR' }));
  assert.match(invalid, /Invalid value/);
  assert.notEqual(blank, invalid);

  const partial = render(h(shell.ReportNumber, {
    value: '6513502.44', role: 'amount', iso: 'EUR', state: 'partial',
    reason: 'December pending', effectiveDates: '2025-01-01 to 2025-11-30',
  }));
  assert.match(partial, /EUR 6,513,502\.44/);
  assert.match(partial, /Partial data/);
  assert.match(partial, /December pending/);
  assert.match(partial, /1 Jan 2025 to 30 Nov 2025/);

  const loading = render(h(shell.ReportNumber, { value: '10.00', role: 'amount', iso: 'EUR', state: 'loading' }));
  assert.match(loading, /aria-busy="true"/);
  assert.match(loading, /report-number-skeleton/);
  assert.match(loading, /<span class="visually-hidden" role="status"/);
  assert.doesNotMatch(loading, /aria-label=/);
  assert.doesNotMatch(loading, /10\.00|0\.00/);

  const denied = render(h(shell.ReportNumber, {
    value: '99.00', role: 'amount', iso: 'EUR', company: 'S001', state: 'denied',
  }));
  assert.match(denied, /Access denied/);
  for (const secret of ['99.00', 'S001', 'EUR']) assert.ok(!denied.includes(secret), `denied omits ${secret}`);

  const truncated = render(h(shell.ReportNumber, {
    value: '10.00', role: 'amount', iso: 'EUR', state: 'truncated', reason: 'First 500 rows', nextStep: 'Narrow dates',
  }));
  assert.match(truncated, /Incomplete results/);
  assert.match(truncated, /Narrow dates/);
  assert.doesNotMatch(truncated, /10\.00/);
  assert.doesNotMatch(truncated, /aria-label=/);

  // Typed column results reuse the same accessible markup; no aria-label on
  // a generic span or table cell, visible text is aria-hidden once.
  const resolved = resolveTypedColumn({
    net_document: '-155245.800000', currency_document: 'BHD', company_code: 'S001',
    basis: 'DOCUMENT', posting_range: '2026-01-01 to 2026-01-31',
  }, {
    key: 'net_document', label: 'Document amount', amount: true,
    typed: {
      isoField: 'currency_document', basisField: 'basis',
      companyField: 'company_code', datesField: 'posting_range',
    },
  });
  const typed = render(h(shell.ReportNumber, { result: resolved }));
  assert.match(typed, /BHD \(155,245\.80\)/);
  assert.match(typed, /<span class="visually-hidden">[^<]*company S001/);
  assert.match(typed, /<span class="visually-hidden">[^<]*exact source -155245\.800000/);
  assert.match(typed, /<span class="report-number-visible" aria-hidden="true">/);
  assert.doesNotMatch(typed, /aria-label=/);
});

test('ReportStatePanel words every state distinctly, hides children when withheld and escapes text', () => {
  const child = h('p', null, 'VISIBLE-VALUE');
  const loading = render(h(shell.ReportStatePanel, { state: 'loading', skeleton: 'panel' }, child));
  assert.match(loading, /aria-busy="true"/);
  assert.match(loading, /data-skeleton="panel"/);
  assert.doesNotMatch(loading, /VISIBLE-VALUE/);

  const denied = render(h(shell.ReportStatePanel, {
    state: 'denied',
    reason: 'Hidden S001 EUR 99.00',
    source: { id: 'InvoicedService', version: 9, coverage: '2025-01-01 to 2025-12-31' },
    onRetry: () => {},
  }, child));
  assert.match(denied, /Access denied/);
  assert.match(denied, /role="alert"/);
  for (const secret of ['VISIBLE-VALUE', 'S001', '99.00', 'InvoicedService', '2025-01-01']) {
    assert.ok(!denied.includes(secret), `denied omits ${secret}`);
  }

  const partial = render(h(shell.ReportStatePanel, {
    state: 'partial', reason: 'December pending', source: { coverage: '2025-01-01 to 2025-11-30' },
  }, child));
  assert.match(partial, /VISIBLE-VALUE/);
  assert.match(partial, /Partial data/);
  assert.match(partial, /December pending/);
  assert.match(partial, /covers 2025-01-01 to 2025-11-30/);
  assert.equal((partial.match(/role="status"/g) || []).length, 1, 'one settled live region');

  const unpublished = render(h(shell.ReportStatePanel, { state: 'unpublished' }, child));
  assert.match(unpublished, /Not published for this selection\. Missing publication is not an empty result and does not mean zero\./);
  assert.doesNotMatch(unpublished, /VISIBLE-VALUE/);

  const empty = render(h(shell.ReportStatePanel, { state: 'empty' }, child));
  assert.match(empty, /No matching data/);
  assert.doesNotMatch(empty, /VISIBLE-VALUE/);
  assert.notEqual(unpublished, empty);

  const error = render(h(shell.ReportStatePanel, {
    state: 'error', reason: '<img src=x onerror=alert(1)>', onRetry: () => {}, retryLabel: 'Retry report',
  }, child));
  assert.match(error, /role="alert"/);
  assert.match(error, /Retry report/);
  assert.match(error, /&lt;img src=x onerror=alert\(1\)&gt;/);
  assert.doesNotMatch(error, /<img/);
  assert.doesNotMatch(error, /VISIBLE-VALUE/);

  const truncated = render(h(shell.ReportStatePanel, {
    state: 'truncated', reason: 'First 500 rows', nextStep: 'Narrow the dates', onNextStep: () => {},
  }, child));
  assert.match(truncated, /Incomplete results/);
  assert.match(truncated, /Narrow the dates/);
  assert.match(truncated, /VISIBLE-VALUE/);

  const unsupported = render(h(shell.ReportStatePanel, {
    state: 'unsupported', reason: 'No dated series', alternative: 'Open PO Overview', alternativeHref: '#/report/po-overview',
  }));
  assert.match(unsupported, /Not supported/);
  assert.match(unsupported, /No dated series/);
  assert.match(unsupported, /href="#\/report\/po-overview"/);

  const zero = render(h(shell.ReportStatePanel, { state: 'zero' }, child));
  assert.match(zero, /VISIBLE-VALUE/);
  assert.match(zero, /Published zero/);
  assert.doesNotMatch(zero, /No matching data/);
});

function collectTree(node, out = []) {
  if (node === null || node === undefined || typeof node === 'boolean') return out;
  if (Array.isArray(node)) {
    for (const child of node) collectTree(child, out);
    return out;
  }
  if (typeof node === 'object' && node.props) {
    out.push(node);
    collectTree(node.props.children, out);
  }
  return out;
}

function textOf(node) {
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(textOf).join('');
  if (node && typeof node === 'object') return textOf(node.props?.children);
  return '';
}

function controlByText(element, tag, text) {
  return collectTree(element).find((node) => node.type === tag && textOf(node).trim() === text);
}

test('ReportStatePanel truncated next step, error retry and unsupported alternative are clickable controls', () => {
  let nextCalls = 0;
  const truncatedElement = shell.ReportStatePanel({
    state: 'truncated',
    reason: 'First 500 rows',
    nextStep: 'Narrow the dates',
    onNextStep: () => { nextCalls += 1; },
  });
  const truncatedMarkup = render(truncatedElement);
  assert.match(truncatedMarkup, /Incomplete results/);
  assert.match(truncatedMarkup, /Next step: Narrow the dates\./);
  assert.match(truncatedMarkup, /<button type="button" class="linkish">Narrow the dates<\/button>/);
  const nextButton = controlByText(truncatedElement, 'button', 'Narrow the dates');
  assert.ok(nextButton, 'truncated renders a real next-step button');
  assert.equal(nextButton.props.type, 'button');
  assert.equal(nextButton.props.disabled, undefined);
  assert.equal(nextButton.props.tabIndex, undefined);
  nextButton.props.onClick();
  assert.equal(nextCalls, 1);

  let labelCalls = 0;
  const labelElement = shell.ReportStatePanel({
    state: 'truncated',
    nextStep: 'Narrow scope',
    nextStepLabel: 'Change scope',
    onNextStep: () => { labelCalls += 1; },
  });
  assert.match(render(labelElement), /<button type="button" class="linkish">Change scope<\/button>/);
  controlByText(labelElement, 'button', 'Change scope').props.onClick();
  assert.equal(labelCalls, 1);

  let retryCalls = 0;
  const errorElement = shell.ReportStatePanel({
    state: 'error', reason: 'Boom', retryLabel: 'Retry report', onRetry: () => { retryCalls += 1; },
  });
  const errorMarkup = render(errorElement);
  assert.match(errorMarkup, /<button type="button" class="linkish">Retry report<\/button>/);
  const retryButton = controlByText(errorElement, 'button', 'Retry report');
  assert.ok(retryButton, 'error renders a real retry button');
  retryButton.props.onClick();
  assert.equal(retryCalls, 1);

  let altCalls = 0;
  const altElement = shell.ReportStatePanel({
    state: 'unsupported',
    reason: 'No dated series',
    alternative: 'Open PO Overview',
    onAlternative: () => { altCalls += 1; },
  });
  const altMarkup = render(altElement);
  assert.match(altMarkup, /<button type="button" class="linkish">Open PO Overview<\/button>/);
  const altButton = controlByText(altElement, 'button', 'Open PO Overview');
  assert.ok(altButton, 'unsupported renders a real alternative button');
  altButton.props.onClick();
  assert.equal(altCalls, 1);

  // Alternative links obey the same safe in-app rule as explore links.
  const badAlt = render(h(shell.ReportStatePanel, {
    state: 'unsupported', reason: 'No series', alternative: 'Bad', alternativeHref: '//evil.example',
  }));
  assert.doesNotMatch(badAlt, /href=/);
  const goodAlt = render(h(shell.ReportStatePanel, {
    state: 'unsupported', reason: 'No series', alternative: 'Good', alternativeHref: '#/report/po-overview',
  }));
  assert.match(goodAlt, /href="#\/report\/po-overview"/);
});

test('ReportFrame renders allowlisted tabs, honest missing panels and non-inert explore items', () => {
  const options = {
    ariaLabel: 'Synthetic report',
    question: 'What happened?',
    overview: h('p', null, 'OVERVIEW-BODY'),
    rows: h('p', null, 'ROWS-BODY'),
    exports: h('p', null, 'EXPORTS-BODY'),
  };
  const all = render(h(shell.ReportFrame, options));
  for (const tab of ['Overview', 'Rows', 'Exports']) assert.ok(all.includes(`>${tab}</button>`), tab);
  assert.match(all, /OVERVIEW-BODY/);
  assert.doesNotMatch(all, /ROWS-BODY|EXPORTS-BODY/, 'only the active panel is mounted');

  const subset = render(h(shell.ReportFrame, { ...options, tabs: ['overview', 'rows'] }));
  assert.ok(subset.includes('>Overview</button>'));
  assert.ok(subset.includes('>Rows</button>'));
  assert.ok(!subset.includes('>Exports</button>'));

  const missing = render(h(shell.ReportFrame, {
    ...options, exports: undefined, tabs: [{ id: 'exports', label: 'Files' }],
  }));
  assert.ok(missing.includes('>Files</button>'));
  assert.match(missing, /Exports not available/);
  assert.match(missing, /does not supply/);
  assert.doesNotMatch(missing, /EXPORTS-BODY/);

  const explore = render(h(shell.ReportFrame, {
    ...options,
    explore: [
      { key: 'inert', label: 'Inert item', description: 'No destination' },
      { key: 'link', label: 'Linked item', href: '#/report/invoiced' },
      { key: 'path', label: 'Path item', href: '/report/invoiced' },
      { key: 'bad', label: 'Unsafe item', href: 'javascript:alert(1)' },
      { key: 'proto', label: 'Protocol relative', href: '//evil.example/x' },
      { key: 'slash', label: 'Backslash host', href: '/\\evil.example/x' },
      { key: 'abs', label: 'Absolute host', href: 'https://evil.example/x' },
      { key: 'data', label: 'Data link', href: 'data:text/html,evil' },
    ],
  }));
  assert.match(explore, /<span class="btn report-frame-explore-item"><span>Inert item<\/span><small>No destination<\/small><\/span>/);
  assert.match(explore, /href="#\/report\/invoiced"/);
  assert.match(explore, /href="\/report\/invoiced"/);
  for (const hostile of [
    'javascript:alert(1)', '//evil.example/x', '/\\evil.example/x', 'https://evil.example/x', 'data:text/html,evil',
  ]) {
    assert.ok(!explore.includes(`href="${hostile}"`), `no href for ${hostile}`);
  }
  for (const label of ['Unsafe item', 'Protocol relative', 'Backslash host', 'Absolute host', 'Data link']) {
    assert.match(explore, new RegExp(`<span class="btn report-frame-explore-item"><span>${label}</span></span>`));
  }

  const titled = render(h(shell.ReportFrame, { ...options, title: 'Owned heading' }));
  assert.equal((titled.match(/<h1/g) || []).length, 1);

  // The title sentence is a paragraph, never a heading. Under the shared shell
  // the same definition is rendered once (by the shell), while a page-specific
  // override still renders below the frame heading.
  const sentence = 'One short sentence about this report.';
  const standalone = render(h(shell.ReportFrame, { ...options, title: 'Owned heading', definition: sentence }));
  assert.equal((standalone.match(/<h1/g) || []).length, 1);
  assert.ok(standalone.includes('<p class="report-frame-title-definition">One short sentence about this report.</p>'));
  const mounted = render(h(shell.ReportTitleLineContext.Provider, { value: sentence },
    h(shell.ReportFrame, { ...options, definition: sentence })));
  assert.ok(!mounted.includes('<p class="report-frame-title-definition">'));
  assert.equal((mounted.match(/<h1/g) || []).length, 0);
  const overridden = render(h(shell.ReportTitleLineContext.Provider, { value: sentence },
    h(shell.ReportFrame, { ...options, definition: 'A page-specific override sentence.' })));
  assert.ok(overridden.includes('<p class="report-frame-title-definition">A page-specific override sentence.</p>'));
});

test('ReportRows keeps legacy columns, loading skeleton and reserved row space', () => {
  const rows = render(h(shell.ReportRows, {
    ariaLabel: 'Rows',
    heading: 'Rows',
    service: '/odata/v4/invoiced/',
    entity: 'Lines',
    params: [['companies', 'S001']],
    columns: [{ key: 'document_key', label: 'Document' }],
    paged: true,
  }));
  assert.match(rows, /role="region"/);
  assert.match(rows, /Document/);
  assert.match(rows, /Loading rows…/);
  assert.match(rows, /report-rows-loading-skeleton/);
  assert.doesNotMatch(rows, /0\.00<\/td>/);
});
