// How a partner line splits into the accounts on the other lines of its document (docs/measures/intercompany.md,
// "G/L account and net amount"). All values are made up.
import assert from 'node:assert/strict';
import test from 'node:test';
import { parseDecimal, toFixedDecimal } from '../srv/measures/decimal.ts';
import { accountParts } from '../srv/measures/intercompany-accounts.ts';

const amounts = { amount: parseDecimal('100.00'), local_amount: parseDecimal('90.00'), plus: 'S', onOrder: null, specialLine: false, copied: true };
const line = (account_type, debit_credit, amount, local_amount, account = '400000', tax_key = null) =>
  ({ account_type, debit_credit, amount, local_amount, account, tax_key });
const kinds = (lines, more = {}) => accountParts({ ...amounts, ...more, lines }).map((part) => part.kind);
const supplierLine = line('K', 'H', '100.00', '90.00', '160000');
const cost = line('S', 'S', '100.00', '90.00');

test('net and VAT stay apart, and a line on the other side is taken off', () => {
  const parts = accountParts({ ...amounts, lines: [supplierLine, line('S', 'S', '90.00', '81.00'), line('S', 'S', '30.00', '27.00', '150000', 'VST'),
    line('S', 'H', '20.00', '18.00')] });
  assert.deepEqual(parts.map((part) => `${part.kind} ${part.account} ${toFixedDecimal(part.amount, 2)} ${toFixedDecimal(part.local_amount, 2)}`),
    ['NET 400000 70.00 63.00', 'VAT 150000 30.00 27.00']);
});

test('a chain shows the accounts of its order, and several partners in one document are not split', () => {
  const [onOrder] = accountParts({ ...amounts, onOrder: '400000 500000', lines: [supplierLine] });
  assert.deepEqual([onOrder.kind, onOrder.account, toFixedDecimal(onOrder.amount, 2)], ['ON_ORDER', '400000 500000', '100.00']);
  assert.deepEqual(kinds([supplierLine, line('D', 'S', '100.00', '90.00')]), ['SEVERAL_PARTIES']);
});

test('accounts that do not add up in either currency are not shown', () => {
  assert.deepEqual(kinds([supplierLine, cost]), ['NET']);
  assert.deepEqual(kinds([supplierLine, line('S', 'S', '100.00', '89.99')]), ['NOT_WORKED_OUT']);
  assert.deepEqual(kinds([supplierLine, line('S', 'S', '99.00', '90.00')]), ['NOT_WORKED_OUT']);
  assert.deepEqual(kinds([supplierLine]), ['NOT_WORKED_OUT']);
  assert.deepEqual(kinds([]), ['NOT_WORKED_OUT']);
  assert.deepEqual(kinds([supplierLine, line('S', 'S', '100.00', '90.00', null)]), ['NOT_WORKED_OUT']);
  assert.deepEqual(kinds([supplierLine, cost], { specialLine: true }), ['NOT_WORKED_OUT']);
});

test('a load without the G/L account says so, and is not read as no account', () => {
  assert.deepEqual(kinds([supplierLine, line('S', 'S', '100.00', '90.00', null)], { copied: false }), ['NOT_COPIED']);
});

test('on the sales side a debit on another line takes off, and MWS is output VAT', () => {
  const customerLine = line('D', 'S', '100.00', '90.00', '140000');
  const split = (lines, more = {}) => accountParts({ ...amounts, plus: 'H', lines, ...more })
    .map((part) => `${part.kind} ${part.account} ${toFixedDecimal(part.amount, 2)} ${toFixedDecimal(part.local_amount, 2)}`);
  assert.deepEqual(split([customerLine, line('S', 'H', '90.00', '81.00', '800000'), line('S', 'H', '30.00', '27.00', '175000', 'MWS'),
    line('S', 'S', '20.00', '18.00', '800000')]), ['NET 800000 70.00 63.00', 'VAT 175000 30.00 27.00']);
  // A credit memo: the whole figure is negative, and so are its parts.
  assert.deepEqual(split([line('D', 'H', '100.00', '90.00', '140000'), line('S', 'S', '100.00', '90.00', '800000')],
    { amount: parseDecimal('-100.00'), local_amount: parseDecimal('-90.00') }), ['NET 800000 -100.00 -90.00']);
});

test('VAT and net on one account stay two parts', () => {
  const parts = accountParts({ ...amounts, lines: [supplierLine, line('S', 'S', '80.00', '72.00'), line('S', 'S', '20.00', '18.00', '400000', 'VST')] });
  assert.deepEqual(parts.map((part) => `${part.kind} ${part.account} ${toFixedDecimal(part.amount, 2)}`), ['NET 400000 80.00', 'VAT 400000 20.00']);
});

test('a line with an unknown debit or credit sign is not worked out', () => {
  for (const sign of ['', 'X']) assert.deepEqual(kinds([supplierLine, line('S', sign, '100.00', '90.00')]), ['NOT_WORKED_OUT'], sign);
});

test('a chain whose order has no account stays on the order', () => {
  assert.deepEqual(kinds([supplierLine, cost], { onOrder: '' }), ['ON_ORDER']);
});

test('several lines of one party are one party, and one amount is never split', () => {
  const half = (amount, local, party = 'A1') => ({ ...line('K', 'H', amount, local, '160000'), party });
  const two = [half('60.00', '54.00'), half('40.00', '36.00')];
  const of = (lines, more = {}) => accountParts({ ...amounts, amount: parseDecimal('60.00'), local_amount: parseDecimal('54.00'), ...more, lines })
    .map((part) => `${part.kind} ${part.account} ${toFixedDecimal(part.amount, 2)}`.replace('  ', ' '));
  assert.deepEqual(of([...two, cost]), ['NET 400000 60.00']);
  const mixed = [...two, line('S', 'S', '80.00', '72.00'), line('S', 'S', '20.00', '18.00', '400000', 'VST')];
  assert.deepEqual(of(mixed), ['NOT_WORKED_OUT 60.00']);
  assert.deepEqual(of(mixed, { amount: null, local_amount: null }), ['NET 400000 80.00', 'VAT 400000 20.00']);
  assert.deepEqual(of([two[0], half('40.00', '36.00', 'A2'), cost]), ['SEVERAL_PARTIES 60.00']);
  assert.deepEqual(of([two[0], { ...line('D', 'H', '40.00', '36.00', '140000'), party: 'A1' }, cost]), ['SEVERAL_PARTIES 60.00']);
});
