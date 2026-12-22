// Numbers & Currency settings UI acceptance (Node): the approved formatter
// examples shown in the Preferences preview, scoped SettingsPage rendering
// from versioned per-user/workspace storage, corrupt/wrong-version/blocked
// fallback, isolation on one device and the no-business-data payload contract.
// Synthetic values only. The browser spec e2e/settings-numbers.spec.js covers
// the mounted app interactions; this file also records the main.jsx
// numberPreferences/scope wiring seam.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import Module from 'node:module';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { buildSync } from 'esbuild';
import {
  NUMBER_PREFERENCES_DEFAULTS, NUMBER_PREFERENCES_VERSION, numberPreferencesStorageKey,
  saveNumberPreferences,
} from '../app/dashboard/preferences.js';
import {
  formatAmount, formatIdentifier, formatPercentage, formatPercentagePoints, formatRatio,
  numberFormatPreview,
} from '../app/dashboard/number-format.js';

const SETTINGS_SOURCE = readFileSync(new URL('../app/dashboard/settings.jsx', import.meta.url), 'utf8');
const MAIN_SOURCE = readFileSync(new URL('../app/dashboard/main.jsx', import.meta.url), 'utf8');

const ALICE = Object.freeze({ user: 'a1b2c3d4e5f60718293a4b5c6d7e8f90', workspace: 'jones-one' });
const BOB = Object.freeze({ user: '0f1e2d3c4b5a69788796a5b4c3d2e1f0', workspace: 'jones-one' });
const ALICE_OTHER_WORKSPACE = Object.freeze({
  user: ALICE.user, workspace: 'jones-two',
});

const testDir = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(testDir, '..');

function loadSettingsForRender() {
  const entry = `
    import { createElement } from 'react';
    import { renderToStaticMarkup } from 'react-dom/server';
    import SettingsPage, { PREFERENCE_KEYS } from './app/dashboard/settings.jsx';
    export { createElement, renderToStaticMarkup, SettingsPage, PREFERENCE_KEYS };
  `;
  const built = buildSync({
    stdin: {
      contents: entry,
      resolveDir: projectRoot,
      loader: 'jsx',
      sourcefile: 'settings-numbers-ui-render-test.jsx',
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
  const filename = path.join(testDir, '__settings_numbers_ui_render_test__.cjs');
  const mod = new Module(filename);
  mod.filename = filename;
  mod.paths = Module._nodeModulePaths(testDir);
  mod._compile(code, filename);
  return mod.exports;
}

const renderModule = loadSettingsForRender();
const h = (...args) => renderModule.createElement(...args);

function memoryStorage(initial = {}) {
  const values = new Map(Object.entries(initial));
  return {
    getItem: (key) => (values.has(key) ? values.get(key) : null),
    setItem: (key, value) => { values.set(key, String(value)); },
    removeItem: (key) => { values.delete(key); },
    value: (key) => values.get(key),
    keys: () => [...values.keys()],
    entries: () => Object.fromEntries(values.entries()),
  };
}

function renderWithStorage(storage, props = {}) {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'window');
  Object.defineProperty(globalThis, 'window', {
    value: { localStorage: storage, location: { hostname: 'settings.example.test' } },
    configurable: true,
    writable: true,
  });
  try {
    return renderModule.renderToStaticMarkup(h(renderModule.SettingsPage, {
      section: 'appearance',
      accessRoles: [],
      accessLoading: false,
      ...props,
    }));
  } finally {
    if (descriptor) Object.defineProperty(globalThis, 'window', descriptor);
    else delete globalThis.window;
  }
}

function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function selectInner(html, ariaLabel) {
  const pattern = new RegExp(
    `<select[^>]*aria-label="${escapeRegExp(ariaLabel)}"[^>]*>([\\s\\S]*?)</select>`,
  );
  const match = pattern.exec(html);
  assert.ok(match, `select "${ariaLabel}" should render`);
  return match[1];
}

function selectedValue(html, ariaLabel) {
  const inner = selectInner(html, ariaLabel);
  const match = /<option value="([^"]*)"[^>]*\bselected(?:="")?/.exec(inner);
  assert.ok(match, `select "${ariaLabel}" should mark one selected option`);
  return match[1]
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#x27;|&#39;/g, "'");
}

function optionValues(html, ariaLabel) {
  return [...selectInner(html, ariaLabel).matchAll(/<option value="([^"]*)"/g)]
    .map((match) => match[1]);
}

function segmentedGroup(html, groupLabel) {
  const pattern = new RegExp(
    `<div[^>]*aria-label="${escapeRegExp(groupLabel)}"[^>]*>([\\s\\S]*?)</div>`,
  );
  const match = pattern.exec(html);
  assert.ok(match, `segmented group "${groupLabel}" should render`);
  return match[1];
}

function buttonPressed(html, groupLabel, buttonLabel) {
  const group = segmentedGroup(html, groupLabel);
  const pattern = new RegExp(
    `<button[^>]*aria-pressed="(true|false)"[^>]*>\\s*${escapeRegExp(buttonLabel)}\\s*</button>`,
  );
  const match = pattern.exec(group);
  assert.ok(match, `button "${buttonLabel}" should render in group "${groupLabel}"`);
  return match[1] === 'true';
}

function previewHtml(html) {
  const match = /<section[^>]*aria-labelledby="settings-numbers-preview-heading"[^>]*>([\s\S]*?)<\/section>/.exec(html);
  assert.ok(match, 'preview region should render');
  return match[0];
}

function previewOutput(html, sampleLabel) {
  const preview = previewHtml(html);
  const pattern = new RegExp(
    `<output[^>]*aria-label="${escapeRegExp(sampleLabel)}: ([^"]*)"[^>]*>([\\s\\S]*?)</output>`,
  );
  const match = pattern.exec(preview);
  assert.ok(match, `preview output for "${sampleLabel}" should render`);
  return {
    accessible: match[1]
      .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"').replace(/&#x27;|&#39;/g, "'"),
    text: match[2]
      .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"').replace(/&#x27;|&#39;/g, "'"),
  };
}

function statusText(html) {
  const matches = [...html.matchAll(/<p role="status" class="settings-status settings-restore-status">([\s\S]*?)<\/p>/g)];
  if (!matches.length) return '';
  return matches[matches.length - 1][1]
    .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&#x27;|&#39;/g, "'");
}

const FULL_STORED = Object.freeze({
  grouping: 'point',
  decimalPlaces: 3,
  display: 'exact',
  currencyDisplay: 'iso-after',
  negativeStyle: 'minus',
  percentDigits: 1,
});

test('acceptance examples and preview samples match the approved Numbers & Currency rules', () => {
  const defaults = numberFormatPreview({});
  assert.equal(defaults.samples.find((sample) => sample.key === 'positive').result.text, 'AED 4,307,094.84');
  assert.equal(defaults.samples.find((sample) => sample.key === 'negative').result.text, 'AED (155,245.80)');
  assert.equal(defaults.samples.find((sample) => sample.key === 'zero').result.text, 'AED 0.00');
  assert.equal(defaults.samples.find((sample) => sample.key === 'count').result.text, '100,100');
  assert.equal(defaults.samples.find((sample) => sample.key === 'ratio').result.text, '17.15%');
  const residual = defaults.samples.find((sample) => sample.key === 'residual').result;
  assert.equal(residual.text, 'AED 0.00');
  assert.equal(residual.accessibleText, 'AED 0.00 (exact AED 0.004)');
  assert.equal(residual.exactText, 'AED 0.004');
  assert.equal(residual.residualNonZero, true);
  assert.equal(defaults.samples.find((sample) => sample.key === 'key').result.text, '00010');

  // Acceptance examples from 03-REPORTS-AND-NUMBERS.md.
  assert.equal(formatAmount('4307094.84').text, '4,307,094.84');
  assert.equal(formatAmount('4307094.84', { grouping: 'point' }).text, '4.307.094,84');
  assert.equal(formatAmount('100100100').text, '100,100,100.00');
  assert.equal(formatAmount('-155245.800000').text, '(155,245.80)');
  assert.equal(formatAmount('-155245.800000', { negativeStyle: 'minus' }).text, '-155,245.80');
  const carry = formatAmount('999.999');
  assert.equal(carry.text, '1,000.00');
  assert.equal(carry.accessibleText, '1,000.00 (exact 999.999)');
  const huge = formatAmount('9007199254740993.01');
  assert.ok(huge.text.endsWith('993.01'));
  assert.equal(formatAmount('0').text, '0.00');
  assert.equal(formatIdentifier('00010').text, '00010');
  assert.equal(formatIdentifier('00010', { grouping: 'indian' }).text, '00010');
  assert.equal(formatRatio('.1715').text, '17.15%');
  assert.equal(formatPercentage('17.15').text, '17.15%');
  assert.equal(formatPercentagePoints('-2').text, '-2.00 pp');

  const point = numberFormatPreview({ grouping: 'point' });
  assert.equal(point.samples.find((sample) => sample.key === 'positive').result.text, 'AED 4.307.094,84');
  assert.equal(point.samples.find((sample) => sample.key === 'key').result.text, '00010');
});

test('scoped stored preferences render into the Numbers & Currency controls and preview', () => {
  const storage = memoryStorage({
    [numberPreferencesStorageKey(ALICE)]: JSON.stringify({
      version: NUMBER_PREFERENCES_VERSION, ...FULL_STORED,
    }),
  });
  const html = renderWithStorage(storage, { numberPreferencesScope: ALICE });

  assert.match(html, /id="settings-numbers-heading"[^>]*>Numbers &amp; Currency</);
  assert.deepEqual(optionValues(html, 'Grouping'), ['comma', 'point', 'space', 'indian', 'none']);
  assert.equal(selectedValue(html, 'Grouping'), 'point');
  assert.deepEqual(
    optionValues(html, 'Decimal places'),
    ['0', '1', '2', '3', '4', '6', 'original', 'currency'],
  );
  assert.equal(selectedValue(html, 'Decimal places'), '3');
  assert.equal(selectedValue(html, 'Currency label'), 'iso-after');
  assert.deepEqual(optionValues(html, 'Percentage decimals'), ['0', '1', '2', '3']);
  assert.equal(selectedValue(html, 'Percentage decimals'), '1');
  assert.equal(buttonPressed(html, 'Display', 'Exact'), true);
  assert.equal(buttonPressed(html, 'Display', 'Compact'), false);
  assert.equal(buttonPressed(html, 'Display', 'Automatic'), false);
  assert.equal(buttonPressed(html, 'Negative amounts', '(1,234.56)'), false);
  assert.equal(buttonPressed(html, 'Negative amounts', '-1,234.56'), true);

  const preview = previewHtml(html);
  assert.match(preview, /Amounts show 3 decimal places; percentages use up to 1\. Counts stay whole\./);
  const positive = previewOutput(html, 'Positive amount · AED');
  assert.equal(positive.text, '4.307.094,840 AED');
  assert.equal(positive.accessible, '4.307.094,840 AED');
  assert.equal(previewOutput(html, 'Negative amount · AED').text, '-155.245,800 AED');
  assert.equal(previewOutput(html, 'Zero amount · AED').text, '0,000 AED');
  assert.equal(previewOutput(html, 'Count · invoice lines').text, '100.100');
  assert.equal(previewOutput(html, 'Ratio · share of total').text, '17,2%');
  const residual = previewOutput(html, 'Tiny residual · AED');
  assert.equal(residual.text, '0,004 AED');
  assert.match(preview, /Exact: 17,15%/);
  assert.equal(previewOutput(html, 'Company key / fiscal year').text, '00010');
  assert.equal(statusText(html), '');
});

test('unscoped render falls back to defaults and main.jsx wires scoped preferences', () => {
  const storage = memoryStorage({
    [numberPreferencesStorageKey(ALICE)]: JSON.stringify({
      version: NUMBER_PREFERENCES_VERSION, ...FULL_STORED,
    }),
  });
  // Standalone SettingsPage without scope props stays unscoped and shows
  // defaults; the mounted shell supplies the explicit myAccess scope and
  // controlled applied preferences (asserted below).
  const unscoped = renderWithStorage(storage, {});
  assert.equal(selectedValue(unscoped, 'Grouping'), NUMBER_PREFERENCES_DEFAULTS.grouping);
  assert.equal(selectedValue(unscoped, 'Decimal places'), String(NUMBER_PREFERENCES_DEFAULTS.decimalPlaces));
  assert.equal(previewOutput(unscoped, 'Positive amount · AED').text, 'AED 4,307,094.84');
  assert.equal(statusText(unscoped), '');

  // Settings accepts the scoped/controlled contract from preferences.js...
  assert.match(SETTINGS_SOURCE, /numberPreferencesScope/);
  assert.match(SETTINGS_SOURCE, /onNumberPreferencesChange/);
  assert.match(SETTINGS_SOURCE, /userKey/);
  assert.match(SETTINGS_SOURCE, /workspaceKey/);
  assert.match(SETTINGS_SOURCE, /saveNumberPreferences\(browserStorage\(\)/);
  assert.match(SETTINGS_SOURCE, /shouldCancelNumberDraftOnEscape\(event, dirty\)/);
  // ...and main.jsx wires the integration: explicit myAccess scope tokens,
  // scoped read, subscriber/storage listeners, controlled Settings props and
  // applied preferences passed to Home/Compare/Area/report pages without the
  // shell writing storage itself. Cross-screen/no-refetch behaviour is proven
  // in e2e/shell-prefs-company-first.spec.js.
  assert.match(MAIN_SOURCE, /scopeFromAccessPayload\(mine\)/);
  assert.match(MAIN_SOURCE, /readShellNumberPreferences\(browserStorage\(\), accessScope\)/);
  assert.match(MAIN_SOURCE, /subscribeNumberPreferences\(/);
  assert.match(MAIN_SOURCE, /numberPreferencesFromStorageEventForScope\(/);
  assert.match(MAIN_SOURCE, /numberPreferencesScope=\{accessScope\}/);
  assert.match(MAIN_SOURCE, /numberPreferences=\{numberPreferences\}/);
  assert.doesNotMatch(MAIN_SOURCE, /writeNumberPreferences|saveNumberPreferences/);
  assert.doesNotMatch(MAIN_SOURCE, /jod-number-format/);
});

test('two users and two workspaces on one device render their own scoped format without leaking', () => {
  const alicePrefs = {
    grouping: 'point', decimalPlaces: 3, display: 'exact',
    currencyDisplay: 'iso-after', negativeStyle: 'minus', percentDigits: 1,
  };
  const bobPrefs = {
    grouping: 'indian', decimalPlaces: 0, display: 'exact',
    currencyDisplay: 'iso-before', negativeStyle: 'accounting', percentDigits: 3,
  };
  const otherWorkspacePrefs = {
    grouping: 'space', decimalPlaces: 4, display: 'exact',
    currencyDisplay: 'iso-before', negativeStyle: 'accounting', percentDigits: 2,
  };
  const storage = memoryStorage({
    [numberPreferencesStorageKey(ALICE)]: JSON.stringify({ version: 1, ...alicePrefs }),
    [numberPreferencesStorageKey(BOB)]: JSON.stringify({ version: 1, ...bobPrefs }),
    [numberPreferencesStorageKey(ALICE_OTHER_WORKSPACE)]: JSON.stringify({
      version: 1, ...otherWorkspacePrefs,
    }),
  });
  assert.equal(new Set(storage.keys()).size, 3);

  const aliceHtml = renderWithStorage(storage, { numberPreferencesScope: ALICE });
  assert.equal(selectedValue(aliceHtml, 'Grouping'), 'point');
  assert.equal(selectedValue(aliceHtml, 'Decimal places'), '3');
  assert.equal(previewOutput(aliceHtml, 'Positive amount · AED').text, '4.307.094,840 AED');

  const bobHtml = renderWithStorage(storage, { numberPreferencesScope: BOB });
  assert.equal(selectedValue(bobHtml, 'Grouping'), 'indian');
  assert.equal(selectedValue(bobHtml, 'Decimal places'), '0');
  assert.equal(previewOutput(bobHtml, 'Positive amount · AED').text, 'AED 43,07,095');
  assert.equal(previewOutput(bobHtml, 'Negative amount · AED').text, 'AED (1,55,246)');
  assert.equal(buttonPressed(bobHtml, 'Negative amounts', '(1,234.56)'), true);
  assert.equal(selectedValue(bobHtml, 'Percentage decimals'), '3');

  const otherHtml = renderWithStorage(storage, { numberPreferencesScope: ALICE_OTHER_WORKSPACE });
  assert.equal(selectedValue(otherHtml, 'Grouping'), 'space');
  assert.equal(selectedValue(otherHtml, 'Decimal places'), '4');
  assert.equal(previewOutput(otherHtml, 'Positive amount · AED').text, 'AED 4\u00A0307\u00A0094,8400');

  // Also accepts the userKey/workspaceKey prop form.
  const byKeys = renderWithStorage(storage, {
    userKey: ALICE.user, workspaceKey: ALICE.workspace,
  });
  assert.equal(selectedValue(byKeys, 'Grouping'), 'point');
  assert.equal(selectedValue(byKeys, 'Decimal places'), '3');
});

test('saved scoped payload keeps only approved fields and never stores transaction data or touches existing preferences', () => {
  const storage = memoryStorage({
    'jod-theme': 'dark', 'jod-menu': 'top', 'jod-header': 'compact',
    'jod-amount-mode': 'compact', 'jod-chart-mode': 'bars', 'jod-density': 'compact',
  });
  const before = storage.entries();
  const saved = saveNumberPreferences(storage, {
    ...FULL_STORED,
    version: 99,
    rows: [{ company: 'S001', amount: '4307094.84', name: 'Synthetic One' }],
    transaction: 'secret row',
  }, ALICE);
  assert.equal(saved.written, true);
  assert.deepEqual(saved.preferences, FULL_STORED);

  const key = numberPreferencesStorageKey(ALICE);
  assert.equal(storage.value(key), JSON.stringify({ version: 1, ...FULL_STORED }));
  const payload = JSON.parse(storage.value(key));
  assert.deepEqual(Object.keys(payload).sort(), [
    'currencyDisplay', 'decimalPlaces', 'display', 'grouping', 'negativeStyle',
    'percentDigits', 'version',
  ]);
  for (const forbidden of ['4307094', '155245', 'Synthetic One', 'S001', 'secret row', 'transaction']) {
    assert.equal(storage.value(key).includes(forbidden), false, `payload must not contain ${forbidden}`);
  }
  for (const [legacyKey, legacyValue] of Object.entries(before)) {
    assert.equal(storage.value(legacyKey), legacyValue, `${legacyKey} must stay untouched`);
  }
  assert.equal(storage.keys().length, Object.keys(before).length + 1);
});

test('corrupt, wrong-version and blocked storage fall back to defaults with honest status', () => {
  const key = numberPreferencesStorageKey(ALICE);
  const corruptCases = [
    ['{not json', 'Saved number preferences were not valid JSON; defaults are shown.'],
    ['', 'Saved number preferences were empty or malformed; defaults are shown.'],
    [JSON.stringify({ version: 2, grouping: 'point' }),
      'Saved number preferences have an unsupported shape or version; defaults are shown.'],
    [JSON.stringify({ grouping: 'point' }),
      'Saved number preferences have an unsupported shape or version; defaults are shown.'],
  ];
  for (const [raw, reason] of corruptCases) {
    const html = renderWithStorage(memoryStorage({ [key]: raw }), { numberPreferencesScope: ALICE });
    assert.equal(selectedValue(html, 'Grouping'), 'comma', raw);
    assert.equal(selectedValue(html, 'Decimal places'), '2', raw);
    assert.equal(previewOutput(html, 'Positive amount · AED').text, 'AED 4,307,094.84', raw);
    assert.equal(statusText(html), reason, raw);
  }

  // Valid version with individually malformed fields: each field falls back
  // independently, and no corrupt banner is shown.
  const repaired = renderWithStorage(memoryStorage({
    [key]: JSON.stringify({
      version: 1, grouping: 'indian', decimalPlaces: 9, display: 'pie',
      currencyDisplay: 'emoji', negativeStyle: 'brackets', percentDigits: 8,
    }),
  }), { numberPreferencesScope: ALICE });
  assert.equal(selectedValue(repaired, 'Grouping'), 'indian');
  assert.equal(selectedValue(repaired, 'Decimal places'), '2');
  assert.equal(selectedValue(repaired, 'Currency label'), 'iso-before');
  assert.equal(selectedValue(repaired, 'Percentage decimals'), '2');
  assert.equal(buttonPressed(repaired, 'Display', 'Exact'), true);
  assert.equal(buttonPressed(repaired, 'Negative amounts', '(1,234.56)'), true);
  assert.equal(statusText(repaired), '');

  const blockedGet = {
    getItem() { throw new Error('blocked'); },
    setItem() { throw new Error('blocked'); },
  };
  const blockedHtml = renderWithStorage(blockedGet, { numberPreferencesScope: ALICE });
  assert.equal(selectedValue(blockedHtml, 'Grouping'), 'comma');
  assert.equal(previewOutput(blockedHtml, 'Positive amount · AED').text, 'AED 4,307,094.84');
  assert.equal(statusText(blockedHtml), 'Preferences storage is blocked; defaults are shown.');

  const unavailableHtml = renderWithStorage(null, { numberPreferencesScope: ALICE });
  assert.equal(selectedValue(unavailableHtml, 'Grouping'), 'comma');
  assert.equal(statusText(unavailableHtml), 'Preferences storage is unavailable; defaults are shown.');

  // A corrupt payload is never overwritten merely by opening Settings.
  const corruptStorage = memoryStorage({ [key]: '{not json' });
  renderWithStorage(corruptStorage, { numberPreferencesScope: ALICE });
  assert.equal(corruptStorage.value(key), '{not json');
});
