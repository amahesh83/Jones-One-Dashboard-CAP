// Saved layout for the new Home: row order, hidden parts, home company and takeover of the old order.
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DEFAULT_ORDER, HOME_LAYOUT_VERSION, PART_IDS, ROW_IDS, effectiveHomeCompany, homeLayoutKey, loadHomeLayout,
  moveRow, normalizeHidden, normalizeHomeCompany, normalizeHomeLayout, normalizeRowOrder, oldHomeOrderKey,
  orderFromOldOrder, partShown, saveHomeLayout, savedHomeCompany, setPartHidden,
} from '../app/dashboard/home-next/layout.js';

function memoryStorage({ values = {}, throwGet = false, throwSet = false } = {}) {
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
  };
}

const HOST = 'home.test';
const KEY = homeLayoutKey(HOST);
const OLD_KEY = oldHomeOrderKey(HOST);

test('the new layout key and the three default rows are the agreed ones', () => {
  assert.equal(KEY, 'jones-one:v4:home-layout:home.test');
  assert.equal(OLD_KEY, 'jones-one:v3:home-overview-order:home.test');
  assert.equal(HOME_LAYOUT_VERSION, 1);
  assert.deepEqual([...ROW_IDS], ['trend', 'companies', 'cards']);
  assert.deepEqual([...DEFAULT_ORDER], ['trend', 'companies', 'cards']);
  assert.deepEqual([...PART_IDS], ['trend', 'attention', 'mix', 'age', 'pins']);
  const fallback = normalizeHomeLayout(null);
  assert.deepEqual(fallback, { order: ['trend', 'companies', 'cards'], hidden: [], homeCompany: '' });
  assert.notEqual(fallback.order, DEFAULT_ORDER);
});

test('normalization ignores unknown and duplicate rows and parts, and keeps a fresh array', () => {
  assert.deepEqual(normalizeRowOrder(['cards', 'bogus', 'cards', 3, null]), ['cards', 'trend', 'companies']);
  assert.deepEqual(normalizeRowOrder(null), ['trend', 'companies', 'cards']);
  assert.deepEqual(normalizeHidden(['pins', 'bogus', 'pins', 4, null]), ['pins']);
  assert.deepEqual(normalizeHidden('pins'), []);
  assert.equal(normalizeHomeCompany(' T001 '), 'T001');
  assert.equal(normalizeHomeCompany(42), '');
  const layout = normalizeHomeLayout({ order: ['cards'], hidden: ['attention', 'trend'], homeCompany: 'T002' });
  assert.deepEqual(layout, { order: ['cards', 'trend', 'companies'], hidden: ['attention', 'trend'], homeCompany: 'T002' });
});

test('moving a row swaps one place and does nothing at the edges or for unknown rows', () => {
  assert.deepEqual(moveRow(DEFAULT_ORDER, 'companies', -1), ['companies', 'trend', 'cards']);
  assert.deepEqual(moveRow(DEFAULT_ORDER, 'cards', -1), ['trend', 'cards', 'companies']);
  assert.deepEqual(moveRow(DEFAULT_ORDER, 'trend', -1), ['trend', 'companies', 'cards']);
  assert.deepEqual(moveRow(DEFAULT_ORDER, 'cards', 1), ['trend', 'companies', 'cards']);
  assert.deepEqual(moveRow(DEFAULT_ORDER, 'bogus', 1), ['trend', 'companies', 'cards']);
  assert.deepEqual(moveRow(DEFAULT_ORDER, 'trend', 0), ['trend', 'companies', 'cards']);
});

test('a part can be hidden and shown again, and unknown parts are ignored', () => {
  assert.deepEqual(setPartHidden([], 'attention', true), ['attention']);
  assert.deepEqual(setPartHidden(['attention'], 'attention', false), []);
  assert.deepEqual(setPartHidden(['attention'], 'bogus', true), ['attention']);
  assert.equal(partShown({ hidden: ['attention'] }, 'attention'), false);
  assert.equal(partShown({ hidden: ['attention'] }, 'trend'), true);
});

test('the layout saves in a versioned envelope and reads back; corrupt values give defaults', () => {
  const storage = memoryStorage();
  const layout = { order: ['cards', 'trend', 'companies'], hidden: ['mix'], homeCompany: 'T001' };
  assert.equal(saveHomeLayout(storage, KEY, layout), true);
  assert.equal(storage.map.get(KEY), JSON.stringify({ version: 1, ...layout }));
  const loaded = loadHomeLayout(storage, KEY, OLD_KEY);
  assert.deepEqual(loaded, { layout, persisted: true, migrated: false });
  for (const raw of ['not json', '{}', JSON.stringify({ version: 2, order: ['cards'] }),
    JSON.stringify({ version: 1, order: 'cards' })]) {
    const bad = loadHomeLayout(memoryStorage({ values: { [KEY]: raw } }), KEY, OLD_KEY);
    assert.equal(bad.persisted, false);
    assert.deepEqual(bad.layout, { order: ['trend', 'companies', 'cards'], hidden: [], homeCompany: '' });
  }
  assert.equal(loadHomeLayout(null, KEY, OLD_KEY).persisted, false);
  assert.equal(loadHomeLayout(memoryStorage({ throwGet: true }), KEY, OLD_KEY).persisted, false);
  assert.equal(saveHomeLayout(memoryStorage({ throwSet: true }), KEY, layout), false);
  assert.equal(saveHomeLayout(null, KEY, layout), false);
});

test('a missing new key takes over a valid old order once, with the old key left unchanged', () => {
  const oldRaw = JSON.stringify({ version: 1, order: ['financials', 'activity', 'indicators', 'coverage', 'pinned'] });
  const storage = memoryStorage({ values: { [OLD_KEY]: oldRaw } });
  const loaded = loadHomeLayout(storage, KEY, OLD_KEY);
  assert.equal(loaded.migrated, true);
  assert.deepEqual(loaded.layout, { order: ['companies', 'trend', 'cards'], hidden: [], homeCompany: '' });
  // The old key is only read here, and the new key written after takeover wins over a later old change.
  assert.equal(storage.map.get(OLD_KEY), oldRaw);
  assert.equal(saveHomeLayout(storage, KEY, loaded.layout), true);
  storage.map.set(OLD_KEY, JSON.stringify({ version: 1, order: ['pinned', 'activity', 'financials', 'indicators', 'coverage'] }));
  assert.deepEqual(loadHomeLayout(storage, KEY, OLD_KEY).layout.order, ['companies', 'trend', 'cards']);
  assert.equal(storage.map.get(OLD_KEY), JSON.stringify({ version: 1, order: ['pinned', 'activity', 'financials', 'indicators', 'coverage'] }));
});

test('old order mapping puts activity, financials and the earlier of pinned and indicators in old order', () => {
  assert.deepEqual(orderFromOldOrder(['pinned', 'activity', 'financials', 'coverage', 'indicators']),
    ['cards', 'trend', 'companies']);
  assert.deepEqual(orderFromOldOrder(['activity', 'financials', 'pinned', 'indicators', 'coverage']),
    ['trend', 'companies', 'cards']);
  assert.deepEqual(orderFromOldOrder(['coverage', 'pinned', 'indicators', 'financials', 'activity']),
    ['cards', 'companies', 'trend']);
  assert.deepEqual(orderFromOldOrder(null), ['cards', 'trend', 'companies']);
});

test('no new key and no valid old key gives the default layout; a corrupt new key does not take over the old one', () => {
  assert.deepEqual(loadHomeLayout(memoryStorage(), KEY, OLD_KEY),
    { layout: { order: ['trend', 'companies', 'cards'], hidden: [], homeCompany: '' }, persisted: false, migrated: false });
  const corrupt = JSON.stringify({ version: 2, order: ['cards'] });
  const oldRaw = JSON.stringify({ version: 1, order: ['pinned', 'activity', 'financials', 'indicators', 'coverage'] });
  const loaded = loadHomeLayout(memoryStorage({ values: { [KEY]: corrupt, [OLD_KEY]: oldRaw } }), KEY, OLD_KEY);
  assert.equal(loaded.migrated, false);
  assert.deepEqual(loaded.layout.order, ['trend', 'companies', 'cards']);
});

test('a home company the user may no longer see is treated as none', () => {
  const companies = [{ code: 'T001' }, { code: 'T002' }];
  assert.equal(effectiveHomeCompany('T002', companies), 'T002');
  assert.equal(effectiveHomeCompany('T009', companies), '');
  assert.equal(effectiveHomeCompany('', companies), '');
  assert.equal(effectiveHomeCompany('T001', null), '');
  assert.equal(effectiveHomeCompany(null, companies), '');
});

test('the saved home company is offered only while it is in the accessible list', () => {
  const companies = [{ code: 'T001' }, { code: 'T002' }];
  const layout = JSON.stringify({ version: 1, order: ['trend'], homeCompany: 'T002' });
  const stored = () => memoryStorage({ values: { [KEY]: layout } });
  assert.equal(savedHomeCompany(stored(), HOST, companies), 'T002');
  assert.equal(savedHomeCompany(stored(), HOST, [{ code: 'T001' }]), '', 'lost access treats it as none');
  assert.equal(savedHomeCompany(stored(), HOST, []), '');
  assert.equal(savedHomeCompany(stored(), HOST, null), '');
  assert.equal(savedHomeCompany(memoryStorage(), HOST, companies), '', 'no saved layout');
  assert.equal(savedHomeCompany(memoryStorage({ values: {
    [KEY]: JSON.stringify({ version: 1, order: ['trend'], homeCompany: 'T999' }),
  } }), HOST, companies), '', 'inaccessible saved company');
  assert.equal(savedHomeCompany(memoryStorage({ values: { [KEY]: 'not json' } }), HOST, companies), '');
  assert.equal(savedHomeCompany(null, HOST, companies), '', 'blocked storage');
  // The old key alone carries no home company and reading never writes the new key.
  const oldOnly = memoryStorage({ values: { [OLD_KEY]: JSON.stringify({ version: 1, order: ['financials'] }) } });
  assert.equal(savedHomeCompany(oldOnly, HOST, companies), '');
  assert.equal(oldOnly.map.has(KEY), false);
});
