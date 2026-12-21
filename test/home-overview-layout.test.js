// Unit tests for the Jones One target Overview section order model.
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  OVERVIEW_DEFAULT_ORDER,
  OVERVIEW_SECTION_IDS,
  OVERVIEW_STORAGE_VERSION,
  clearOverviewOrder,
  loadOverviewOrder,
  moveOverviewSection,
  normalizeOverviewOrder,
  saveOverviewOrder,
  singleCurrencyOrder,
} from '../app/dashboard/home-layout.js';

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

const KEY = 'jones-one:v3:home-overview-order:test';

test('overview default order is the approved mixed/All five-section order', () => {
  assert.deepEqual([...OVERVIEW_DEFAULT_ORDER], ['indicators', 'activity', 'financials', 'coverage', 'pinned']);
  assert.deepEqual([...OVERVIEW_SECTION_IDS], [...OVERVIEW_DEFAULT_ORDER]);
  assert.equal(OVERVIEW_STORAGE_VERSION, 1);
  assert.equal(Object.isFrozen(OVERVIEW_DEFAULT_ORDER), true);
});

test('normalizeOverviewOrder ignores unknowns/duplicates and appends missing ids in default order', () => {
  assert.deepEqual(normalizeOverviewOrder(['pinned', 'indicators']), ['pinned', 'indicators', 'activity', 'financials', 'coverage']);
  assert.deepEqual(normalizeOverviewOrder(['bogus', 'pinned', 'pinned', 3, null]), ['pinned', 'indicators', 'activity', 'financials', 'coverage']);
  assert.deepEqual(normalizeOverviewOrder(null), [...OVERVIEW_DEFAULT_ORDER]);
  assert.notEqual(normalizeOverviewOrder(null), OVERVIEW_DEFAULT_ORDER);
});

test('moveOverviewSection swaps one step and is a no-op at edges or for unknown ids', () => {
  assert.deepEqual(moveOverviewSection(OVERVIEW_DEFAULT_ORDER, 'activity', -1), ['activity', 'indicators', 'financials', 'coverage', 'pinned']);
  assert.deepEqual(moveOverviewSection(OVERVIEW_DEFAULT_ORDER, 'indicators', -1), [...OVERVIEW_DEFAULT_ORDER]);
  assert.deepEqual(moveOverviewSection(OVERVIEW_DEFAULT_ORDER, 'pinned', 1), [...OVERVIEW_DEFAULT_ORDER]);
  assert.deepEqual(moveOverviewSection(OVERVIEW_DEFAULT_ORDER, 'bogus', 1), [...OVERVIEW_DEFAULT_ORDER]);
  assert.deepEqual(moveOverviewSection(OVERVIEW_DEFAULT_ORDER, 'activity', 0), [...OVERVIEW_DEFAULT_ORDER]);
});

test('single currency moves financials and same-currency comparison ahead of activity by default', () => {
  assert.deepEqual(singleCurrencyOrder(OVERVIEW_DEFAULT_ORDER, false), ['financials', 'activity', 'indicators', 'coverage', 'pinned']);
  // A saved personal order is respected exactly as the user arranged it.
  assert.deepEqual(singleCurrencyOrder(['activity', 'indicators', 'financials', 'coverage', 'pinned'], true),
    ['activity', 'indicators', 'financials', 'coverage', 'pinned']);
  assert.deepEqual(singleCurrencyOrder(['pinned', 'activity', 'coverage', 'financials', 'indicators'], true),
    ['pinned', 'activity', 'coverage', 'financials', 'indicators']);
});

test('overview order persists in a versioned envelope and fails safely', () => {
  const storage = memoryStorage();
  assert.equal(saveOverviewOrder(storage, KEY, ['pinned', 'indicators']), true);
  assert.equal(storage.map.get(KEY), JSON.stringify({ version: 1, order: ['pinned', 'indicators', 'activity', 'financials', 'coverage'] }));
  const loaded = loadOverviewOrder(storage, KEY);
  assert.deepEqual(loaded.order, ['pinned', 'indicators', 'activity', 'financials', 'coverage']);
  assert.equal(loaded.persisted, true);
  assert.equal(clearOverviewOrder(storage, KEY), true);
  assert.deepEqual(loadOverviewOrder(storage, KEY), { order: [...OVERVIEW_DEFAULT_ORDER], persisted: false });
  for (const raw of [null, 'not json', JSON.stringify({ version: 2, order: ['pinned'] })]) {
    const bad = loadOverviewOrder(memoryStorage({ values: { [KEY]: raw } }), KEY);
    assert.deepEqual(bad, { order: [...OVERVIEW_DEFAULT_ORDER], persisted: false });
  }
  assert.deepEqual(loadOverviewOrder(null, KEY), { order: [...OVERVIEW_DEFAULT_ORDER], persisted: false });
  assert.equal(saveOverviewOrder(memoryStorage({ throwSet: true }), KEY, ['pinned']), false);
  assert.equal(clearOverviewOrder(memoryStorage({ throwRemove: true }), KEY), false);
});
