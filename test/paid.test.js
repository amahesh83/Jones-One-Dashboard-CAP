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
  const rows = actual.groups.flatMap((group) => group.classes.flatMap((item) => item.row_keys));
  assert.equal(rows.includes('1500000010/001'), false, 'ZR must be excluded');
  assert.equal(actual.groups.some((group) => group.classes.some((item) => item.entry_class === 'PAID_NET')), false, 'PAID_NET stays withheld');
});

test('P8: reversal is negative in its own month, not the original payment month', () => {
  const original = { ...ledger[0], gross_document: '110.000', gross_local: '1100' };
  const reversal = { ...original, payment_key: '1500000007', payment_date: '2026-02-10', reversal: 'Y' };
  const groups = calculatePaid([original, reversal], precision).groups.filter((group) => group.basis === 'DOCUMENT');
  assert.deepEqual(groups.map(({ month, paid_total, classes }) => [month, paid_total, classes[0].row_keys]), [
    ['2026-01', '110.000', ['1500000001/001']], ['2026-02', '-110.000', ['1500000007/001']],
  ]);
});

test('P8/P10: later-month reversals keep BHD and JPY precision across companies', () => {
  const groups = calculatePaid(ledger, precision).groups;
  const paid = (basis, company, currency, month) => groups
    .find((group) => group.basis === basis && group.company_code === company && group.currency === currency && group.month === month)
    ?.classes.find((item) => item.entry_class === 'VENDOR_PAYMENT');

  assert.deepEqual([
    paid('DOCUMENT', 'S001', 'BHD', '2026-01')?.total,
    paid('DOCUMENT', 'S001', 'BHD', '2026-02')?.total,
    paid('DOCUMENT', 'S002', 'JPY', '2026-01')?.total,
    paid('DOCUMENT', 'S002', 'JPY', '2026-02')?.total,
    paid('LOCAL', 'S002', 'BHD', '2026-01')?.total,
    paid('LOCAL', 'S002', 'BHD', '2026-02')?.total,
  ], ['132.000', '31.900', '1100', '-1100', '0.110', '-0.110']);
  assert.deepEqual(paid('DOCUMENT', 'S002', 'JPY', '2026-02')?.row_keys, ['0000000002/001']);
});

test('P5/P7: key-21, unclassified and down-payment amounts stay out of vendor payments', () => {
  const groups = calculatePaid(ledger, precision).groups;
  const january = groups.find((group) => group.basis === 'DOCUMENT' && group.company_code === 'S001' && group.currency === 'BHD' && group.month === '2026-01');
  assert.deepEqual(january?.classes.map(({ entry_class, total }) => [entry_class, total]), [
    ['DOWN_PAYMENT', '44.000'], ['NON_CASH_21', '11.000'], ['UNCLASSIFIED', '55.000'], ['VENDOR_PAYMENT', '132.000'],
  ]);
  assert.equal(january?.paid_total, '132.000');
  assert.equal(january?.classes.find((group) => group.entry_class === 'DOWN_PAYMENT')?.row_keys[0], '1500000006/001');
});

test('settlement-only, key-21-only and down-payment-only months retain zero Paid and separate source rows', () => {
  const groups = calculatePaid(ledger, precision).groups.filter((group) => group.basis === 'DOCUMENT' && group.company_code === 'S001' && group.currency === 'BHD');
  assert.deepEqual(groups.filter((group) => ['2026-04', '2026-05'].includes(group.month)).map((group) => [group.month, group.paid_total, group.classes]), [
    ['2026-04', '0.000', [{ entry_class: 'UNCLASSIFIED', total: '20.000', row_keys: ['1500000011/001'] }]],
    ['2026-05', '0.000', [{ entry_class: 'NON_CASH_21', total: '5.500', row_keys: ['1500000012/001'] }]],
  ]);
  const downPaymentOnly = groups.find((group) => group.month === '2026-06');
  assert.equal(Object.hasOwn(downPaymentOnly ?? {}, 'paid_total'), false, 'down-payment-only month has no PAID_GROSS total');
  assert.deepEqual(downPaymentOnly?.classes, [{ entry_class: 'DOWN_PAYMENT', total: '7.000', row_keys: ['1500000013/001'] }]);
  assert.equal(groups.some((group) => group.month === '2026-07'), false, 'months without observed rows stay absent');
});

test('S002 keeps its canonical clearing key unclassified and never substitutes the invoice amount for Paid', () => {
  const group = calculatePaid(ledger, precision).groups.find((item) => item.basis === 'DOCUMENT' && item.company_code === 'S002' && item.currency === 'JPY' && item.month === '2026-01');
  assert.equal(group?.paid_total, '1100');
  assert.deepEqual(group?.classes, [
    { entry_class: 'UNCLASSIFIED', total: '500', row_keys: ['0000000001/002'] },
    { entry_class: 'VENDOR_PAYMENT', total: '1100', row_keys: ['0000000001/001'] },
  ]);
  assert.equal(group?.classes.some((item) => item.row_keys.includes('5200000001/001')), false);
});

test('P8: reversed down payments have a positive and a negative event on their own dates', () => {
  const original = { ...ledger[5], payment_key: '1600000001', payment_date: '2026-01-29', gross_document: '30.000', gross_local: '300' };
  const reversal = { ...original, payment_key: '1600000002', payment_date: '2026-02-02', reversal: 'Y' };
  const groups = calculatePaid([original, reversal], precision).groups;
  assert.deepEqual(groups.filter((group) => group.basis === 'DOCUMENT').map((group) => [group.month, Object.hasOwn(group, 'paid_total'), group.classes[0].total]), [
    ['2026-01', false, '30.000'], ['2026-02', false, '-30.000'],
  ]);
});

test('amounts remain exact above the JavaScript safe integer range', () => {
  const large = { ...ledger[0], gross_document: '999999999999999999.99', currency_document: 'BHD' };
  const penny = { ...ledger[1], gross_document: '0.01', currency_document: 'BHD', payment_date: large.payment_date };
  const result = calculatePaid([large, penny], precision);
  assert.equal(result.groups.find((group) => group.basis === 'DOCUMENT')?.paid_total, '1000000000000000000.000');
});

test('unsigned reversal magnitudes and source currency precision are validated before aggregation', () => {
  const negativeReversal = { ...ledger[0], gross_document: '-110.000', reversal: 'Y' };
  assert.throws(() => calculatePaid([negativeReversal], precision), /unsigned magnitudes/);

  const fractionalJpyDebit = { ...ledger[4], payment_key: '1700000001', currency_document: 'JPY', gross_document: '0.5' };
  const fractionalJpyCredit = { ...fractionalJpyDebit, payment_key: '1700000002', debit_credit: 'H' };
  assert.throws(() => calculatePaid([fractionalJpyDebit, fractionalJpyCredit], precision), /precision/);
});
