import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { calculateInvoiceTiming, invoiceLag, isOverdue, MAX_INVOICE_ROWS, parseTimingSettings } from '../srv/measures/timing.ts';

const json = (path) => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'));
const input = json('../parity/timing/input/pairs.json');
const expected = json('../parity/timing/expected.json');
const settingsText = readFileSync(new URL('../config/timing-settings.json', import.meta.url), 'utf8');

test('B9 invoice lag matches the reference example, including unknown dates and a negative exception', () => {
  assert.deepEqual(calculateInvoiceTiming(input.pairs, input.ambiguous_invoices), expected);
});

test('invoice lag uses calendar days across leap day and year boundaries', () => {
  assert.deepEqual(invoiceLag('2024-02-28', '2024-03-01'), { days: 2, exception: false });
  assert.deepEqual(invoiceLag('2025-12-31', '2026-01-01'), { days: 1, exception: false });
  assert.deepEqual(invoiceLag('2024-03-01', '2024-02-28'), { days: -2, exception: true });
  assert.deepEqual(invoiceLag('00000000', '2026-01-12'), { days: null, exception: false });
  assert.equal(isOverdue('00000000', '2026-01-12', 3), null);
});

test('unknown dates are counted but never treated as zero or included in the median', () => {
  assert.deepEqual(calculateInvoiceTiming([[null, '2026-01-12'], ['2026-01-10', null]], 0), {
    metric_revision: 'invoice-timing-v1',
    definition: 'Days from an unambiguous goods-receipt posting date to invoice posting date; negative lags are kept as exceptions, while ambiguous multi-receipt invoices are unscored and counted.',
    status: 'no_data', measured: 0, unknown: 2, ambiguous_invoices: 0, median_days: null,
    exception_count: 0, earliest_exception_days: null, latest_exception_days: null,
  });
});

test('even medians retain half days and negative exceptions keep their sign and extremes', () => {
  const half = calculateInvoiceTiming([['2026-01-01', '2026-01-02'], ['2026-01-01', '2026-01-05']], 0);
  assert.equal(half.median_days, '2.5');
  const negative = calculateInvoiceTiming([
    ['2026-01-10', '2026-01-05'], ['2026-01-10', '2026-01-08'], ['2026-01-10', '2026-01-11'],
  ], 0);
  assert.deepEqual([negative.exception_count, negative.earliest_exception_days, negative.latest_exception_days], [2, -5, -2]);
});

test('empty input is no data, not a zero-day result', () => {
  const result = calculateInvoiceTiming([], 0);
  assert.equal(result.status, 'no_data');
  assert.equal(result.measured, 0);
  assert.equal(result.ambiguous_invoices, 0);
  assert.equal(result.median_days, null);
});

test('ambiguous multi-GR invoices stay out of lag statistics and are counted separately', () => {
  const result = calculateInvoiceTiming([
    ['2026-01-01', '2026-01-04'], ['2026-01-01', '2026-01-06'],
  ], 3);
  assert.deepEqual([result.measured, result.ambiguous_invoices, result.median_days], [2, 3, '4']);
  const onlyAmbiguous = calculateInvoiceTiming([], 2);
  assert.deepEqual([onlyAmbiguous.status, onlyAmbiguous.measured, onlyAmbiguous.ambiguous_invoices, onlyAmbiguous.median_days],
    ['no_data', 0, 2, null]);
});

test('00000000 is an empty date and does not become a zero-day lag', () => {
  const result = calculateInvoiceTiming([['00000000', '2026-01-12'], ['2026-01-10', '00000000']], 0);
  assert.deepEqual([result.measured, result.unknown, result.median_days], [0, 2, null]);
});

test('date strings and pair shapes are validated as real ISO calendar dates', () => {
  for (const bad of ['2026-2-01', '2026-02-30', '2025-02-29', '0000-01-01', '2026-01-01T00:00:00Z', '']) {
    assert.throws(() => invoiceLag('2026-01-01', bad), /date/i, bad);
  }
  for (const badPairs of [null, {}, [['2026-01-01']], [['2026-01-01', '2026-01-02', 'extra']], [['bad', null]]]) {
    assert.throws(() => calculateInvoiceTiming(badPairs, 0), /pair|date/i);
  }
});

test('invoice timing refuses more than 100,000 rows including ambiguous invoices', () => {
  function* tooManyPairs() {
    for (let index = 0; index <= 100_000; index += 1) yield ['2026-01-01', '2026-01-01'];
  }
  assert.throws(() => calculateInvoiceTiming(tooManyPairs(), 0), /100,000|bound|limit/i);
  assert.throws(() => calculateInvoiceTiming([], -1), /ambiguous invoice count/i);
  assert.throws(() => calculateInvoiceTiming([], 1.5), /ambiguous invoice count/i);
  assert.throws(() => calculateInvoiceTiming([['2026-01-01', '2026-01-01']], MAX_INVOICE_ROWS), /row limit/i);
});

test('overdue uses a strict whole-day tolerance from the shipped timing settings', () => {
  const settings = parseTimingSettings(settingsText);
  assert.equal(settings.metric_revision, 'timing-v1');
  assert.equal(settings.overdue_tolerance_days, 3);
  assert.equal(isOverdue('2026-01-27', '2026-01-30', settings.overdue_tolerance_days), false);
  assert.equal(isOverdue('2026-01-26', '2026-01-30', settings.overdue_tolerance_days), true);
  assert.equal(isOverdue('2026-02-01', '2026-01-30', settings.overdue_tolerance_days), false);
});

test('timing settings and overdue dates refuse invalid values rather than guessing', () => {
  for (const raw of [
    '', '{}', '{"metric_revision":"timing-v2","overdue_tolerance_days":3}',
    '{"metric_revision":"timing-v1","overdue_tolerance_days":-1}',
    '{"metric_revision":"timing-v1","overdue_tolerance_days":31}',
    '{"metric_revision":"timing-v1","overdue_tolerance_days":3.5}',
    '{"metric_revision":"timing-v1","overdue_tolerance_days":true}',
    '{"metric_revision":"timing-v1","overdue_tolerance_days":3,"extra":1}',
  ]) assert.throws(() => parseTimingSettings(raw), /settings/i);
  assert.throws(() => isOverdue('2026-02-30', '2026-03-01', 3), /date/i);
  for (const tolerance of [-1, 31, 1.5, true]) assert.throws(() => isOverdue('2026-01-01', '2026-01-10', tolerance), /tolerance/i);
});
