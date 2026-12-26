// What a figure of the new Home may show when it was asked for in group currency EUR (decision 37).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { figureView, orderCompaniesEur, shareOf, shareRatio } from '../app/dashboard/home-next/model.js';
import { chartView } from '../app/dashboard/home-next/trend-model.js';

const codes = ['S001', 'S002'];
const loaded = (data) => ({ loading: false, data, error: null });
const failed = (status, code) => ({ loading: false, data: null, error: Object.assign(new Error('synthetic'), { status, code }) });

test('a EUR refusal is its own answer, not "not published", although both arrive as 424', () => {
  assert.equal(figureView(failed(424, 'EurNotAvailable'), codes, true).reason, 'EUR is available after the next load');
  assert.equal(figureView(failed(424, 'EurHeldBack'), codes, true).reason, 'EUR is held back: a check failed');
  assert.equal(figureView(failed(424, 'SourceNotPublished'), codes, true).kind, 'unpublished');
});

test('asked in EUR, only the server EUR figure is a figure: never a company currency row', () => {
  const totals = [{ company_code: 'S001', basis: 'LOCAL', currency: 'DKK', total: '1.00' }];
  assert.equal(figureView(loaded({ version: 1, totals }), codes, true).kind, 'error');
  assert.equal(figureView(loaded({ version: 1, totals, eur: { companies: [] } }), codes, true).kind, 'no-amounts');
  const eur = { state: 'ready', total: '2.00', companies: [{ company_code: 'S001' }] };
  assert.equal(figureView(loaded({ version: 1, totals, eur }), codes, true).eur, eur);
});

test('in EUR a company with lines without a rate is ranked after the complete ones, whatever its amount', () => {
  const row = (code, state, total) => ({ code, cells: { invoiced: { kind: 'eur', cell: { state, total } } } });
  const rows = [row('S001', 'incomplete', '900.00'), row('S002', 'ready', '1.00'), row('S003', 'ready', '50.00'),
    { code: 'S004', cells: { invoiced: { kind: 'unpublished' } } }, row('S005', 'none', null)];
  assert.deepEqual(orderCompaniesEur(rows, 'invoiced').map((item) => item.code), ['S003', 'S002', 'S001', 'S005', 'S004']);
});

test('a company share is an exact ratio, and empty when the total is zero or negative', () => {
  assert.equal(shareRatio('1000.00', '4000.00'), '0.2500');
  assert.equal(shareRatio('1.00', '3.00'), '0.3333');
  assert.equal(shareRatio('-500.00', '2000.00'), '-0.2500');
  assert.equal(shareRatio('1.00', '0.00'), null);
  assert.equal(shareRatio('1.00', '100.00'), '0.0100');
  assert.equal(shareRatio('1.00', '5.00'), '0.2000');
  assert.equal(shareRatio('1.20', '4.80'), '0.2500');
  assert.equal(shareRatio('1.00', '-10.00'), null);
  assert.equal(shareRatio(null, '10.00'), null);
  // A negative company share has text, and never draws a bar to the right.
  assert.equal(shareOf('-500.00', '2000.00', null).text, '-25.0%');
  assert.equal(shareOf('-500.00', '2000.00', null).width, '0.00');
  assert.equal(shareOf('1000.00', '4000.00', null).text, '25.0%');
  assert.equal(shareOf('1000.00', '4000.00', null).width, '25.00');
  assert.equal(shareOf('10.00', '0.00', null), null);
});

test('a EUR month with no line converted is a month without an amount, not zero', () => {
  const data = { months: [{ month: '2025-02', company_code: 'S001', basis: 'EUR', currency: 'EUR', state: 'none', lines: 1 }] };
  const view = chartView([{ key: 'invoiced', data }], ['S001'], { S001: 'DKK' }, null, true);
  assert.deepEqual(view.months, [{ month: '2025-02', values: { invoiced: { total: null, lines: 1, state: 'none' } } }]);
});
