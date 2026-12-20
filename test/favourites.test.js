// Shared favourites helpers: canonical pinned report ids, legacy migration and
// safe storage. Pure Node tests; no rows, amounts or secrets are stored.
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  PINNED_LIMIT, PINNED_REPORTS_KEY, loadPinnedIds, normalizePinnedIds, savePinnedIds, togglePinnedId,
} from '../app/dashboard/favourites.js';

function memoryStorage(initial = {}) {
  const values = new Map(Object.entries(initial));
  return {
    getItem: (key) => (values.has(key) ? values.get(key) : null),
    setItem: (key, value) => { values.set(key, String(value)); },
    value: (key) => values.get(key),
  };
}

const VALID = ['invoiced', 'paid', 'po-overview', 'po-counts'];

test('pinned report ids dedupe, keep only valid report ids and cap at the approved limit', () => {
  assert.equal(PINNED_REPORTS_KEY, 'jod-pinned-reports');
  assert.equal(PINNED_LIMIT, 20);
  assert.deepEqual(normalizePinnedIds(['invoiced', 'invoiced', 'bad', 12, 'paid'], VALID), ['invoiced', 'paid']);
  const many = Array.from({ length: 25 }, (_, index) => `r${index}`);
  assert.equal(normalizePinnedIds(many, many).length, 20);
  assert.deepEqual(normalizePinnedIds(null, VALID), []);
});

test('loads canonical pins, then legacy favourite keys, then preview indexes', () => {
  assert.deepEqual(loadPinnedIds(memoryStorage({
    'jod-pinned-reports': JSON.stringify(['invoiced', 'removed-id']),
  }), VALID), ['invoiced']);
  assert.deepEqual(loadPinnedIds(memoryStorage({
    'jod-favourite-reports': JSON.stringify(['paid', 'paid', 'unknown']),
  }), VALID), ['paid']);
  assert.deepEqual(loadPinnedIds(memoryStorage({
    'jod-favourites': JSON.stringify({ ids: ['po-counts'] }),
  }), VALID), ['po-counts']);
  assert.deepEqual(loadPinnedIds(memoryStorage({
    'jo.business.v3': JSON.stringify({ pins: [0, 5, 99] }),
  }), VALID), ['invoiced']);
  assert.deepEqual(loadPinnedIds(memoryStorage({ 'jod-pinned-reports': '{broken' }), VALID), []);
  assert.deepEqual(loadPinnedIds(null, VALID), []);
});

test('saving uses the canonical key with unique non-empty ids and fails safely', () => {
  const storage = memoryStorage();
  assert.equal(savePinnedIds(storage, ['invoiced', 'invoiced', '', 5, 'paid']), true);
  assert.equal(storage.value('jod-pinned-reports'), '["invoiced","paid"]');
  assert.equal(savePinnedIds(null, ['invoiced']), false);
  assert.equal(savePinnedIds({ setItem() { throw new Error('blocked'); } }, ['invoiced']), false);
});

test('toggling adds and removes an id and caps old entries without dropping the newest', () => {
  assert.deepEqual(togglePinnedId(['invoiced'], 'paid'), ['invoiced', 'paid']);
  assert.deepEqual(togglePinnedId(['invoiced', 'paid'], 'invoiced'), ['paid']);
  assert.deepEqual(togglePinnedId(['invoiced'], 'invoiced'), []);
  assert.deepEqual(togglePinnedId(['a', 'b', 'c'], 'd', 3), ['b', 'c', 'd']);
  assert.deepEqual(togglePinnedId(['invoiced'], ''), ['invoiced']);
});
