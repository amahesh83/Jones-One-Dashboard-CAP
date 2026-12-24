// What needs attention on the new Home. All figures are made up.
import assert from 'node:assert/strict';
import test from 'node:test';
import { attentionView } from '../app/dashboard/home-next/attention-model.js';

const fine = { kind: 'amounts', missing: [] };
const view = (extra = {}) => attentionView({ needs: { count: 0 }, figures: [fine], mix: { state: 'ready', top: [] }, ...extra });

test('nothing is only said when every check has finished and none failed', () => {
  assert.deepEqual(view(), { items: [], pending: false, unavailable: false });
  assert.equal(view({ needs: 'pending' }).pending, true);
  assert.equal(view({ figures: [{ kind: 'loading' }] }).pending, true);
  assert.equal(view({ mix: { state: 'loading' } }).pending, true);
  assert.equal(view({ needs: 'unavailable' }).unavailable, true);
  assert.equal(view({ figures: [{ kind: 'error' }] }).unavailable, true);
  assert.equal(view({ mix: { state: 'unsupported' } }).unavailable, true);
  assert.equal(view({ mix: { state: 'empty' } }).unavailable, false);
});

test('items come in a fixed order, and each missing company is counted once', () => {
  const { items } = view({
    needs: { count: 3 },
    figures: [{ kind: 'amounts', missing: ['T002'] }, { kind: 'amounts', missing: ['T002', 'T001'] }],
    mix: { state: 'ready', top: [{ code: 'T001', name: 'Test', share: '40.0' }] },
  });
  assert.deepEqual(items.map((item) => item.key), ['origin', 'missing', 'no-po']);
  assert.deepEqual(items[1].codes, ['T001', 'T002']);
});
