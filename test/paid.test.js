import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { parseCsv } from '../srv/measures/csv.ts';
import { calculatePaid } from '../srv/measures/paid.ts';

const inputDir = new URL('../parity/paid/input/', import.meta.url);
const rows = parseCsv(readFileSync(new URL('ledger.csv', inputDir), 'utf8'));
const [header, ...values] = rows;
const ledger = values.map((value) => Object.fromEntries(header.map((field, index) => [field, value[index]])));
const expected = JSON.parse(readFileSync(new URL('../parity/paid/expected.json', import.meta.url), 'utf8'));
const precision = { BHD: 3, JPY: 0 };

test('P1-P10: Paid monthly parity uses event dates and keeps classes, companies and currencies separate', () => {
  const actual = calculatePaid(ledger, precision);
  assert.deepEqual(actual, expected);
  assert.equal(actual.groups.some((group) => group.row_keys.includes('1500000010/001')), false, 'ZR must be excluded');
  assert.equal(actual.groups.some((group) => group.entry_class === 'PAID_NET'), false, 'PAID_NET stays withheld');
});

test('P8: reversal is negative in its own month, not the original payment month', () => {
  const original = { ...ledger[0], gross_document: '110.000', gross_local: '1100' };
  const reversal = { ...original, payment_key: '1500000007', payment_date: '2026-02-10', reversal: 'Y' };
  const groups = calculatePaid([original, reversal], precision).groups.filter((group) => group.basis === 'DOCUMENT');
  assert.deepEqual(groups.map(({ month, total, row_keys }) => [month, total, row_keys]), [
    ['2026-01', '110.000', ['1500000001/001']], ['2026-02', '-110.000', ['1500000007/001']],
  ]);
});

test('P5/P7: key-21, unclassified and down-payment amounts stay out of vendor payments', () => {
  const groups = calculatePaid(ledger, precision).groups;
  const classes = groups.filter((group) => group.basis === 'DOCUMENT' && group.company_code === 'S001' && group.currency === 'BHD' && group.month === '2026-01');
  assert.deepEqual(classes.map(({ entry_class, total }) => [entry_class, total]), [
    ['DOWN_PAYMENT', '44.000'], ['NON_CASH_21', '11.000'], ['UNCLASSIFIED', '55.000'], ['VENDOR_PAYMENT', '132.000'],
  ]);
  assert.equal(classes.find((group) => group.entry_class === 'DOWN_PAYMENT')?.row_keys[0], '1500000006/001');
});

test('P8: reversed down payments have a positive and a negative event on their own dates', () => {
  const original = { ...ledger[5], payment_key: '1600000001', payment_date: '2026-01-29', gross_document: '30.000', gross_local: '300' };
  const reversal = { ...original, payment_key: '1600000002', payment_date: '2026-02-02', reversal: 'Y' };
  const groups = calculatePaid([original, reversal], precision).groups;
  assert.deepEqual(groups.filter((group) => group.basis === 'DOCUMENT').map(({ month, total }) => [month, total]), [
    ['2026-01', '30.000'], ['2026-02', '-30.000'],
  ]);
});

test('amounts remain exact above the JavaScript safe integer range', () => {
  const large = { ...ledger[0], gross_document: '999999999999999999.99', currency_document: 'BHD' };
  const penny = { ...ledger[1], gross_document: '0.01', currency_document: 'BHD', payment_date: large.payment_date };
  const result = calculatePaid([large, penny], precision);
  assert.equal(result.groups.find((group) => group.basis === 'DOCUMENT')?.total, '1000000000000000000.000');
});
