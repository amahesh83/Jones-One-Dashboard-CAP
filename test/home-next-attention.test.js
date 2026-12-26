// What needs attention on the new Home. All figures are made up.
import assert from 'node:assert/strict';
import test from 'node:test';
import { read } from '../app/dashboard/compare-data.js';
import { ageView } from '../app/dashboard/home-next/age-model.js';
import { attentionView } from '../app/dashboard/home-next/attention-model.js';
import { figureView } from '../app/dashboard/home-next/model.js';

const loaded = (data) => ({ loading: false, data, error: null });
const companies = [
  { code: 'T001', currency: 'DKK' },
  { code: 'T002', currency: 'SEK' },
];

const ageSummary = ({ bands = [], currencyTotals = [{ basis: 'LOCAL', currency: 'DKK', total: '3000.00', lines: 100 }], eur } = {}) => ({
  readiness: 'ready', version: 5, key_date: '2025-12-31', not_published: [], coverage: [], totals: [],
  currency_totals: currencyTotals, band_totals: bands, eur,
});
const ageOf = (data, options = {}) => ageView(loaded(data), { codes: ['T001'], companies, ...options });
const quietAge = () => ageOf(ageSummary());
const over90Age = (band = '600.00', total = '3000.00') => ageOf(ageSummary({
  currencyTotals: [{ basis: 'LOCAL', currency: 'DKK', total, lines: 100 }],
  bands: [{ basis: 'LOCAL', currency: 'DKK', bucket: '91+', total: band, lines: 10 }],
}));
const eurAge = ({ bandState = 'incomplete', bandTotal = null, totalState = 'incomplete', total = '500.00' } = {}) => ageOf({
  readiness: 'ready', version: 9, key_date: '2026-12-31', not_published: [], totals: [], coverage: [],
  currency_totals: [{ basis: 'EUR', currency: 'EUR', state: totalState, total, lines: 10, lines_without_rate: 2 }],
  band_totals: [{
    basis: 'EUR', currency: 'EUR', bucket: '91+', state: bandState, total: bandTotal,
    lines: 10, lines_without_rate: 2,
  }],
  eur: {
    rate_type: 'EURX', state: totalState, total, lines: 10, lines_without_rate: 2,
    posting_date_lines: 0, used_types: [], from_eur: [], companies: [], not_converted: [],
  },
}, { codes: ['T001'], eur: true });

const fine = { kind: 'amounts', missing: [] };
const EUR_NOT_AVAILABLE = 'EUR is available after the next load';
const view = (extra = {}) => attentionView({
  needs: { count: 0 }, figures: [fine], mix: { state: 'ready', top: [] }, age: quietAge(), ...extra,
});
const eurFigure = (state, notConverted = [], extra = {}) => ({
  kind: 'eur', figureKey: 'paid', label: 'Paid',
  eur: { rate_type: 'EURX', state, total: '900.00', lines: 4, lines_without_rate: 1, not_converted: notConverted },
  ...extra,
});

test('nothing is only said when every check has finished and none failed', () => {
  assert.deepEqual(view(), { items: [], pending: false, unavailable: false });
  assert.equal(view({ needs: 'pending' }).pending, true);
  assert.equal(view({ figures: [{ kind: 'loading' }] }).pending, true);
  assert.equal(view({ mix: { state: 'loading' } }).pending, true);
  // The age check is a check too: while it loads, nothing is not said.
  assert.equal(view({ age: { kind: 'loading' } }).pending, true);
  assert.equal(view({ age: undefined }).pending, true);
  assert.equal(view({ needs: 'unavailable' }).unavailable, true);
  assert.equal(view({ figures: [{ kind: 'error' }] }).unavailable, true);
  assert.equal(view({ mix: { state: 'unsupported' } }).unavailable, true);
  assert.equal(view({ mix: { state: 'empty' } }).unavailable, false);
  for (const kind of ['error', 'stale', 'unpublished', 'eur-refused']) {
    const result = view({ age: { kind } });
    assert.equal(result.unavailable, true, `${kind} is a failed check`);
    assert.equal(result.pending, false);
  }
  const empty = view({ age: { kind: 'empty' } });
  assert.equal(empty.unavailable, false);
  assert.equal(empty.pending, false);
  assert.deepEqual(empty.items, []);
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

test('at most four items: items 1 to 4 push the highest share without a PO out', () => {
  const base = {
    needs: { count: 3 },
    figures: [{ kind: 'amounts', missing: ['T002'] }, eurFigure('incomplete', [{ company_code: '', currency: 'NOK', amount: '900.00', lines: 1 }])],
    mix: { state: 'ready', top: [{ code: 'T001', name: 'Test', share: '40.0' }] },
    age: over90Age(),
    eur: true,
  };
  const { items } = view(base);
  assert.deepEqual(items.map((item) => item.key), ['origin', 'missing', 'eur-rate', 'over-90']);
  // With just one item of 1-3, item 4 is third and item 5 still fits fourth.
  const four = view({ ...base, figures: [{ kind: 'amounts', missing: [] }] }).items;
  assert.deepEqual(four.map((item) => item.key), ['origin', 'over-90', 'no-po']);
});

test('EUR rate missing is shown only in EUR, for the Incomplete answers, with overall rows per currency', () => {
  const rows = [
    { company_code: 'T001', currency: 'NOK', amount: '100.00', lines: 1 },
    { company_code: '', currency: 'NOK', amount: '900.00', lines: 2 },
    { company_code: '', currency: 'GBP', amount: '40.00', lines: 1 },
  ];
  const paid = eurFigure('incomplete', rows);
  const invoiced = eurFigure('ready', [], { figureKey: 'invoiced', label: 'Invoiced' });
  const committed = eurFigure('none', [{ company_code: '', currency: 'JPY', amount: '50.00', lines: 2 }],
    { figureKey: 'committed', label: 'Committed' });
  const live = view({ eur: true, figures: [invoiced, paid, committed] });
  const item = live.items.find((entry) => entry.key === 'eur-rate');
  assert.deepEqual(item.figures.map((figure) => figure.label), ['Paid', 'Committed']);
  assert.deepEqual(item.figures[0].rows, [
    { currency: 'NOK', amount: '900.00', lines: 2 },
    { currency: 'GBP', amount: '40.00', lines: 1 },
  ]);
  assert.deepEqual(item.figures[1].rows, [{ currency: 'JPY', amount: '50.00', lines: 2 }]);
  // Company currency, and a stale or refused EUR answer, never show this item.
  assert.equal(view({ figures: [paid] }).items.some((entry) => entry.key === 'eur-rate'), false);
  assert.equal(view({ eur: true, figures: [{ kind: 'eur-refused', reason: EUR_NOT_AVAILABLE }] }).items.some((entry) => entry.key === 'eur-rate'), false);
  assert.equal(view({ eur: true, figures: [{ kind: 'stale' }] }).items.some((entry) => entry.key === 'eur-rate'), false);
});

test('the share over 90 days is the server 91+ band over the server total, in the card currency', () => {
  assert.deepEqual(view({ age: quietAge() }).items, []);
  assert.deepEqual(view({ age: over90Age() }).items, [{
    key: 'over-90', share: { ratio: '0.2000', text: '20.0%', width: '20.00' },
    currency: 'DKK', eurView: false, rateType: null, keyDate: '2025-12-31',
  }]);
  const third = view({ age: over90Age('1.00', '3.00') }).items[0];
  assert.equal(third.share.text, '33.3%');
  // No share when there is nothing older than 90 days or no positive total to divide by.
  assert.deepEqual(view({ age: over90Age('0.00', '3000.00') }).items, []);
  assert.deepEqual(view({ age: over90Age('600.00', '0.00') }).items, []);
  assert.deepEqual(view({ age: over90Age('600.00', '-10.00') }).items, []);
  // The age card's chosen company currency follows into the item.
  const sek = ageOf(ageSummary({
    currencyTotals: [
      { basis: 'LOCAL', currency: 'DKK', total: '3000.00', lines: 100 },
      { basis: 'LOCAL', currency: 'SEK', total: '4000.00', lines: 100 },
    ],
    bands: [{ basis: 'LOCAL', currency: 'SEK', bucket: '91+', total: '1000.00', lines: 5 }],
  }), { codes: ['T001', 'T002'], currency: 'SEK' });
  const item = view({ age: sek }).items[0];
  assert.equal(item.share.text, '25.0%');
  assert.equal(item.currency, 'SEK');
});

test('in EUR a missing rate makes the share Incomplete, never 0% or 100%', () => {
  const incomplete = view({ eur: true, age: eurAge({ bandState: 'none', bandTotal: null, totalState: 'incomplete' }) });
  assert.equal(incomplete.items[0].key, 'over-90');
  assert.equal(incomplete.items[0].incomplete, true);
  assert.equal(incomplete.items[0].share, undefined);
  assert.equal(incomplete.items[0].eurView, true);
  assert.equal(incomplete.items[0].rateType, 'EURX');
  assert.equal(view({ eur: true, age: eurAge({ bandState: 'incomplete', bandTotal: '100.00', totalState: 'ready', total: '500.00' }) }).items[0].incomplete, true);
  assert.equal(view({ eur: true, age: eurAge({ bandState: 'ready', bandTotal: '100.00', totalState: 'incomplete', total: '500.00' }) }).items[0].incomplete, true);
  // Ready EUR rows give the share from the server's EUR values.
  const ready = view({ eur: true, age: eurAge({ bandState: 'ready', bandTotal: '100.00', totalState: 'ready', total: '500.00' }) });
  assert.equal(ready.items[0].share.text, '20.0%');
  assert.equal(ready.items[0].currency, 'EUR');
  assert.equal(ready.items[0].eurView, true);
  // A bucket row the server did not return at all means no lines in that bucket: nothing to show.
  const absent = ageOf(ageSummary({
    currencyTotals: [{ basis: 'EUR', currency: 'EUR', state: 'ready', total: '500.00', lines: 10 }],
    bands: [],
    eur: { rate_type: 'EURX', state: 'ready', total: '500.00', lines: 10, not_converted: [] },
  }), { eur: true });
  assert.deepEqual(view({ eur: true, age: absent }).items, []);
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
