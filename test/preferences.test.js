// Shared display preference rules: approved keys and defaults, safe reads and
// writes, storage-event mapping and document attributes. Pure Node tests.
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  PREFERENCE_DEFAULTS, PREFERENCE_KEYS, applyPreferencesToDocument, normalizePreference,
  preferenceFromStorageEvent, readPreferences, readPreference, writePreference,
} from '../app/dashboard/preferences.js';

function memoryStorage(initial = {}) {
  const values = new Map(Object.entries(initial));
  return {
    getItem: (key) => (values.has(key) ? values.get(key) : null),
    setItem: (key, value) => { values.set(key, String(value)); },
    value: (key) => values.get(key),
  };
}

test('approved keys and defaults keep compatibility with the shell and preferences controls', () => {
  assert.deepEqual(PREFERENCE_KEYS, {
    theme: 'jod-theme',
    menu: 'jod-menu',
    header: 'jod-header',
    amountMode: 'jod-amount-mode',
    chartMode: 'jod-chart-mode',
    density: 'jod-density',
  });
  assert.deepEqual(PREFERENCE_DEFAULTS, {
    theme: 'light', menu: 'left', header: 'regular',
    amountMode: 'compact', chartMode: 'line', density: 'relaxed',
  });
});

test('reads validate stored choices and fall back to defaults for corrupt or unknown values', () => {
  const storage = memoryStorage({
    'jod-theme': 'dark',
    'jod-menu': 'top',
    'jod-header': 'compact',
    'jod-amount-mode': 'exact',
    'jod-chart-mode': 'bars',
    'jod-density': 'compact',
  });
  assert.deepEqual(readPreferences(storage), {
    theme: 'dark', menu: 'top', header: 'compact',
    amountMode: 'exact', chartMode: 'bars', density: 'compact',
  });
  const corrupt = memoryStorage({
    'jod-theme': 'neon', 'jod-menu': 'sideways', 'jod-header': 12,
    'jod-amount-mode': 'full', 'jod-chart-mode': null, 'jod-density': 'wide',
  });
  assert.deepEqual(readPreferences(corrupt), PREFERENCE_DEFAULTS);
  assert.equal(readPreference({ getItem() { throw new Error('blocked'); } }, 'theme'), 'light');
  assert.equal(readPreference(null, 'density'), 'relaxed');
});

test('writes only approved values under the approved key and never throw on blocked storage', () => {
  const storage = memoryStorage();
  assert.equal(writePreference(storage, 'amountMode', 'exact'), 'exact');
  assert.equal(storage.value('jod-amount-mode'), 'exact');
  assert.equal(writePreference(storage, 'chartMode', 'pie'), 'line');
  assert.equal(storage.value('jod-chart-mode'), 'line');
  assert.equal(writePreference(storage, 'unknown', 'x'), undefined);
  assert.equal(writePreference({ setItem() { throw new Error('full'); } }, 'theme', 'dark'), 'dark');
  assert.equal(normalizePreference('menu', 'top'), 'top');
  assert.equal(normalizePreference('menu', 'right'), 'left');
  assert.equal(normalizePreference('nope', 'x'), undefined);
});

test('storage events map back to preference names and restore defaults on removal', () => {
  assert.deepEqual(preferenceFromStorageEvent('jod-amount-mode', 'exact'), { name: 'amountMode', value: 'exact' });
  assert.deepEqual(preferenceFromStorageEvent('jod-density', null), { name: 'density', value: 'relaxed' });
  assert.deepEqual(preferenceFromStorageEvent('jod-theme', 'bogus'), { name: 'theme', value: 'light' });
  assert.equal(preferenceFromStorageEvent('jod-recent-reports', '["invoiced"]'), null);
});

test('document attributes mirror the preferences for styles and charts', () => {
  const attributes = new Map();
  const classes = new Set();
  const root = {
    dataset: {},
    setAttribute: (key, value) => attributes.set(key, String(value)),
    removeAttribute: (key) => attributes.delete(key),
    toggleAttribute: (key, flag) => {
      if (flag) { attributes.set(key, ''); classes.add(key); } else { attributes.delete(key); classes.delete(key); }
    },
  };
  applyPreferencesToDocument({ documentElement: root }, {
    theme: 'dark', amountMode: 'exact', chartMode: 'bars', density: 'compact',
  });
  assert.equal(root.dataset.theme, 'dark');
  assert.equal(attributes.get('data-amount-mode'), 'exact');
  assert.equal(attributes.get('data-chart-mode'), 'bars');
  assert.equal(classes.has('data-dense'), true);

  applyPreferencesToDocument({ documentElement: root }, {
    theme: 'invalid', amountMode: 'invalid', chartMode: 'invalid', density: 'invalid',
  });
  assert.equal(root.dataset.theme, 'light');
  assert.equal(attributes.get('data-amount-mode'), 'compact');
  assert.equal(attributes.get('data-chart-mode'), 'line');
  assert.equal(classes.has('data-dense'), false);
  applyPreferencesToDocument(null, { theme: 'dark' });
});
