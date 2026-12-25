// The monthly amounts on the new Home. All figures are made up.
import assert from 'node:assert/strict';
import test from 'node:test';
import { chartView, cutsAMonth, highest, leftOut, plot, trendView } from '../app/dashboard/home-next/trend-model.js';

const row = (month, currency, total, company_code = 'T001', basis = 'LOCAL') => ({
  month, currency, total, company_code, basis, lines: 2,
});
const currencies = { T001: 'DKK', T002: 'DKK', T003: 'SEK' };

test('one company shows its own months, with a gap for a month without an amount', () => {
  const view = trendView({ months: [row('2025-11', 'DKK', '5.00'), row('2026-01', 'DKK', '7.00'),
    row('2025-11', 'EUR', '1.00', 'T001', 'DOCUMENT')] }, ['T001'], currencies);
  assert.deepEqual(view.months.map((item) => [item.month, item.total]),
    [['2025-11', '5.00'], ['2025-12', null], ['2026-01', '7.00']]);
  assert.deepEqual(view.currencies, ['DKK']);
});

test('several companies are never added in the browser', () => {
  const data = { months: [row('2025-01', 'DKK', '5.00'), row('2025-01', 'DKK', '6.00', 'T002')] };
  assert.equal(trendView(data, ['T001', 'T002'], currencies).kind, 'one-company-only');
  const summed = trendView({ ...data, month_totals: [
    { month: '2025-01', basis: 'LOCAL', currency: 'SEK', total: '900.00', lines: 1 },
    { month: '2025-01', basis: 'LOCAL', currency: 'DKK', total: '11.00', lines: 4 },
  ] }, ['T001', 'T002', 'T003'], currencies);
  // DKK has the most companies; another currency is chosen with its button, never mixed in.
  assert.deepEqual(summed.currencies, ['DKK', 'SEK']);
  assert.deepEqual(summed.months.map((item) => item.total), ['11.00']);
});

test('the highest month and the heights compare exact amounts, also below zero', () => {
  const months = ['-50.00', '99999999999999999.01', '99999999999999999.02', null]
    .map((total, index) => ({ month: `2025-0${index + 1}`, total }));
  assert.equal(highest(months).month, '2025-03');
  const small = plot([{ month: '2025-01', total: '-50.00' }, { month: '2025-02', total: '150.00' }]);
  assert.ok(Math.abs(small.zero - 25) < 0.01);
  assert.ok(Math.abs(small.points[0].y) < 0.01 && Math.abs(small.points[1].y - 100) < 0.01);
  assert.equal(plot([{ month: '2025-01', total: '0.00' }]).points[0].y, 0);
});

test('two measures share one currency and one calendar, and a measure without sums is left out', () => {
  const invoiced = { months: [row('2025-01', 'DKK', '5.00')] };
  const paid = { months: [row('2025-03', 'DKK', '7.00')] };
  const one = chartView([{ key: 'invoiced', data: invoiced }, { key: 'paid', data: paid }], ['T001'], currencies);
  assert.deepEqual(one.months.map((item) => [item.month, item.values.invoiced?.total ?? null, item.values.paid?.total ?? null]),
    [['2025-01', '5.00', null], ['2025-02', null, null], ['2025-03', null, '7.00']]);
  const several = chartView([
    { key: 'invoiced', data: { month_totals: [{ month: '2025-01', basis: 'LOCAL', currency: 'DKK', total: '9.00', lines: 1 }] } },
    { key: 'paid', data: paid },
  ], ['T001', 'T002'], currencies);
  assert.deepEqual(several.keys, ['invoiced']);
});

test('a month is cut only when the dates start or end inside it', () => {
  assert.equal(cutsAMonth('', ''), false);
  assert.equal(cutsAMonth('2025-01-01', '2024-02-29'), false);
  assert.equal(cutsAMonth('2025-01-02', '2025-01-31'), true);
  assert.equal(cutsAMonth('2025-01-01', '2025-02-27'), true);
});

test('left out means not published, except a company that has no activity', () => {
  assert.deepEqual(leftOut({ not_published: ['T001', 'T002'], no_activity: ['T002'] }, ['T001', 'T002', 'T003']), ['T001']);
});
