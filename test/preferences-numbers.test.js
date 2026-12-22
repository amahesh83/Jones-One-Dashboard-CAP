// Versioned Numbers & Currency preferences: field validation, persistence,
// legacy migration, corrupt/blocked storage fallback, per-user/workspace
// isolation, live save notifications and preservation of existing preferences.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  NUMBER_PREFERENCES_DEFAULTS, NUMBER_PREFERENCES_VERSION, clearNumberPreferences,
  inspectNumberPreferences, migrateNumberPreferences, normalizeNumberPreferences,
  normalizeNumberScope, notifyNumberPreferencesChanged, numberPreferencesFromStorageEvent,
  numberPreferencesStorageKey, readLegacyNumberPreferences, readNumberPreferences,
  readPreferences, resolveNumberPreferenceScope, saveNumberPreferences,
  serializeNumberPreferences, shouldCancelNumberDraftOnEscape, subscribeNumberPreferences,
  writeNumberPreferences, writePreference,
} from '../app/dashboard/preferences.js';

const SETTINGS_SOURCE = readFileSync(new URL('../app/dashboard/settings.jsx', import.meta.url), 'utf8');

const ALICE = Object.freeze({ user: 'alice@example.test', workspace: 'jod-dev.example.test' });
const BOB = Object.freeze({ user: 'bob@example.test', workspace: 'jod-dev.example.test' });
const ALICE_OTHER_WORKSPACE = Object.freeze({
  user: 'alice@example.test', workspace: 'jod-other.example.test',
});

function memoryStorage(initial = {}) {
  const values = new Map(Object.entries(initial));
  return {
    getItem: (key) => (values.has(key) ? values.get(key) : null),
    setItem: (key, value) => { values.set(key, String(value)); },
    removeItem: (key) => { values.delete(key); },
    value: (key) => values.get(key),
    keys: () => [...values.keys()],
  };
}

const FULL = {
  grouping: 'space',
  decimalPlaces: 'original',
  display: 'automatic',
  currencyDisplay: 'symbol',
  negativeStyle: 'minus',
  percentDigits: 3,
};

test('defaults and scope keys are explicit and require both user and workspace', () => {
  assert.equal(NUMBER_PREFERENCES_VERSION, 1);
  assert.deepEqual(NUMBER_PREFERENCES_DEFAULTS, {
    grouping: 'comma',
    decimalPlaces: 2,
    display: 'exact',
    currencyDisplay: 'iso-before',
    negativeStyle: 'accounting',
    percentDigits: 2,
  });
  assert.deepEqual(normalizeNumberPreferences(undefined), NUMBER_PREFERENCES_DEFAULTS);
  const key = numberPreferencesStorageKey(ALICE);
  assert.equal(key, 'jod-number-format:v1:jod-dev.example.test:alice%40example.test');
  assert.notEqual(key, numberPreferencesStorageKey(BOB));
  assert.notEqual(key, numberPreferencesStorageKey(ALICE_OTHER_WORKSPACE));
  assert.equal(
    numberPreferencesStorageKey({ userKey: ' Alice@Example.Test ', workspaceKey: 'JOD-DEV.example.test' }),
    key,
  );
  assert.equal(numberPreferencesStorageKey(null), null);
  assert.equal(numberPreferencesStorageKey({ user: 'alice' }), null);
  assert.equal(numberPreferencesStorageKey({ workspace: 'site' }), null);
  assert.equal(normalizeNumberScope({ user: '   ', workspace: 'x' }), null);
  assert.equal(normalizeNumberScope(null), null);
});

test('all approved preference values round-trip and only validated fields are stored', () => {
  for (const grouping of ['comma', 'point', 'space', 'indian', 'none']) {
    for (const decimalPlaces of [0, 1, 2, 3, 4, 6, 'original', 'currency']) {
      const prefs = normalizeNumberPreferences({ grouping, decimalPlaces });
      assert.equal(prefs.grouping, grouping);
      assert.equal(prefs.decimalPlaces, decimalPlaces);
    }
  }
  assert.deepEqual(normalizeNumberPreferences(FULL), FULL);
  assert.equal(normalizeNumberPreferences({ grouping: false }).grouping, 'none');
  assert.equal(normalizeNumberPreferences({ grouping: 'off' }).grouping, 'none');
  assert.equal(normalizeNumberPreferences({ decimalPlaces: '4' }).decimalPlaces, 4);
  assert.equal(normalizeNumberPreferences({ percentDigits: '0' }).percentDigits, 0);
  assert.equal(normalizeNumberPreferences({ percentDigits: 3 }).percentDigits, 3);

  const storage = memoryStorage();
  const saved = writeNumberPreferences(storage, {
    ...FULL,
    rows: [{ company: 'S001', amount: '4307094.84' }],
    secret: 'not stored',
  }, ALICE);
  assert.equal(saved.written, true);
  assert.deepEqual(saved.preferences, FULL);
  const key = numberPreferencesStorageKey(ALICE);
  assert.deepEqual(JSON.parse(storage.value(key)), {
    version: 1, ...FULL,
  });
  assert.deepEqual(readNumberPreferences(storage, ALICE), FULL);
  assert.equal(storage.keys().length, 1);
  const raw = storage.value(key);
  assert.equal(raw.includes('4307094'), false);
  assert.equal(raw.includes('secret'), false);
  assert.equal(raw.includes('S001'), false);
});

test('each stored field falls back independently when malformed', () => {
  assert.deepEqual(normalizeNumberPreferences({
    grouping: 'roman', decimalPlaces: 5, display: 'pie',
    currencyDisplay: 'emoji', negativeStyle: 'brackets', percentDigits: 9,
  }), NUMBER_PREFERENCES_DEFAULTS);
  assert.deepEqual(normalizeNumberPreferences({
    grouping: 'indian', decimalPlaces: 'nope', display: 'compact',
    currencyDisplay: 'iso-after', negativeStyle: 'bogus', percentDigits: 1,
  }), {
    grouping: 'indian', decimalPlaces: 2, display: 'compact',
    currencyDisplay: 'iso-after', negativeStyle: 'accounting', percentDigits: 1,
  });
  assert.deepEqual(normalizeNumberPreferences('not an object'), NUMBER_PREFERENCES_DEFAULTS);
  assert.deepEqual(normalizeNumberPreferences([1, 2, 3]), NUMBER_PREFERENCES_DEFAULTS);
  const key = numberPreferencesStorageKey(ALICE);
  const repaired = inspectNumberPreferences(memoryStorage({
    [key]: JSON.stringify({
      version: 1, grouping: 'point', decimalPlaces: 9, display: 'compact',
      currencyDisplay: 'emoji', negativeStyle: 'minus', percentDigits: 8,
    }),
  }), ALICE);
  assert.equal(repaired.status, 'stored');
  assert.deepEqual(repaired.preferences, {
    grouping: 'point', decimalPlaces: 2, display: 'compact',
    currencyDisplay: 'iso-before', negativeStyle: 'minus', percentDigits: 2,
  });
});

test('corrupt, wrong-version and blocked storage fall back to defaults without throwing', () => {
  const key = numberPreferencesStorageKey(ALICE);
  for (const raw of ['{not json', '', '[]', 'null', JSON.stringify({ version: 2, grouping: 'point' }),
    JSON.stringify({ grouping: 'point' })]) {
    const result = inspectNumberPreferences(memoryStorage({ [key]: raw }), ALICE);
    assert.equal(result.status, 'corrupt', raw);
    assert.deepEqual(result.preferences, NUMBER_PREFERENCES_DEFAULTS);
    assert.equal(result.present, true);
  }
  const empty = inspectNumberPreferences(memoryStorage(), ALICE);
  assert.equal(empty.status, 'defaults');
  assert.equal(empty.present, false);

  const readBlocked = {
    getItem() { throw new Error('blocked'); },
    setItem() { throw new Error('blocked'); },
  };
  const blockedInspect = inspectNumberPreferences(readBlocked, ALICE);
  assert.equal(blockedInspect.status, 'blocked');
  assert.deepEqual(blockedInspect.preferences, NUMBER_PREFERENCES_DEFAULTS);
  assert.equal(writeNumberPreferences(readBlocked, FULL, ALICE).written, false);
  assert.equal(clearNumberPreferences(readBlocked, ALICE), false);
  assert.deepEqual(writeNumberPreferences({ setItem() { throw new Error('full'); } }, FULL, ALICE), {
    written: false, preferences: FULL, reason: 'blocked',
  });
  assert.equal(inspectNumberPreferences(null, ALICE).status, 'blocked');
  assert.equal(writeNumberPreferences(null, FULL, ALICE).written, false);
});

test('unscoped reads use defaults and writes never persist across unknown users', () => {
  const storage = memoryStorage();
  assert.deepEqual(readNumberPreferences(storage, { workspace: 'site' }), NUMBER_PREFERENCES_DEFAULTS);
  assert.deepEqual(readNumberPreferences(storage, { user: 'alice' }), NUMBER_PREFERENCES_DEFAULTS);
  assert.equal(inspectNumberPreferences(storage, null).status, 'unscoped');
  assert.deepEqual(writeNumberPreferences(storage, FULL, { user: 'alice' }), {
    written: false, preferences: FULL, reason: 'unscoped',
  });
  assert.deepEqual(writeNumberPreferences(storage, FULL, null), {
    written: false, preferences: FULL, reason: 'unscoped',
  });
  assert.equal(clearNumberPreferences(storage, null), false);
  assert.equal(storage.keys().length, 0);
});

test('two users and two workspaces on one device are isolated', () => {
  const storage = memoryStorage();
  const alicePrefs = normalizeNumberPreferences({ grouping: 'point', decimalPlaces: 3, display: 'compact' });
  const bobPrefs = normalizeNumberPreferences({ grouping: 'indian', decimalPlaces: 0, percentDigits: 1 });
  const otherWorkspacePrefs = normalizeNumberPreferences({ grouping: 'space', display: 'automatic' });

  assert.equal(writeNumberPreferences(storage, alicePrefs, ALICE).written, true);
  assert.equal(writeNumberPreferences(storage, bobPrefs, BOB).written, true);
  assert.equal(writeNumberPreferences(storage, otherWorkspacePrefs, ALICE_OTHER_WORKSPACE).written, true);
  assert.equal(storage.keys().length, 3);

  assert.deepEqual(readNumberPreferences(storage, ALICE), alicePrefs);
  assert.deepEqual(readNumberPreferences(storage, BOB), bobPrefs);
  assert.deepEqual(readNumberPreferences(storage, ALICE_OTHER_WORKSPACE), otherWorkspacePrefs);
  assert.deepEqual(readNumberPreferences(storage, { ...ALICE, user: 'carol@example.test' }),
    NUMBER_PREFERENCES_DEFAULTS);

  assert.equal(clearNumberPreferences(storage, ALICE), true);
  assert.deepEqual(readNumberPreferences(storage, ALICE), NUMBER_PREFERENCES_DEFAULTS);
  assert.deepEqual(readNumberPreferences(storage, BOB), bobPrefs);
});

test('legacy amountMode migrates once and existing preferences stay untouched', () => {
  const storage = memoryStorage({
    'jod-theme': 'dark', 'jod-menu': 'top', 'jod-header': 'compact',
    'jod-amount-mode': 'compact', 'jod-chart-mode': 'bars', 'jod-density': 'compact',
    'jod-amount-mode-note': 'ignored',
  });
  const legacy = readLegacyNumberPreferences(storage);
  assert.deepEqual(legacy, { amountMode: 'compact', chartMode: 'bars' });
  const migrated = inspectNumberPreferences(storage, ALICE);
  assert.equal(migrated.status, 'migrated');
  assert.equal(migrated.present, false);
  assert.equal(migrated.preferences.display, 'compact');
  assert.equal(migrated.preferences.grouping, 'comma');
  assert.equal(migrated.legacy.chartMode, 'bars');
  assert.deepEqual(migrateNumberPreferences({ amountMode: 'exact' }).display, 'exact');
  assert.deepEqual(migrateNumberPreferences({ amountMode: 'compact' }).display, 'compact');
  assert.deepEqual(migrateNumberPreferences({ amountMode: 'bogus' }), NUMBER_PREFERENCES_DEFAULTS);
  assert.deepEqual(migrateNumberPreferences(null), NUMBER_PREFERENCES_DEFAULTS);

  assert.equal(readNumberPreferences(storage, ALICE).display, 'compact');
  // Reading the new format never writes or alters legacy keys.
  assert.equal(storage.keys().filter((key) => key.startsWith('jod-number-format')).length, 0);
  assert.deepEqual(readPreferences(storage), {
    theme: 'dark', menu: 'top', header: 'compact',
    amountMode: 'compact', chartMode: 'bars', density: 'compact',
  });
  assert.equal(readPreferences(memoryStorage({ 'jod-amount-mode': 'nonsense' })).amountMode, 'compact');

  // Once a versioned payload exists, legacy amountMode no longer overrides it.
  writeNumberPreferences(storage, { ...NUMBER_PREFERENCES_DEFAULTS, display: 'automatic' }, ALICE);
  assert.equal(readNumberPreferences(storage, ALICE).display, 'automatic');
  assert.equal(storage.value('jod-amount-mode'), 'compact');
  assert.equal(storage.value('jod-chart-mode'), 'bars');
  assert.equal(writePreference(storage, 'chartMode', 'line'), 'line');
  assert.equal(readLegacyNumberPreferences(storage).chartMode, 'line');
});

test('storage events map only matching scoped keys back to preferences', () => {
  const key = numberPreferencesStorageKey(ALICE);
  assert.deepEqual(numberPreferencesFromStorageEvent(key, JSON.stringify({ version: 1, ...FULL }), ALICE), FULL);
  assert.deepEqual(numberPreferencesFromStorageEvent(key, null, ALICE), NUMBER_PREFERENCES_DEFAULTS);
  assert.deepEqual(numberPreferencesFromStorageEvent(key, '{bad', ALICE), NUMBER_PREFERENCES_DEFAULTS);
  assert.deepEqual(numberPreferencesFromStorageEvent(key, JSON.stringify({ version: 99 }), ALICE),
    NUMBER_PREFERENCES_DEFAULTS);
  assert.equal(numberPreferencesFromStorageEvent(key, JSON.stringify({ version: 1 }), BOB), null);
  assert.equal(numberPreferencesFromStorageEvent('jod-other', JSON.stringify({ version: 1 }), ALICE), null);
  assert.equal(numberPreferencesFromStorageEvent(key, '{}', null), null);
});

test('save notifies mounted subscribers once and survives blocked storage or failing listeners', () => {
  const storage = memoryStorage();
  const events = [];
  const unsubscribe = subscribeNumberPreferences((prefs, meta) => events.push({ prefs, meta }));
  const saved = saveNumberPreferences(storage, FULL, ALICE, {}, { source: 'settings' });
  assert.equal(saved.written, true);
  assert.equal(events.length, 1);
  assert.deepEqual(events[0].prefs, FULL);
  assert.equal(events[0].meta.source, 'settings');
  assert.equal(events[0].meta.written, true);
  assert.deepEqual(events[0].meta.scope, { user: 'alice@example.test', workspace: 'jod-dev.example.test' });

  const blocked = { setItem() { throw new Error('blocked'); } };
  const blockedSaved = saveNumberPreferences(blocked, NUMBER_PREFERENCES_DEFAULTS, ALICE);
  assert.equal(blockedSaved.written, false);
  assert.equal(events.length, 2);
  assert.deepEqual(events[1].prefs, NUMBER_PREFERENCES_DEFAULTS);
  assert.equal(events[1].meta.written, false);

  const stopBroken = subscribeNumberPreferences(() => { throw new Error('listener'); });
  const notified = notifyNumberPreferencesChanged({ grouping: 'point' });
  assert.equal(notified.grouping, 'point');
  assert.equal(events.length, 3);
  stopBroken();
  unsubscribe();
  notifyNumberPreferencesChanged(FULL);
  assert.equal(events.length, 3);
  assert.equal(subscribeNumberPreferences('not a function') instanceof Function, true);
});

test('scope uses only explicit user/workspace tokens; hostname is never a fallback', () => {
  const storage = memoryStorage();
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'location');
  Object.defineProperty(globalThis, 'location', {
    value: { hostname: 'jod-dev.example.test' }, configurable: true, writable: true,
  });
  try {
    assert.equal(resolveNumberPreferenceScope(null, 'alice'), null);
    assert.equal(resolveNumberPreferenceScope({ user: 'alice' }), null);
    assert.equal(resolveNumberPreferenceScope({ user: 'alice', workspace: '' }, 'alice', ''), null);
    assert.equal(resolveNumberPreferenceScope({ workspace: 'site' }), null);
    const scope = resolveNumberPreferenceScope(null, 'alice');
    assert.equal(numberPreferencesStorageKey(scope), null);
    assert.equal(inspectNumberPreferences(storage, scope).status, 'unscoped');
    assert.deepEqual(writeNumberPreferences(storage, FULL, scope), {
      written: false, preferences: FULL, reason: 'unscoped',
    });
    assert.equal(saveNumberPreferences(storage, FULL, scope).written, false);
    assert.equal(storage.keys().length, 0);
    assert.deepEqual(resolveNumberPreferenceScope({ user: 'alice', workspace: 'site' }),
      { user: 'alice', workspace: 'site' });
    assert.deepEqual(resolveNumberPreferenceScope(null, 'alice', 'site'),
      { user: 'alice', workspace: 'site' });
    assert.equal(/function resolveNumberPreferenceScope/.test(SETTINGS_SOURCE), false);
    assert.match(SETTINGS_SOURCE, /resolveNumberPreferenceScope/);
    assert.equal(/workspaceKey\s*\?\?\s*host/.test(SETTINGS_SOURCE), false);
  } finally {
    if (descriptor) Object.defineProperty(globalThis, 'location', descriptor);
    else delete globalThis.location;
  }
});

test('Escape cancels drafts except inside a native select', () => {
  assert.equal(shouldCancelNumberDraftOnEscape(
    { key: 'Escape', target: { tagName: 'SELECT' } }, true,
  ), false);
  assert.equal(shouldCancelNumberDraftOnEscape(
    { key: 'Escape', target: { tagName: 'select' } }, true,
  ), false);
  assert.equal(shouldCancelNumberDraftOnEscape(
    { key: 'Escape', target: { tagName: 'INPUT' } }, true,
  ), true);
  assert.equal(shouldCancelNumberDraftOnEscape(
    { key: 'Escape', target: { tagName: 'BUTTON' } }, true,
  ), true);
  assert.equal(shouldCancelNumberDraftOnEscape({ key: 'Escape' }, true), true);
  assert.equal(shouldCancelNumberDraftOnEscape(
    { key: 'Escape', target: { tagName: 'DIV' } }, false,
  ), false);
  assert.equal(shouldCancelNumberDraftOnEscape(
    { key: 'Enter', target: { tagName: 'INPUT' } }, true,
  ), false);
  assert.equal(shouldCancelNumberDraftOnEscape(null, true), false);
  assert.match(SETTINGS_SOURCE, /shouldCancelNumberDraftOnEscape\(event, dirty\)/);
  assert.match(SETTINGS_SOURCE, /onKeyDown=\{onKeyDown\}/);
});

test('serialized payload is rebuilt with only approved fields', () => {
  const payload = JSON.parse(serializeNumberPreferences({
    ...FULL, extra: 'ignored', version: 99, rows: ['x'],
  }));
  assert.deepEqual(payload, { version: 1, ...FULL });
  assert.deepEqual(Object.keys(payload).sort(), [
    'currencyDisplay', 'decimalPlaces', 'display', 'grouping', 'negativeStyle',
    'percentDigits', 'version',
  ]);
});
