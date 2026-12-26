// Shell integration for Numbers & Currency preferences: explicit myAccess
// token extraction (delivered userKey/workspaceKey), scoped read/notification/
// storage-event filtering and main.jsx wiring. Pure helpers only; synthetic
// tokens with the real shape: 32-hex user digest and workspace 'jones-one'.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  NUMBER_PREFERENCES_DEFAULTS, NUMBER_PREFERENCES_VERSION, numberPreferencesStorageKey,
  serializeNumberPreferences,
} from '../app/dashboard/preferences.js';
import {
  acceptNumberPreferencesNotification, numberPreferencesFromStorageEventForScope,
  readShellNumberPreferences, scopeFromAccessPayload, shellScopeKey,
} from '../app/dashboard/shell-preferences.js';

const ALICE_HEX = 'a1b2c3d4e5f60718293a4b5c6d7e8f90';
const BOB_HEX = '0f1e2d3c4b5a69788796a5b4c3d2e1f0';
const ALICE = Object.freeze({ user: ALICE_HEX, workspace: 'jones-one' });
const BOB = Object.freeze({ user: BOB_HEX, workspace: 'jones-one' });
const ALICE_OTHER_WORKSPACE = Object.freeze({
  user: ALICE_HEX, workspace: 'jones-two',
});
const MAIN_SOURCE = readFileSync(new URL('../app/dashboard/main.jsx', import.meta.url), 'utf8');

const FULL = Object.freeze({
  grouping: 'point',
  decimalPlaces: 3,
  display: 'exact',
  currencyDisplay: 'iso-after',
  negativeStyle: 'minus',
  percentDigits: 1,
});

function memoryStorage(initial = {}) {
  const values = new Map(Object.entries(initial));
  return {
    getItem: (key) => (values.has(key) ? values.get(key) : null),
    setItem: (key, value) => { values.set(key, String(value)); },
    removeItem: (key) => { values.delete(key); },
    keys: () => [...values.keys()],
  };
}

test('scopeFromAccessPayload accepts only explicit user/workspace tokens from myAccess', () => {
  // Real myAccess response shape: top-level userKey and workspaceKey.
  assert.match(ALICE.user, /^[0-9a-f]{32}$/);
  assert.match(BOB.user, /^[0-9a-f]{32}$/);
  assert.deepEqual(
    scopeFromAccessPayload({ roles: ['DASH_Viewer'], userKey: ` ${ALICE_HEX.toUpperCase()} `, workspaceKey: ' JONES-ONE ' }),
    ALICE,
  );
  // Documented nested host-profile alternative: user.key / workspace.key.
  assert.deepEqual(
    scopeFromAccessPayload({ roles: [], user: { key: BOB.user }, workspace: { key: 'jones-one' } }),
    BOB,
  );
  // Top-level fields win over nested fields.
  assert.deepEqual(
    scopeFromAccessPayload({
      userKey: ALICE.user, workspaceKey: ALICE.workspace,
      user: { key: BOB.user }, workspace: { key: 'jones-two' },
    }),
    ALICE,
  );

  // Both tokens are required; partial, blank, non-string or over-long tokens
  // stay unscoped (never derived from hostname, roles, display names, e-mail).
  for (const invalid of [
    null, undefined, 'alice', 42, [], {},
    { roles: ['DASH_Admin'] },
    { roles: ['DASH_Viewer'], displayName: 'Alice Example', name: 'Alice', email: 'alice@example.test' },
    { userKey: null, workspaceKey: ALICE.workspace },
    { userKey: ALICE.user, workspaceKey: null },
    { userKey: ALICE.user },
    { workspaceKey: ALICE.workspace },
    { userKey: ALICE.user, workspaceKey: '' },
    { userKey: '   ', workspaceKey: ALICE.workspace },
    { userKey: ALICE.user, workspaceKey: 7 },
    { userKey: 'u'.repeat(201), workspaceKey: ALICE.workspace },
    { userKey: ALICE.user, workspaceKey: 'w'.repeat(201) },
    { user: { key: '' }, workspace: { key: ALICE.workspace } },
    { user: { key: ALICE.user }, workspace: {} },
  ]) {
    assert.equal(scopeFromAccessPayload(invalid), null, JSON.stringify(invalid));
  }
});

test('storage keys carry only the explicit workspace and user tokens', () => {
  const key = numberPreferencesStorageKey(ALICE);
  assert.equal(key, `jod-number-format:v1:jones-one:${ALICE.user}`);
  assert.equal(key.includes('@'), false);
  assert.equal(key.includes('example.test'), false);
  assert.equal(key.includes('localhost'), false);
  assert.notEqual(numberPreferencesStorageKey(ALICE), numberPreferencesStorageKey(ALICE_OTHER_WORKSPACE));
});

test('shellScopeKey is stable, canonical and distinct per user and workspace', () => {
  assert.equal(shellScopeKey(null), '');
  assert.equal(shellScopeKey({ user: 'alice' }), '');
  assert.equal(shellScopeKey(ALICE), shellScopeKey({ userKey: ` ${ALICE_HEX.toUpperCase()} `, workspaceKey: ' JONES-ONE ' }));
  assert.notEqual(shellScopeKey(ALICE), shellScopeKey(BOB));
  assert.notEqual(shellScopeKey(ALICE), shellScopeKey(ALICE_OTHER_WORKSPACE));
});

test('readShellNumberPreferences reads only the explicit scope and falls back safely', () => {
  const aliceKey = numberPreferencesStorageKey(ALICE);
  const bobKey = numberPreferencesStorageKey(BOB);
  const storage = memoryStorage({
    [aliceKey]: JSON.stringify({ version: NUMBER_PREFERENCES_VERSION, ...FULL }),
    [bobKey]: JSON.stringify({ version: 1, grouping: 'indian', decimalPlaces: 0 }),
    'jod-amount-mode': 'compact',
  });

  assert.deepEqual(readShellNumberPreferences(storage, ALICE), FULL);
  assert.deepEqual(readShellNumberPreferences(storage, { userKey: ALICE.user, workspaceKey: ALICE.workspace }), FULL);
  // Unscoped reads return defaults and ignore the legacy key too (in-tab only).
  assert.deepEqual(readShellNumberPreferences(storage, null), NUMBER_PREFERENCES_DEFAULTS);
  assert.deepEqual(readShellNumberPreferences(storage, { user: ALICE.user }), NUMBER_PREFERENCES_DEFAULTS);
  assert.deepEqual(readShellNumberPreferences(storage, {}), NUMBER_PREFERENCES_DEFAULTS);
  // Another user/workspace never sees Alice's stored payload.
  const bobOnly = memoryStorage({
    [aliceKey]: JSON.stringify({ version: 1, ...FULL }),
  });
  assert.deepEqual(readShellNumberPreferences(bobOnly, BOB), NUMBER_PREFERENCES_DEFAULTS);
  assert.deepEqual(readShellNumberPreferences(bobOnly, ALICE_OTHER_WORKSPACE), NUMBER_PREFERENCES_DEFAULTS);

  // Corrupt, wrong-version and blocked storage fall back to defaults.
  for (const raw of ['{bad json', '', JSON.stringify({ version: 2, grouping: 'point' }), '{}']) {
    const corrupt = memoryStorage({ [aliceKey]: raw });
    assert.deepEqual(readShellNumberPreferences(corrupt, ALICE), NUMBER_PREFERENCES_DEFAULTS, raw);
  }
  const blocked = {
    getItem() { throw new Error('blocked'); },
    setItem() { throw new Error('blocked'); },
  };
  assert.deepEqual(readShellNumberPreferences(blocked, ALICE), NUMBER_PREFERENCES_DEFAULTS);
  assert.deepEqual(readShellNumberPreferences(null, ALICE), NUMBER_PREFERENCES_DEFAULTS);
});

test('save notifications apply only for the matching explicit scope', () => {
  assert.deepEqual(acceptNumberPreferencesNotification(FULL, { scope: ALICE }, ALICE), FULL);
  assert.deepEqual(
    acceptNumberPreferencesNotification(FULL, { scope: { userKey: ALICE.user, workspaceKey: ALICE.workspace } }, ALICE),
    FULL,
  );
  // Another user or workspace in the same tab cannot change this display.
  assert.equal(acceptNumberPreferencesNotification(FULL, { scope: BOB }, ALICE), null);
  assert.equal(acceptNumberPreferencesNotification(FULL, { scope: ALICE_OTHER_WORKSPACE }, ALICE), null);
  // Unscoped save cannot change a scoped shell; scoped save cannot leak to an
  // unscoped shell (stale card after identity change).
  assert.equal(acceptNumberPreferencesNotification(FULL, { scope: null }, ALICE), null);
  assert.equal(acceptNumberPreferencesNotification(FULL, {}, ALICE), null);
  assert.equal(acceptNumberPreferencesNotification(FULL, { scope: ALICE }, null), null);
  // Matching unscoped saves still apply immediately in-tab.
  assert.deepEqual(acceptNumberPreferencesNotification(FULL, { scope: null }, null), FULL);
  assert.deepEqual(acceptNumberPreferencesNotification(FULL, {}, null), FULL);
  // Unknown fields are dropped by normalization.
  assert.deepEqual(
    acceptNumberPreferencesNotification({ ...FULL, rows: [{ amount: '1.00' }] }, { scope: ALICE }, ALICE),
    FULL,
  );
});

test('storage events apply only for the current explicit scope key', () => {
  const aliceKey = numberPreferencesStorageKey(ALICE);
  const bobKey = numberPreferencesStorageKey(BOB);
  const event = (key, newValue) => ({ key, newValue });

  assert.deepEqual(
    numberPreferencesFromStorageEventForScope(
      event(aliceKey, serializeNumberPreferences(FULL)), ALICE,
    ),
    FULL,
  );
  // Removing or corrupting the current key falls back to defaults.
  assert.deepEqual(
    numberPreferencesFromStorageEventForScope(event(aliceKey, null), ALICE),
    NUMBER_PREFERENCES_DEFAULTS,
  );
  assert.deepEqual(
    numberPreferencesFromStorageEventForScope(event(aliceKey, '{bad'), ALICE),
    NUMBER_PREFERENCES_DEFAULTS,
  );
  // Another user's/workspace's key or an unrelated key is ignored.
  assert.equal(
    numberPreferencesFromStorageEventForScope(event(bobKey, serializeNumberPreferences(FULL)), ALICE),
    null,
  );
  assert.equal(
    numberPreferencesFromStorageEventForScope(
      event(numberPreferencesStorageKey(ALICE_OTHER_WORKSPACE), serializeNumberPreferences(FULL)), ALICE,
    ),
    null,
  );
  assert.equal(
    numberPreferencesFromStorageEventForScope(event('jod-theme', 'dark'), ALICE),
    null,
  );
  // Unscoped shells ignore every storage event; malformed events are ignored.
  assert.equal(
    numberPreferencesFromStorageEventForScope(event(aliceKey, serializeNumberPreferences(FULL)), null),
    null,
  );
  assert.equal(numberPreferencesFromStorageEventForScope(event(aliceKey, '{}'), { user: ALICE.user }), null);
  assert.equal(numberPreferencesFromStorageEventForScope(null, ALICE), null);
});

test('main.jsx wires scoped applied preferences to Settings and display pages without writing', () => {
  // Explicit myAccess token extraction and scope-change reset from storage.
  assert.match(MAIN_SOURCE, /scopeFromAccessPayload\(mine\)/);
  assert.match(MAIN_SOURCE, /readShellNumberPreferences\(browserStorage\(\), accessScope\)/);
  assert.match(MAIN_SOURCE, /\}, \[accessScope\]\);/);
  // Same-tab notifications and cross-tab storage events with cleanup.
  assert.match(MAIN_SOURCE, /subscribeNumberPreferences\(\(next, meta\) =>/);
  assert.match(MAIN_SOURCE, /acceptNumberPreferencesNotification\(next, meta, accessScopeRef\.current\)/);
  assert.match(MAIN_SOURCE, /numberPreferencesFromStorageEventForScope\(event, accessScopeRef\.current\)/);
  assert.match(MAIN_SOURCE, /removeEventListener\('storage', onNumberStorage\)/);
  assert.match(MAIN_SOURCE, /unsubscribe\(\);/);
  // Settings gets the controlled applied value, explicit scope and change callback.
  assert.match(MAIN_SOURCE, /numberPreferencesScope=\{accessScope\}/);
  assert.match(MAIN_SOURCE, /onNumberPreferencesChange=\{updateNumberPreferences\}/);
  assert.match(MAIN_SOURCE, /key=\{accessScopeKey\}/);
  // Home, Compare, Area and generic report pages receive the applied preferences.
  for (const tag of ['HomeNextPage', 'HomePage', 'CompareCompaniesPage', 'AreaPage', 'PageComponent']) {
    const start = MAIN_SOURCE.indexOf(`<${tag}`);
    assert.ok(start >= 0, `${tag} renders`);
    const end = MAIN_SOURCE.indexOf('/>', start);
    const element = MAIN_SOURCE.slice(start, end);
    assert.match(element, /numberPreferences=\{numberPreferences\}/, `${tag} receives numberPreferences`);
    // Existing legacy display props remain intact.
    if (tag === 'HomeNextPage' || tag === 'HomePage' || tag === 'CompareCompaniesPage') {
      assert.match(element, /amountMode=\{amountMode\}/, `${tag} keeps amountMode`);
    }
    if (tag === 'HomeNextPage') {
      assert.match(element, /chartMode=\{chartMode\}/, `${tag} receives chartMode`);
      assert.match(element, /groupEur=\{groupEur\}/, `${tag} receives groupEur`);
    }
  }
  const settingsStart = MAIN_SOURCE.indexOf('<SettingsPage');
  const settingsEnd = MAIN_SOURCE.indexOf('/>', settingsStart);
  const settingsElement = MAIN_SOURCE.slice(settingsStart, settingsEnd);
  assert.match(settingsElement, /numberPreferences=\{numberPreferences\}/);
  assert.match(settingsElement, /amountMode=\{amountMode\}/);
  assert.match(settingsElement, /chartMode=\{chartMode\}/);
  assert.match(settingsElement, /density=\{density\}/);
  assert.match(settingsElement, /accessRoles=\{roles\}/);
  // The shell only reads/subscribes; persistence happens inside Settings' Save.
  assert.doesNotMatch(MAIN_SOURCE, /writeNumberPreferences|saveNumberPreferences|clearNumberPreferences/);
  assert.doesNotMatch(MAIN_SOURCE, /jod-number-format/);
});
