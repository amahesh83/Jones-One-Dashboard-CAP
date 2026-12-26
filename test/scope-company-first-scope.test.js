// Company First scope helpers: draft/applied separation, shared Apply
// validation, inclusive date boundaries without timezone drift, currency
// summary wording, and saved-scope revalidation fail-closed rules.
// Pure Node tests only; no browser, SAP or real business data.
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import Module from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildSync } from 'esbuild';
import {
  scopeAccessError,
  validateStoredScope,
} from '../app/dashboard/scope-storage.js';

const testDir = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(testDir, '..');

function loadScope() {
  const entry = `
    import { createElement } from 'react';
    import { renderToStaticMarkup } from 'react-dom/server';
    import * as scope from './app/dashboard/scope.jsx';
    export { createElement, renderToStaticMarkup, scope };
  `;
  const built = buildSync({
    stdin: {
      contents: entry,
      resolveDir: projectRoot,
      loader: 'jsx',
      sourcefile: 'scope-company-first-render-test.jsx',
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
  const filename = path.join(testDir, '__scope_company_first_render_test__.cjs');
  const mod = new Module(filename);
  mod.filename = filename;
  mod.paths = Module._nodeModulePaths(testDir);
  mod._compile(code, filename);
  return mod.exports;
}

const loaded = loadScope();
const scope = loaded.scope;
const h = (...args) => loaded.createElement(...args);
const render = (node) => loaded.renderToStaticMarkup(node);
const read = (relative) => readFileSync(path.join(projectRoot, relative), 'utf8');

const COMPANIES = [
  { code: 'S001', name: 'Synthetic Yen One', currency: 'JPY' },
  { code: 'S002', name: 'Synthetic Dinar Two', currency: 'BHD' },
  { code: 'S003', name: 'Synthetic Euro Three', currency: 'EUR' },
  { code: 'S004', name: 'Synthetic Euro Four', currency: 'EUR' },
];

test('scopeDraftFromView copies the applied view and keeps empty distinct from All', () => {
  assert.deepEqual(scope.scopeDraftFromView(null), {
    all: false, chosen: [], from: '', to: '', period: 'All dates', currency: 'company',
  });
  assert.deepEqual(scope.scopeDraftFromView({ companies: 'all', from: '', to: '', currency: 'company' }), {
    all: true, chosen: [], from: '', to: '', period: 'All dates', currency: 'company',
  });
  assert.deepEqual(scope.scopeDraftFromView({
    companies: 'S002, S001', from: '2025-01-01', to: '2025-12-31', currency: 'document',
  }), {
    all: false,
    chosen: ['S002', 'S001'],
    from: '2025-01-01',
    to: '2025-12-31',
    period: 'FY2025',
    currency: 'document',
  });
  assert.equal(scope.scopeDraftFromView({
    companies: 'S001', from: '2025-03-01', to: '2025-03-01', currency: 'company',
  }).period, 'Custom', 'same-day range is a valid Custom range, not FY2025 or All dates');
  assert.equal(scope.scopeDraftFromView({ companies: 'S001', currency: 'group-eur' }).currency, 'company');
});

test('period presets and inclusive boundaries are exact ISO strings without timezone drift', () => {
  assert.deepEqual(scope.periodPresetDates('FY2025'), { from: '2025-01-01', to: '2025-12-31' });
  assert.deepEqual(scope.periodPresetDates('All dates'), { from: '', to: '' });
  assert.equal(scope.periodPresetDates('Custom'), null);
  assert.equal(scope.periodPresetDates(undefined), null);

  assert.equal(scope.periodPresetOf('2025-01-01', '2025-12-31'), 'FY2025');
  assert.equal(scope.periodPresetOf('', ''), 'All dates');
  assert.equal(scope.periodPresetOf('2025-03-01', '2025-03-01'), 'Custom');

  for (const [from, to] of [
    ['', ''],
    ['2025-01-01', '2025-12-31'],
    ['2025-03-01', '2025-03-01'],
    ['2024-02-29', '2024-03-01'],
    ['2025-12-31', '2025-12-31'],
  ]) {
    assert.equal(scope.dateRangeError(from, to), '', `${from || '(empty)'} to ${to || '(empty)'}`);
  }
  assert.match(scope.dateRangeError('2025-01-01', ''), /Enter both From and To dates/);
  assert.match(scope.dateRangeError('', '2025-12-31'), /Enter both From and To dates/);
  for (const [from, to] of [
    ['2025-1-1', '2025-12-31'],
    ['2025-01-01', '2025-13-01'],
    ['2025-02-29', '2025-03-01'],
    ['2025-01-01T00:00:00Z', '2025-12-31'],
    ['not-a-date', '2025-12-31'],
  ]) {
    assert.match(scope.dateRangeError(from, to), /valid calendar dates as YYYY-MM-DD/, `${from} to ${to}`);
  }
  assert.match(scope.dateRangeError('2025-12-31', '2025-01-01'), /From date must be on or before/);
  assert.match(scope.dateRangeError('2025-03-30', '2025-03-29'), /From date must be on or before/);
});

test('Apply gate rejects empty, blank or malformed selections and never turns empty into All', () => {
  for (const input of [
    {},
    { all: false, chosen: [] },
    { all: false, chosen: ['', '  '] },
    { all: false, chosen: null },
    { all: false, chosen: [null] },
  ]) {
    assert.match(scope.applyBlockReason(input), /Choose at least one company, or choose All companies/);
    assert.equal(scope.nextScopeView(input), null);
  }
  assert.equal(scope.applyBlockReason({ all: true, chosen: [] }), '');
  assert.equal(scope.applyBlockReason({ all: false, chosen: ['S001'] }), '');
  assert.equal(scope.applyBlockReason({
    all: false, chosen: ['S001'], dateError: 'The From date must be on or before the To date.',
  }), 'The From date must be on or before the To date.');

  assert.deepEqual(scope.nextScopeView({ all: true, chosen: [] }), {
    companies: 'all', from: '', to: '', currency: 'company',
  });
  assert.deepEqual(scope.nextScopeView({ all: false, chosen: ['S002', 'S001', 'S002'] }), {
    companies: 'S002,S001', from: '', to: '', currency: 'company',
  });
});

test('nextScopeView resolves presets and custom dates and blocks invalid dates or revoked companies', () => {
  assert.deepEqual(scope.nextScopeView({
    all: false, chosen: ['S001'], period: 'FY2025', from: '', to: '', currency: 'company',
  }), {
    companies: 'S001', from: '2025-01-01', to: '2025-12-31', currency: 'company',
  });
  assert.deepEqual(scope.nextScopeView({
    all: false, chosen: ['S001'], period: 'All dates', from: '2026-01-01', to: '2026-02-01', currency: 'company',
  }), {
    companies: 'S001', from: '', to: '', currency: 'company',
  });
  assert.deepEqual(scope.nextScopeView({
    all: false, chosen: ['S001'], period: 'Custom', from: '2025-06-01', to: '2025-06-30', currency: 'company',
  }), {
    companies: 'S001', from: '2025-06-01', to: '2025-06-30', currency: 'company',
  });

  for (const [from, to] of [
    ['2025-06-01', ''],
    ['', '2025-06-30'],
    ['2025-06-30', '2025-06-01'],
    ['2025-02-29', '2025-03-01'],
    ['2025-1-1', '2025-12-31'],
  ]) {
    assert.equal(scope.nextScopeView({
      all: false, chosen: ['S001'], period: 'Custom', from, to,
    }), null, `${from || '(empty)'} to ${to || '(empty)'}`);
  }

  assert.equal(scope.nextScopeView(
    { all: false, chosen: ['S999'], currency: 'company' },
    { companies: COMPANIES },
  ), null, 'a company outside the authorised list cannot be applied');
  assert.deepEqual(scope.nextScopeView(
    { all: true, chosen: [], currency: 'company' },
    { companies: COMPANIES },
  ), {
    companies: 'all', from: '', to: '', currency: 'company',
  });
  assert.equal(scope.nextScopeView(
    { all: true, chosen: [], currency: 'company' },
    { companies: [] },
  ), null, 'All needs at least one authorised company');

  assert.equal(scope.nextScopeView(
    { all: false, chosen: ['S001'], currency: 'document' },
    { allowDocument: false, companies: COMPANIES },
  ).currency, 'company', 'document currency is not applied outside supported reports');
  assert.equal(scope.nextScopeView(
    { all: false, chosen: ['S001'], currency: 'document' },
    { allowDocument: true, companies: COMPANIES },
  ).currency, 'document');
});

test('currency summary names multiple company currencies and never says Not applied for a working selection', () => {
  const home = { context: 'home', currencyModes: ['DOCUMENT', 'LOCAL'] };
  const reportLocal = { context: 'report', currencyModes: ['LOCAL'] };
  const reportBoth = { context: 'report', currencyModes: ['DOCUMENT', 'LOCAL'] };
  const reportNone = { context: 'report', currencyModes: [] };

  const single = scope.currencySummary({ companies: 'S001', currency: 'company' }, home, COMPANIES);
  assert.equal(single.value, 'Company currency');
  assert.doesNotMatch(single.value, /Not applied/);
  assert.equal(single.note, "Each company's own local currency; Group EUR is unavailable.");

  const multi = scope.currencySummary({ companies: 'S002,S001', currency: 'company' }, home, COMPANIES);
  assert.equal(multi.value, 'Company currencies · 2 currencies kept separate');
  assert.equal(multi.note, 'Company currencies stay separate; Group EUR is unavailable.');
  assert.doesNotMatch(multi.value, /Not applied/);

  const all = scope.currencySummary({ companies: 'all', currency: 'company' }, home, COMPANIES);
  assert.equal(all.value, 'Company currencies · 3 currencies kept separate');

  const sameCurrency = scope.currencySummary({
    companies: 'S003,S004', currency: 'company',
  }, home, COMPANIES);
  assert.equal(sameCurrency.value, 'Company currency');
  assert.doesNotMatch(sameCurrency.value, /Not applied/);

  assert.equal(scope.currencySummary(
    { companies: 'S001', currency: 'company' }, reportLocal, COMPANIES,
  ).value, 'Company currency');
  assert.equal(scope.currencySummary(
    { companies: 'S002,S001', currency: 'company' }, reportLocal, COMPANIES,
  ).value, 'Company currencies · 2 currencies kept separate');
  assert.equal(scope.currencySummary(
    { companies: 'S001', currency: 'document' }, reportBoth, COMPANIES,
  ).value, 'Document currency');
  assert.equal(scope.currencySummary(
    { companies: 'S001', currency: 'document' }, reportLocal, COMPANIES,
  ).value, 'Not applied — document currency is not published for this report');
  assert.equal(scope.currencySummary(
    { companies: 'S001', currency: 'company' }, reportNone, COMPANIES,
  ).value, 'Not applied — this report has no currency amounts');
  const reportNoneSummary = scope.currencySummary({ companies: 'S001', currency: 'company' }, reportNone, COMPANIES);
  assert.equal(reportNoneSummary.note, 'No amounts in this report');
  assert.doesNotMatch(reportNoneSummary.note, /unavailable/i);
  assert.equal(scope.currencySummary(
    { companies: 'S001', currency: 'document' }, home, COMPANIES,
  ).value, 'Not applied — Document currency is an option inside individual reports');
});

test('FilterBar renders applied scope once, reporting and partial warning, and short report currency note', () => {
  const coverage = { partial: true, missingCount: 1, label: '1 company has missing data' };
  const html = render(h(scope.FilterBar, {
    companies: COMPANIES,
    error: null,
    view: { companies: 'all', from: '2025-01-01', to: '2025-12-31', currency: 'company' },
    onApply: () => {},
    meta: { context: 'home', currencyModes: ['DOCUMENT', 'LOCAL'] },
    reporting: { count: 2, total: 3, measure: 'Invoice lines', currencyCount: 3 },
    coverage,
    onReviewCoverage: () => {},
  }));
  assert.equal((html.match(/Report filters/g) || []).length, 1);
  assert.match(html, /All companies I can access/);
  assert.match(html, /1 Jan 2025 to 31 Dec 2025 \(inclusive\)/);
  assert.match(html, /Company currencies · 3 currencies kept separate/);
  assert.match(html, /2 of 3 companies reporting · Invoice lines · 3 currencies/);
  assert.match(html, /1 company has missing data/);
  assert.equal((html.match(/Review coverage/g) || []).length, 1);
  assert.doesNotMatch(html, /Not applied/);
  assert.doesNotMatch(html, /<h1/);
  assert.match(html, /title="Company currencies stay separate; Group EUR is unavailable\."/);
  assert.doesNotMatch(html, /title="[^"]*(?:no approved server-side conversion contract|amounts are never converted or combined)/);

  const report = render(h(scope.FilterBar, {
    companies: COMPANIES,
    error: null,
    view: { companies: 'S001', from: '', to: '', currency: 'company' },
    onApply: () => {},
    meta: { context: 'report', dateSemantics: 'posting-date', currencyModes: ['LOCAL'] },
  }));
  assert.match(report, /Group EUR unavailable: no approved server-side conversion contract\./);
  assert.doesNotMatch(report, /Currency is a view choice/);
  assert.match(report, /Company currency/);
  assert.match(report, /title="Each company(?:&#x27;|')s own local currency; Group EUR is unavailable\."/);
  assert.doesNotMatch(report, /title="[^"]*(?:no approved server-side conversion contract|amounts are never converted or combined)/);
  assert.doesNotMatch(report, /Not applied/);

  // The controlled compatibility path still consumes draft-shaped state.
  const controlledDraft = {
    all: false, chosen: ['S001'], from: '', to: '', period: 'All dates', currency: 'company',
  };
  const controlled = render(h(scope.FilterBar, {
    companies: COMPANIES,
    error: null,
    view: { companies: 'S001', from: '', to: '', currency: 'company' },
    draft: controlledDraft,
    onDraftChange: () => {},
    onApply: () => {},
    meta: { context: 'report', dateSemantics: 'posting-date', currencyModes: ['LOCAL'] },
  }));
  assert.match(controlled, /Report filters/);
});

test('scopeAccessError revalidates applied scope against the current authorised list', () => {
  assert.equal(scopeAccessError({ companies: 'S001,S002', from: '', to: '', currency: 'company' }, {
    authorizedCodes: ['S001', 'S002'],
  }), '');
  assert.equal(scopeAccessError({ companies: 's001', from: '', to: '', currency: 'company' }, {
    authorizedCodes: ['S001'],
  }), '');
  assert.equal(scopeAccessError({ companies: 'S001,S002', from: '', to: '', currency: 'company' }, {
    authorizedCodes: ['S001'],
  }), 'revoked');
  assert.equal(scopeAccessError({ companies: 'all', from: '', to: '', currency: 'company' }, {
    authorizedCodes: ['S001'],
  }), '');
  assert.equal(scopeAccessError({ companies: 'all', from: '', to: '', currency: 'company' }, {
    authorizedCodes: [],
  }), 'no-companies');
  assert.equal(scopeAccessError({ companies: 'S001', from: '2025-02-01', to: '2025-01-01' }, {
    authorizedCodes: ['S001'],
  }), 'invalid');
  assert.equal(scopeAccessError({ companies: 'S001', from: '2025-01-01', to: '' }, {
    authorizedCodes: ['S001'],
  }), 'invalid');
  assert.equal(scopeAccessError(null, { authorizedCodes: ['S001'] }), 'invalid');
});

test('saved scope fails closed after logout, revoked access or invalid dates and never becomes All', () => {
  const roles = ['DASH_Viewer'];
  const saved = { companies: 'S002,S001', from: '2025-01-01', to: '2025-12-31', currency: 'company' };

  assert.deepEqual(validateStoredScope(saved, { authorizedCodes: ['S001', 'S002'], roles }), {
    ok: true,
    view: { companies: 'S001,S002', from: '2025-01-01', to: '2025-12-31', currency: 'company' },
  });
  for (const [options, reason] of [
    [{ authorizedCodes: ['S001', 'S002'], roles: [] }, 'access'],
    [{ authorizedCodes: ['S001'], roles }, 'revoked'],
    [{ authorizedCodes: [], roles }, 'revoked'],
  ]) {
    const result = validateStoredScope(saved, options);
    assert.equal(result.ok, false);
    assert.equal(result.reason, reason);
    assert.equal(result.view, null, 'a failed saved scope is withheld, never rewritten to All');
  }
  for (const invalid of [
    { companies: 'S001', from: '2025-02-01', to: '2025-01-01' },
    { companies: 'S001', from: '2025-01-01', to: '' },
    { companies: 'S001', from: '2025-02-29', to: '2025-03-01' },
    { companies: '' },
  ]) {
    const result = validateStoredScope(invalid, { authorizedCodes: ['S001'], roles });
    assert.equal(result.ok, false, JSON.stringify(invalid));
    assert.equal(result.reason, 'invalid');
    assert.equal(result.view, null);
  }
  assert.equal(validateStoredScope(
    { companies: 'all', from: '', to: '', currency: 'company' },
    { authorizedCodes: [], roles },
  ).ok, false);
  // An explicit All choice restores only with confirmed access and companies.
  assert.deepEqual(validateStoredScope(
    { companies: 'all', from: '', to: '', currency: 'company' },
    { authorizedCodes: ['S001'], roles },
  ), { ok: true, view: { companies: 'all', from: '', to: '', currency: 'company' } });
});

test('main shell separates draft touch from applied scope and keeps FilterBar draft local', () => {
  const main = read('app/dashboard/main.jsx');
  assert.match(main, /scopeDraftTouchedRef/);
  assert.match(main, /scopePopoverOpenRef/);
  assert.match(main, /keepDraft = \(\) => scopeDraftTouchedRef\.current \|\| scopePopoverOpenRef\.current/);
  assert.match(main, /if \(!keepDraft\(\)\) setScopeDraft\(scopeDraftFromView\(result\.view\)\)/);
  assert.match(main, /nextScopeView\(/);
  assert.match(main, /scopeAccessError\(view/);
  assert.match(main, /jod:access-changed/);
  assert.match(main, /if \(!scopeDraftTouchedRef\.current && !scopePopoverOpenRef\.current\) \{\s*setScopeDraft\(scopeDraftFromView\(null\)\);/);
  // FilterBar owns its dialog draft; the shell no longer pushes a shared draft.
  const filterBarUse = main.slice(main.indexOf('<FilterBar'), main.indexOf('/>', main.indexOf('<FilterBar')));
  assert.doesNotMatch(filterBarUse, /draft=/);
  assert.doesNotMatch(filterBarUse, /onDraftChange=/);
  const scope = read('app/dashboard/scope.jsx');
  assert.match(scope, /const \[dialogDraft, setDialogDraft\] = useState\(\(\) => scopeDraftFromView\(view\)\)/);
  assert.match(scope, /const \[dialogTouched, setDialogTouched\] = useState\(false\)/);
  // Controlled apply hands a draft-shaped object (not a view summary) back.
  assert.match(scope, /const nextDraft = scopeDraftFromView\(next\);/);
  assert.match(scope, /if \(controlled\) onDraftChange\?\.\(nextDraft\);/);
});

test('an All companies view keeps the previous specific selection in the draft (AUD-19)', () => {
  const all = { companies: 'all', from: '', to: '', currency: 'company' };
  assert.deepEqual(scope.scopeDraftFromView(all, ['S001']).chosen, ['S001']);
  assert.equal(scope.scopeDraftFromView(all, ['S001']).all, true);
  assert.deepEqual(scope.scopeDraftFromView({ ...all, companies: 'S002' }, ['S001']).chosen, ['S002']);
  assert.deepEqual(scope.scopeDraftFromView(null, ['S001']).chosen, []);
});
