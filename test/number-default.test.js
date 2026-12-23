// AUD-39: the app wrote jod-amount-mode=compact on every load, so that value is
// not a choice. A person who never chose a format gets full numbers.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  NUMBER_PREFERENCES_DEFAULTS, inspectAppliedNumberPreferences, numberPreferencesStorageKey, writeNumberPreferences,
} from '../app/dashboard/preferences.js';
import { readShellNumberPreferences } from '../app/dashboard/shell-preferences.js';

const ALICE = { user: 'a'.repeat(32), workspace: 'jones-one' };
const memoryStorage = (initial = {}) => {
  const items = new Map(Object.entries(initial));
  return {
    getItem: (key) => (items.has(key) ? items.get(key) : null),
    setItem: (key, value) => items.set(key, String(value)),
    keys: () => [...items.keys()],
  };
};

test('a browser that only holds the written default shows full numbers, and nothing is rewritten', () => {
  const storage = memoryStorage({ 'jod-amount-mode': 'compact' });
  assert.deepEqual(readShellNumberPreferences(storage, ALICE), NUMBER_PREFERENCES_DEFAULTS);
  assert.equal(inspectAppliedNumberPreferences(storage, ALICE).status, 'defaults');
  assert.deepEqual(storage.keys(), ['jod-amount-mode']);
});

test('a legacy choice of exact amounts is still carried over', () => {
  const storage = memoryStorage({ 'jod-amount-mode': 'exact' });
  assert.equal(readShellNumberPreferences(storage, ALICE).display, 'exact');
  assert.equal(inspectAppliedNumberPreferences(storage, ALICE).status, 'migrated');
});

test('a saved number format wins, compact included', () => {
  const storage = memoryStorage({ 'jod-amount-mode': 'compact' });
  writeNumberPreferences(storage, { ...NUMBER_PREFERENCES_DEFAULTS, display: 'compact' }, ALICE);
  assert.ok(storage.keys().includes(numberPreferencesStorageKey(ALICE)));
  assert.equal(readShellNumberPreferences(storage, ALICE).display, 'compact');
});
