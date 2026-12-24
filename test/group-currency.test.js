// Group currency EUR: the rate that is taken and the conversion (decision 37, docs/measures/group-currency.md). Made-up
// rates and amounts only.
import assert from 'node:assert/strict';
import test from 'node:test';
import { rateBook, toEur } from '../srv/group-currency.ts';
import { parseDecimal } from '../srv/measures/decimal.ts';

// SAP stores a valid-from date as 99999999 minus the date.
const gdatu = (iso) => String(99_999_999 - Number(iso.replaceAll('-', '')));
const rate = (from, UKURS, { type = 'EURX', FCURR = 'GBP', TCURR = 'EUR', FFACT = 0, TFACT = 0 } = {}) =>
  ({ KURST: type, FCURR, TCURR, GDATU: gdatu(from), UKURS, FFACT, TFACT });
const factor = (from, FFACT = 1, TFACT = 1, { type = 'EURX', FCURR = 'GBP', TCURR = 'EUR', ABWCT = '', ABWGA = '' } = {}) =>
  ({ KURST: type, FCURR, TCURR, GDATU: gdatu(from), FFACT, TFACT, ABWCT, ABWGA });
const DATE = '2025-06-30';

const find = ({ rates = [], factors = [factor('2025-01-01')], inverted = [] }, { type = 'EURX', currency = 'GBP', date = DATE } = {}) =>
  rateBook({ rates, factors, types: inverted.map((KURST) => ({ KURST, XINVR: 'X' })) }).find(type, currency, date);
const eur = (amount, tables, asked) => toEur(parseDecimal(amount), find(tables, asked));

test('EUR needs no rate, even with no rate tables at all', () => {
  const none = { rates: [], factors: [] };
  assert.deepEqual(find(none, { currency: 'EUR' }), { state: 'eur' });
  assert.equal(eur('-12.345', none, { currency: 'EUR' }), '-12.35');
});

test('a rate above zero multiplies and a rate below zero divides, with the sign of the amount kept', () => {
  const indirect = { rates: [rate('2025-06-01', '-0.85233')] };
  assert.equal(eur('1000.00', indirect), '1173.25');
  assert.equal(eur('-1000.00', indirect), '-1173.25');
  assert.equal(eur('1000.00', { rates: [rate('2025-06-01', '1.17325')] }), '1173.25');
});

test('factors are applied as SAP holds them, in both directions of the sign', () => {
  const factors = [factor('2025-01-01', 100, 1, { FCURR: 'JPY' })];
  const asked = { currency: 'JPY' };
  assert.equal(eur('10000', { factors, rates: [rate('2025-06-01', '0.62', { FCURR: 'JPY' })] }, asked), '62.00');
  assert.equal(eur('10000', { factors, rates: [rate('2025-06-01', '-1.6', { FCURR: 'JPY' })] }, asked), '62.50');
});

test('the newest rate on or before the date is taken, never a later one', () => {
  const rates = [rate('2025-05-01', '2'), rate('2025-06-30', '3'), rate('2025-07-01', '4')];
  assert.equal(eur('1', { rates }), '3.00');
  assert.equal(eur('1', { rates }, { date: '2025-06-29' }), '2.00');
  assert.deepEqual(find({ rates }, { date: '2025-04-30' }),
    { state: 'missing', usedType: 'EURX', reason: 'first_rate_later', firstRate: '2025-05-01' });
});

test('a rate is old after 31 days and is not used after 366', () => {
  const rates = [rate('2025-01-01', '2')];
  for (const [date, expected] of [['2025-02-01', false], ['2025-02-02', true], ['2026-01-02', true]]) {
    const found = find({ rates }, { date });
    assert.deepEqual([found.state, found.old], ['found', expected], date);
  }
  assert.deepEqual(find({ rates }, { date: '2026-01-03' }), { state: 'missing', usedType: 'EURX', reason: 'rate_too_old' });
  assert.equal(eur('1', { rates }, { date: '2026-01-03' }), null);
});

test('the opposite direction is used only where TCURV allows it and no usable wanted rate exists', () => {
  const back = (from, UKURS) => rate(from, UKURS, { FCURR: 'EUR', TCURR: 'GBP' });
  const factors = [factor('2025-01-01'), factor('2025-01-01', 1, 1, { FCURR: 'EUR', TCURR: 'GBP' })];
  const only = { factors, rates: [back('2025-06-01', '0.8')] };
  assert.equal(find(only).reason, 'only_from_eur');
  assert.equal(eur('100', { ...only, inverted: ['EURX'] }), '125.00');
  assert.equal(find({ ...only, inverted: ['EURX'] }).direction, 'opposite');
  assert.equal(eur('100', { factors, inverted: ['EURX'], rates: [back('2025-06-01', '-1.25')] }), '125.00');
  // Both directions held: the wanted one wins. A wanted rate too old to use gives way.
  assert.equal(eur('100', { ...only, inverted: ['EURX'], rates: [rate('2025-06-01', '2'), back('2025-06-01', '0.8')] }), '200.00');
  assert.equal(eur('100', { ...only, inverted: ['EURX'], rates: [rate('2017-01-01', '2'), back('2025-06-01', '0.8')] }), '125.00');
  assert.equal(find({ factors, inverted: ['EURX'], rates: [back('2017-01-01', '0.8')] }).reason, 'rate_too_old');
});

test('SAP\'s alternative type is followed from its own date, once, and never back', () => {
  const rates = [rate('2025-06-01', '2', { type: 'M' }), rate('2025-06-01', '3')];
  const points = (ABWCT, ABWGA) => [factor('2025-01-01', 1, 1, { type: 'M', ABWCT, ABWGA }),
    factor('2025-01-01', 1, 1, { ABWCT: 'P' })];
  const asked = { type: 'M' };
  // To EURX from 1 June: the alternative of the alternative (P) is not followed.
  const followed = find({ rates, factors: points('EURX', gdatu('2025-06-01')) }, asked);
  assert.deepEqual([followed.state, followed.usedType], ['found', 'EURX']);
  assert.equal(eur('1', { rates, factors: points('EURX', gdatu('2025-06-01')) }, asked), '3.00');
  assert.equal(eur('1', { rates, factors: points('EURX', gdatu('2025-07-01')) }, asked), '2.00');
  assert.equal(eur('1', { rates, factors: points('EURX', '') }, asked), '3.00');
  assert.equal(eur('1', { rates, factors: points('M', '') }, asked), '2.00');
  // The type pointed to holds no rate: missing, although M itself has one.
  assert.deepEqual(find({ rates: [rates[0]], factors: points('EURX', '') }, asked),
    { state: 'missing', usedType: 'EURX', reason: 'no_rate' });
  assert.equal(find({ rates, factors: points('EURX', 'soon') }, asked).reason, 'unreadable');
});

test('factors come from TCURF, else from the rate row, and are never assumed', () => {
  const both = find({ rates: [rate('2025-06-01', '2', { FFACT: 10, TFACT: 1 })] });
  assert.deepEqual([both.factorsDiffer, toEur(parseDecimal('1'), both)], [true, '2.00']);
  const fromRate = { factors: [], rates: [rate('2025-06-01', '2', { FFACT: 10, TFACT: 1 })] };
  assert.equal(eur('100', fromRate), '20.00');
  assert.equal(find({ factors: [], rates: [rate('2025-06-01', '2')] }).reason, 'no_factors');
});

test('a zero or unreadable rate or date gives no amount, never zero', () => {
  assert.equal(find({ rates: [rate('2025-06-01', '0')] }).reason, 'rate_zero');
  assert.equal(find({ rates: [rate('2025-06-01', 'x')] }).reason, 'unreadable');
  // A row whose date cannot be read could be the newest one: an older rate must not win.
  assert.equal(find({ rates: [rate('2025-06-01', '2'), { ...rate('2025-06-01', '3'), GDATU: 'today' }] }).reason, 'unreadable');
  assert.equal(eur('100', { rates: [] }), null);
});

test('one exact fraction is rounded once, half away from zero', () => {
  const tables = { rates: [rate('2025-06-01', '-8')] };
  assert.equal(eur('0.04', tables), '0.01');
  assert.equal(eur('-0.04', tables), '-0.01');
  assert.equal(eur('0.039', tables), '0.00');
  assert.equal(eur('123456789012.345', { rates: [rate('2025-06-01', '1.00001')] }), '123458023580.24');
});

test('two rows for one type, pair and date are refused, never one of them picked', () => {
  const twice = [rate('2025-06-01', '2'), rate('2025-06-01', '3')];
  assert.equal(find({ rates: twice }).reason, 'unreadable');
  assert.equal(find({ rates: [rate('2025-06-01', '2')], factors: [factor('2025-01-01'), factor('2025-01-01', 10, 1)] }).reason,
    'unreadable');
});

test('a date that is empty, compact or impossible is refused as such, also for EUR', () => {
  const tables = { rates: [rate('2025-06-01', '2')] };
  for (const date of ['', '20250630', '2025-02-30', '2025-6-30', null]) {
    assert.throws(() => find(tables, { date }), /Not a date/, String(date));
    assert.throws(() => find(tables, { date, currency: 'EUR' }), /Not a date/, String(date));
  }
});

test('in the opposite direction the factors are those of that pair, the other way round', () => {
  const factors = [factor('2025-01-01'), factor('2025-01-01', 10, 1, { FCURR: 'EUR', TCURR: 'GBP' })];
  // 10 EUR are worth 8 GBP.
  const rates = [rate('2025-06-01', '8', { FCURR: 'EUR', TCURR: 'GBP' })];
  assert.equal(eur('100', { factors, rates, inverted: ['EURX'] }), '125.00');
});

test('the factors are those of the type used, not of the type chosen', () => {
  const factors = [factor('2025-01-01', 1, 1, { type: 'M', ABWCT: 'EURX' }), factor('2025-01-01', 10, 1)];
  assert.equal(eur('100', { factors, rates: [rate('2025-06-01', '2')] }, { type: 'M' }), '20.00');
});

test('the alternative starts on its first day; an empty date means from the TCURF row on', () => {
  const rates = [rate('2024-12-01', '2', { type: 'M' }), rate('2024-12-01', '3')];
  const points = (ABWGA) => [factor('2025-01-01', 1, 1, { type: 'M', ABWCT: 'EURX', ABWGA }), factor('2024-01-01')];
  const asked = (date) => ({ type: 'M', date });
  assert.equal(eur('1', { rates, factors: points(gdatu(DATE)) }, asked(DATE)), '3.00');
  for (const empty of ['', '00000000', '99999999']) {
    assert.equal(eur('1', { rates, factors: points(empty) }, asked('2025-01-01')), '3.00', empty);
  }
  // Before its TCURF row there is no setting at all.
  const before = [factor('2024-01-01', 1, 1, { type: 'M' }), ...points('')];
  assert.equal(eur('1', { rates, factors: before }, asked('2024-12-31')), '2.00');
});

test('a factor below zero is no factor', () => {
  assert.equal(find({ factors: [factor('2025-01-01', -1, 1)], rates: [rate('2025-06-01', '2')] }).reason, 'no_factors');
});

test('a date that cannot be read is refused in the setting, in the factors and in the opposite rates', () => {
  const bad = (row) => ({ ...row, GDATU: 'today' });
  const rates = [rate('2025-06-01', '2')];
  assert.equal(find({ rates, factors: [factor('2025-01-01'), bad(factor('2025-02-01'))] }).reason, 'unreadable');
  // The factors of the type used, where SAP points the pair to another type.
  const pointed = [factor('2025-01-01', 1, 1, { type: 'M', ABWCT: 'EURX' }), bad(factor('2025-01-01'))];
  assert.equal(find({ rates, factors: pointed }, { type: 'M' }).reason, 'unreadable');
  // The setting that would point the pair elsewhere.
  const setting = [factor('2025-01-01', 1, 1, { type: 'M', ABWCT: 'EURX' }), bad(factor('2025-02-01', 1, 1, { type: 'M' })),
    factor('2025-01-01')];
  assert.equal(find({ rates, factors: setting }, { type: 'M' }).reason, 'unreadable');
  const back = rate('2025-06-01', '0.8', { FCURR: 'EUR', TCURR: 'GBP' });
  assert.equal(find({ rates: [back, bad(back)], inverted: ['EURX'] }).reason, 'unreadable');
});
