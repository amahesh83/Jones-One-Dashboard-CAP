// Open Commitment by age on the new Home: server bands and totals, key date, coverage note, EUR states.
// All figures are made up.
import assert from 'node:assert/strict';
import test from 'node:test';
import { AGE_BUCKETS, ageView } from '../app/dashboard/home-next/age-model.js';

const loaded = (data) => ({ loading: false, data, error: null });
const failed = (status, code) => ({ loading: false, data: null, error: Object.assign(new Error('synthetic'), { status, code }) });
const companies = [
  { code: 'T001', name: 'Test One', currency: 'DKK' },
  { code: 'T002', name: 'Test Two', currency: 'SEK' },
];
const bands = [
  { basis: 'LOCAL', currency: 'DKK', bucket: '0-30', total: '100.00', lines: 60 },
  { basis: 'LOCAL', currency: 'DKK', bucket: '31-60', total: '200.00', lines: 20 },
  { basis: 'LOCAL', currency: 'DKK', bucket: '61-90', total: '50.00', lines: 10 },
  { basis: 'LOCAL', currency: 'DKK', bucket: '91+', total: '250.00', lines: 10 },
  { basis: 'LOCAL', currency: 'SEK', bucket: '0-30', total: '900.00', lines: 200 },
  { basis: 'DOCUMENT', currency: 'USD', bucket: '0-30', total: '50.00', lines: 3 },
];
const companyAnswer = (extra = {}) => ({
  readiness: 'ready', version: 5, key_date: '2025-12-31', not_published: [], eur: undefined,
  coverage: [
    { company_code: 'T001', included_lines: 100, lines_outside_window: 5, lines_truncated: false },
    { company_code: 'T002', included_lines: 200, lines_outside_window: 0, lines_truncated: false },
    { company_code: 'T999', included_lines: 999, lines_outside_window: 99, lines_truncated: false },
  ],
  bands: [], totals: [
    { company_code: 'T001', basis: 'LOCAL', currency: 'DKK', total: '600.00', lines: 100 },
    { company_code: 'T002', basis: 'LOCAL', currency: 'SEK', total: '900.00', lines: 200 },
  ],
  band_totals: bands,
  currency_totals: [
    { basis: 'LOCAL', currency: 'DKK', total: '600.00', lines: 100 },
    { basis: 'LOCAL', currency: 'SEK', total: '900.00', lines: 200 },
    { basis: 'DOCUMENT', currency: 'USD', total: '50.00', lines: 3 },
  ],
  ...extra,
});

test('the four age bands and the total are the server rows for the chosen currency, never added here', () => {
  const view = ageView(loaded(companyAnswer()), { codes: ['T001', 'T002'], currency: 'DKK', companies });
  assert.equal(view.kind, 'ready');
  assert.equal(view.currency, 'DKK');
  assert.equal(view.keyDate, '2025-12-31');
  assert.equal(view.rateType, null);
  assert.deepEqual(view.bands.map((band) => [band.key, band.label, band.total, band.state]),
    AGE_BUCKETS.map((band, index) => [band.key, band.label, ['100.00', '200.00', '50.00', '250.00'][index], 'ready']));
  assert.deepEqual(view.total, { total: '600.00', state: 'ready', lines: 100, lines_without_rate: 0 });
  // 100 in DKK, not the added 300 or the SEK/USD rows.
  assert.equal(view.bands[0].width, '40.00');
  assert.equal(view.bands[3].width, '100.00');
});

test('coverage says what the ageing report covers, for the companies of the chosen currency only', () => {
  const view = ageView(loaded(companyAnswer()), { codes: ['T001', 'T002'], currency: 'DKK', companies });
  assert.deepEqual(view.covers, { included: 100, total: 105, outside: 5 });
  // SEK has no line outside the window and matches the Open Commitment figure: no note.
  const sek = ageView(loaded(companyAnswer()), {
    codes: ['T001', 'T002'], currency: 'SEK', companies,
    open: { kind: 'amounts', amounts: [{ currency: 'SEK', total: '900.00' }] },
  });
  assert.equal(sek.covers, null);
  // A difference from the Open Commitment figure also says it.
  const differs = ageView(loaded(companyAnswer()), {
    codes: ['T001', 'T002'], currency: 'SEK', companies,
    open: { kind: 'amounts', amounts: [{ currency: 'SEK', total: '899.99' }] },
  });
  assert.deepEqual(differs.covers, { included: 200, total: 200, outside: 0 });
  // A company the reader may not see is never counted.
  const only = ageView(loaded(companyAnswer()), { codes: ['T001'], currency: 'DKK', companies });
  assert.deepEqual(only.covers, { included: 100, total: 105, outside: 5 });
});

test('one company uses its own currency; several follow the trend currency or the default order', () => {
  const one = ageView(loaded(companyAnswer()), { codes: ['T001'], currency: 'SEK', companies });
  assert.equal(one.currency, 'DKK');
  // Equal company counts: code order, unless EUR is present.
  const many = [
    { code: 'T001', currency: 'SEK' }, { code: 'T002', currency: 'SEK' }, { code: 'T003', currency: 'DKK' },
  ];
  assert.equal(ageView(loaded(companyAnswer()), { codes: ['T001', 'T002', 'T003'], companies: many }).currency, 'SEK');
  const withEur = [
    { code: 'T001', currency: 'SEK' }, { code: 'T002', currency: 'SEK' }, { code: 'T003', currency: 'EUR' },
  ];
  const answer = companyAnswer({
    currency_totals: [
      { basis: 'LOCAL', currency: 'SEK', total: '900.00', lines: 200 },
      { basis: 'LOCAL', currency: 'EUR', total: '10.00', lines: 1 },
    ],
  });
  assert.equal(ageView(loaded(answer), { codes: ['T001', 'T002', 'T003'], companies: withEur }).currency, 'EUR');
});

const eurAnswer = (extra = {}) => ({
  readiness: 'ready', version: 9, key_date: '2026-12-31', not_published: [],
  coverage: [{ company_code: 'T001', included_lines: 10, lines_outside_window: 2, lines_truncated: false }],
  currency_totals: [
    { basis: 'LOCAL', currency: 'DKK', total: '999.00', lines: 10 },
    { basis: 'EUR', currency: 'EUR', state: 'incomplete', total: '500.00', lines: 10, lines_without_rate: 2 },
  ],
  band_totals: [
    { basis: 'EUR', currency: 'EUR', bucket: '0-30', state: 'incomplete', total: '500.00', lines: 8, lines_without_rate: 2 },
    { basis: 'EUR', currency: 'EUR', bucket: '31-60', state: 'none', total: null, lines: 2, lines_without_rate: 2 },
  ],
  eur: {
    rate_type: 'EURX', date_rule: 'rate at key date', state: 'incomplete', total: '500.00', lines: 10,
    lines_without_rate: 2, posting_date_lines: 0, used_types: [], from_eur: [], companies: [],
    not_converted: [{ company_code: '', currency: 'NOK', amount: '900.00', lines: 2, reason: 'no_rate' }],
  },
  ...extra,
});

test('EUR uses only the server EUR rows, with missing rates never shown as zero or one', () => {
  const view = ageView(loaded(eurAnswer()), { codes: ['T001'], eur: true, companies });
  assert.equal(view.kind, 'ready');
  assert.equal(view.eurView, true);
  assert.equal(view.currency, 'EUR');
  assert.equal(view.rateType, 'EURX');
  assert.deepEqual(view.total, { total: '500.00', state: 'incomplete', lines: 10, lines_without_rate: 2 });
  assert.deepEqual(view.bands.map((band) => [band.key, band.state, band.total]), [
    ['0-30', 'incomplete', '500.00'], ['31-60', 'none', null], ['61-90', 'missing', null], ['91+', 'missing', null],
  ]);
  assert.equal(view.eur.rate_type, 'EURX');
  assert.deepEqual(view.covers, { included: 10, total: 12, outside: 2 });
  // Without an EUR part the card never falls back to the company currency rows.
  const noEur = eurAnswer({ eur: undefined });
  assert.equal(ageView(loaded(noEur), { codes: ['T001'], eur: true }).kind, 'error');
});

test('EUR refusals keep their own words, and the Open Commitment figure is only compared at the same type', () => {
  assert.deepEqual(ageView(failed(424, 'EurNotAvailable'), { codes: ['T001'], eur: true }),
    { kind: 'eur-refused', reason: 'EUR is available after the next load' });
  assert.deepEqual(ageView(failed(424, 'EurHeldBack'), { codes: ['T001'], eur: true }),
    { kind: 'eur-refused', reason: 'EUR is held back: a check failed' });
  assert.equal(ageView(failed(424, 'SourceNotPublished'), { codes: ['T001'], eur: true }).kind, 'unpublished');
  const same = ageView(loaded(eurAnswer({ coverage: [{ company_code: 'T001', included_lines: 10, lines_outside_window: 0 }] })), {
    codes: ['T001'], eur: true, open: { kind: 'eur', eur: { rate_type: 'EURX' }, cell: { state: 'ready', total: '500.00' } },
  });
  assert.equal(same.covers, null);
  const otherType = ageView(loaded(eurAnswer({ coverage: [{ company_code: 'T001', included_lines: 10, lines_outside_window: 0 }] })), {
    codes: ['T001'], eur: true, open: { kind: 'eur', eur: { rate_type: 'M' }, cell: { state: 'ready', total: '1.00' } },
  });
  assert.equal(otherType.covers, null);
});

test('loading, empty, unpublished, error and stale are honest states', () => {
  assert.equal(ageView({ loading: true }, { codes: ['T001'] }).kind, 'loading');
  assert.equal(ageView(failed(500), { codes: ['T001'] }).kind, 'error');
  assert.equal(ageView(failed(409, 'VersionChanged'), { codes: ['T001'] }).kind, 'stale');
  assert.equal(ageView(failed(424, 'SourceNotPublished'), { codes: ['T001'] }).kind, 'unpublished');
  assert.equal(ageView(loaded({ readiness: 'no-data' }), { codes: ['T001'] }).kind, 'empty');
  // The chosen trend currency has no ageing row: no amount is invented in another currency.
  assert.equal(ageView(loaded(companyAnswer()), { codes: ['T001', 'T002'], currency: 'GBP', companies }).kind, 'empty');
  assert.equal(ageView(loaded({}), { codes: ['T001'] }).kind, 'empty');
});
