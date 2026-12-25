// What needs attention on the new Home. All figures are made up.
import assert from 'node:assert/strict';
import test from 'node:test';
import { read } from '../app/dashboard/compare-data.js';
import { attentionView } from '../app/dashboard/home-next/attention-model.js';
import { figureView } from '../app/dashboard/home-next/model.js';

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

// The answer the service gives when a report is published for none of the chosen companies.
async function unpublished(noActivity) {
  const original = globalThis.fetch;
  globalThis.fetch = async () => new globalThis.Response(JSON.stringify({ error: {
    message: 'Paid has not been published for this selection', code: 'SourceNotPublished',
    ...(noActivity ? { '@jod.no_activity': noActivity } : {}),
  } }), { status: 424, headers: { 'content-type': 'application/json' } });
  try {
    await read('odata/v4/paid/summary');
  } catch (error) {
    return { loading: false, data: null, error };
  } finally {
    globalThis.fetch = original;
  }
  throw new Error('the 424 answer was accepted');
}

test('companies a report is published for none of are named, for one company and for several', async () => {
  for (const codes of [['T001'], ['T001', 'T002']]) {
    const figure = figureView(await unpublished(), codes);
    assert.equal(figure.kind, 'unpublished');
    assert.deepEqual(view({ figures: [fine, figure] }).items, [{ key: 'missing', codes }]);
  }
});

test('a company that only has no invoices is not called missing', async () => {
  const some = figureView(await unpublished(['T001']), ['T001', 'T002']);
  assert.deepEqual(view({ figures: [some] }).items, [{ key: 'missing', codes: ['T002'] }]);
  const all = figureView(await unpublished(['T001']), ['T001']);
  assert.equal(all.kind, 'no-invoices');
  assert.deepEqual(view({ figures: [all] }).items, []);
});
