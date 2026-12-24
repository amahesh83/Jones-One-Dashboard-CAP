// The Home section order model and safe persistence for the V3 "Customise Home" dialog.
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DEFAULT_ORDER,
  SECTION_IDS,
  STORAGE_VERSION,
  clearOrder,
  loadOrder,
  moveSection,
  normalizeOrder,
  saveOrder,
} from '../app/dashboard/home-layout.js';

const KEY = 'jod.home.sections';

// A minimal localStorage-like store; options make getItem/setItem/removeItem throw.
function memoryStorage({ values = {}, throwGet = false, throwSet = false, throwRemove = false } = {}) {
  const map = new Map(Object.entries(values));
  return {
    map,
    getItem(key) {
      if (throwGet) throw new Error('blocked');
      return map.has(key) ? map.get(key) : null;
    },
    setItem(key, value) {
      if (throwSet) throw new Error('quota');
      map.set(key, String(value));
    },
    removeItem(key) {
      if (throwRemove) throw new Error('blocked');
      map.delete(key);
    },
  };
}

test('default order and ids are frozen and in the agreed order', () => {
  assert.deepEqual([...DEFAULT_ORDER], ['figures', 'insights', 'attention', 'areas']);
  assert.deepEqual([...SECTION_IDS], ['figures', 'insights', 'attention', 'areas']);
  assert.equal(Object.isFrozen(DEFAULT_ORDER), true);
  assert.equal(Object.isFrozen(SECTION_IDS), true);
  assert.equal(STORAGE_VERSION, 1);
});

test('normalizeOrder returns a fresh array for every call', () => {
  const a = normalizeOrder(DEFAULT_ORDER);
  const b = normalizeOrder(DEFAULT_ORDER);
  assert.deepEqual(a, [...DEFAULT_ORDER]);
  assert.notEqual(a, DEFAULT_ORDER);
  assert.notEqual(a, b);
  a.push('extra');
  assert.deepEqual(b, [...DEFAULT_ORDER]);
  assert.deepEqual([...DEFAULT_ORDER], ['figures', 'insights', 'attention', 'areas']);
});

test('normalizeOrder ignores unknowns, duplicates and non-strings and appends missing ids in default order', () => {
  assert.deepEqual(normalizeOrder(['areas', 'figures']), ['areas', 'figures', 'insights', 'attention']);
  assert.deepEqual(normalizeOrder(['areas', 'bogus', 'areas', 42, null, { id: 'insights' }, 'attention']), ['areas', 'attention', 'figures', 'insights']);
  assert.deepEqual(normalizeOrder([]), [...DEFAULT_ORDER]);
});

test('normalizeOrder falls back to a fresh default copy for non-arrays', () => {
  for (const value of [undefined, null, 'figures', 3, { 0: 'areas', length: 1 }, true]) {
    const order = normalizeOrder(value);
    assert.deepEqual(order, [...DEFAULT_ORDER]);
    assert.notEqual(order, DEFAULT_ORDER);
  }
});

test('moveSection swaps one place up and down', () => {
  assert.deepEqual(moveSection(DEFAULT_ORDER, 'attention', -1), ['figures', 'attention', 'insights', 'areas']);
  assert.deepEqual(moveSection(DEFAULT_ORDER, 'insights', 1), ['figures', 'attention', 'insights', 'areas']);
  assert.deepEqual(moveSection(['areas', 'figures', 'insights', 'attention'], 'areas', 1), ['figures', 'areas', 'insights', 'attention']);
});

test('moveSection leaves the normalized copy unchanged at edges, for unknown ids and invalid directions', () => {
  assert.deepEqual(moveSection(DEFAULT_ORDER, 'figures', -1), [...DEFAULT_ORDER]);
  assert.deepEqual(moveSection(DEFAULT_ORDER, 'areas', 1), [...DEFAULT_ORDER]);
  assert.deepEqual(moveSection(DEFAULT_ORDER, 'bogus', -1), [...DEFAULT_ORDER]);
  assert.deepEqual(moveSection(DEFAULT_ORDER, null, 1), [...DEFAULT_ORDER]);
  assert.deepEqual(moveSection(DEFAULT_ORDER, 'insights', 0), [...DEFAULT_ORDER]);
  assert.deepEqual(moveSection(DEFAULT_ORDER, 'insights', 2), [...DEFAULT_ORDER]);
  assert.deepEqual(moveSection(DEFAULT_ORDER, 'insights', 'up'), [...DEFAULT_ORDER]);
});

test('moveSection normalizes first and never mutates the input', () => {
  const input = ['areas', 'bogus', 'areas'];
  const snapshot = [...input];
  assert.deepEqual(moveSection(input, 'areas', 1), ['figures', 'areas', 'insights', 'attention']);
  assert.deepEqual(input, snapshot);
  const edge = moveSection(DEFAULT_ORDER, 'figures', -1);
  assert.notEqual(edge, DEFAULT_ORDER);
  assert.deepEqual([...DEFAULT_ORDER], ['figures', 'insights', 'attention', 'areas']);
});

test('saveOrder writes the versioned envelope and loadOrder reads it back', () => {
  const storage = memoryStorage();
  assert.equal(saveOrder(storage, KEY, ['areas', 'figures']), true);
  assert.equal(storage.map.get(KEY), JSON.stringify({ version: STORAGE_VERSION, order: ['areas', 'figures', 'insights', 'attention'] }));
  const loaded = loadOrder(storage, KEY);
  assert.deepEqual(loaded.order, ['areas', 'figures', 'insights', 'attention']);
  assert.equal(loaded.persisted, true);
});

test('a valid envelope gets its order cleaned and still reports persisted: true', () => {
  const storage = memoryStorage({
    values: { [KEY]: JSON.stringify({ version: 1, order: ['attention', 'attention', 'bogus', 7, 'figures'] }) },
  });
  const loaded = loadOrder(storage, KEY);
  assert.deepEqual(loaded.order, ['attention', 'figures', 'insights', 'areas']);
  assert.equal(loaded.persisted, true);
});

test('loadOrder falls back with persisted: false for missing, null or corrupt entries', () => {
  const missing = loadOrder(memoryStorage(), KEY);
  assert.deepEqual(missing, { order: [...DEFAULT_ORDER], persisted: false });
  for (const raw of [null, '', 'not json', '{', 'null', '[]', '"text"', '42', 'true']) {
    const storage = memoryStorage({ values: { [KEY]: raw } });
    const loaded = loadOrder(storage, KEY);
    assert.deepEqual(loaded, { order: [...DEFAULT_ORDER], persisted: false }, `raw: ${raw}`);
  }
  // getItem returning undefined is treated like a missing key.
  const loaded = loadOrder({ getItem: () => undefined, setItem() {} }, KEY);
  assert.deepEqual(loaded, { order: [...DEFAULT_ORDER], persisted: false });
});

test('loadOrder rejects wrong version and wrong shape', () => {
  const bad = [
    { version: 2, order: ['areas', 'figures', 'insights', 'attention'] },
    { version: '1', order: ['areas', 'figures', 'insights', 'attention'] },
    { order: ['areas', 'figures', 'insights', 'attention'] },
    { version: 1 },
    { version: 1, order: 'areas' },
    { version: 1, order: null },
    { version: 1, order: { 0: 'areas' } },
    [],
  ];
  for (const envelope of bad) {
    const storage = memoryStorage({ values: { [KEY]: JSON.stringify(envelope) } });
    const loaded = loadOrder(storage, KEY);
    assert.deepEqual(loaded, { order: [...DEFAULT_ORDER], persisted: false }, JSON.stringify(envelope));
  }
});

test('loadOrder never throws when storage throws or is missing', () => {
  const throwing = loadOrder(memoryStorage({ throwGet: true }), KEY);
  assert.deepEqual(throwing, { order: [...DEFAULT_ORDER], persisted: false });
  for (const storage of [undefined, null, {}, { getItem: 3 }]) {
    assert.deepEqual(loadOrder(storage, KEY), { order: [...DEFAULT_ORDER], persisted: false });
  }
});

test('saveOrder normalizes input and returns false when storage fails or is missing', () => {
  const storage = memoryStorage();
  assert.equal(saveOrder(storage, KEY, ['bogus', 'areas', 'areas', 5]), true);
  assert.equal(storage.map.get(KEY), JSON.stringify({ version: 1, order: ['areas', 'figures', 'insights', 'attention'] }));

  const quota = memoryStorage({ throwSet: true });
  assert.equal(saveOrder(quota, KEY, DEFAULT_ORDER), false);
  for (const bad of [undefined, null, {}, { setItem: 'nope' }]) {
    assert.equal(saveOrder(bad, KEY, DEFAULT_ORDER), false);
  }
});

test('clearOrder removes the key and returns false on failure', () => {
  const storage = memoryStorage({ values: { [KEY]: JSON.stringify({ version: 1, order: [...DEFAULT_ORDER] }) } });
  assert.equal(clearOrder(storage, KEY), true);
  assert.equal(storage.map.has(KEY), false);
  const loaded = loadOrder(storage, KEY);
  assert.deepEqual(loaded, { order: [...DEFAULT_ORDER], persisted: false });

  assert.equal(clearOrder(memoryStorage({ throwRemove: true }), KEY), false);
  for (const bad of [undefined, null, {}, { removeItem: 1 }]) {
    assert.equal(clearOrder(bad, KEY), false);
  }
});
