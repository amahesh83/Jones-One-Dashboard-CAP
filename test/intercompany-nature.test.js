// The nature of an intercompany line: one test for each row of the rule. Synthetic accounts only.
import assert from 'node:assert/strict';
import test from 'node:test';
import { bookingRoute, documentNature, migrationNature, paymentNature } from '../srv/measures/intercompany-nature.ts';

const entry = (account, nature, direction = '', state = 'CONFIRMED') => [account, { account, nature, direction, state }];
const accounts = new Map([
  entry('400000', 'GOODS_SERVICES'), entry('410000', 'GOODS_SERVICES', '', 'PROPOSED'),
  entry('700000', 'DIVIDEND', 'PAYABLE'), entry('710000', 'DIVIDEND', 'RECEIVABLE'), entry('900000', 'CLEARING'),
]);
const net = (account) => ({ kind: 'NET', account });
const run = (parts, route = 'DIRECT_NO_ORDER', onlyPartnerLine = false) => documentNature({ parts, accounts, route, onlyPartnerLine });
const short = (result) => [result.nature, result.nature_from, result.nature_reason];

test('the booking route comes from the source, then the document type', () => {
  assert.deepEqual(['DIDPC', 'RMRP', 'CATS', 'COBK'].map((awtyp) => bookingRoute(awtyp, 'KR')),
    ['SUBCONTRACT_CHAIN', 'PURCHASE_ORDER', 'TIMESHEET', 'COST_REPOSTING']);
  assert.equal(bookingRoute('BKPF', 'DG'), 'DIRECT_NO_ORDER');
  assert.equal(bookingRoute('BKPF', 'SA'), 'JOURNAL');
});

test('accounts of one nature give it, VAT follows, and a proposed account is marked', () => {
  const result = run([net('400000'), { kind: 'VAT', account: '154000' }]);
  assert.deepEqual([...short(result), result.proposed], ['GOODS_SERVICES', 'ACCOUNTS', '', false]);
  assert.equal(run([net('400000'), net('410000')]).proposed, true);
  assert.equal(run([net('400000'), net('900000')]).nature, 'GOODS_SERVICES', 'a clearing account beside it says nothing');
});

test('a dividend account beats the booking route and carries its direction', () => {
  const result = run([net('700000')], 'PURCHASE_ORDER');
  assert.deepEqual([...short(result), result.direction], ['DIVIDEND', 'ACCOUNTS', '', 'PAYABLE']);
});

test('two natures, or an account not on the list, are not known and never split', () => {
  assert.deepEqual(short(run([net('400000'), net('700000')])), ['NOT_KNOWN', '', 'SEVERAL_NATURES']);
  assert.deepEqual(short(run([net('400000'), net('799999')], 'PURCHASE_ORDER')), ['NOT_KNOWN', '', 'ACCOUNT_NOT_LISTED']);
});

test('only the routes that give a nature do so without a usable account', () => {
  for (const route of ['SUBCONTRACT_CHAIN', 'PURCHASE_ORDER', 'TIMESHEET', 'COST_REPOSTING']) {
    assert.deepEqual(short(run([net('900000')], route)), ['GOODS_SERVICES', 'ROUTE', ''], route);
    assert.equal(run([{ kind: 'NOT_WORKED_OUT' }], route, true).nature_from, 'ROUTE', 'no account on the document');
    assert.equal(run([{ kind: 'NOT_COPIED' }], route).nature_from, 'ROUTE');
    assert.equal(run([{ kind: 'NOT_WORKED_OUT' }], route).nature, 'NOT_KNOWN', 'accounts that do not add up');
    assert.equal(run([{ kind: 'SEVERAL_PARTIES' }], route).nature_reason, 'SEVERAL_PARTIES');
  }
  assert.deepEqual(short(run([net('900000')])), ['NOT_KNOWN', '', 'NOT_WORKED_OUT']);
  assert.deepEqual(short(run([{ kind: 'NOT_COPIED' }], 'JOURNAL')), ['NOT_KNOWN', '', 'NOT_COPIED']);
});

test('a payment takes the nature of what it cleared', () => {
  const goods = run([net('400000')]);
  assert.equal(paymentNature([goods, run([net('410000')])]).nature, 'GOODS_SERVICES');
  assert.equal(paymentNature([goods, run([net('410000')])]).proposed, true);
  assert.equal(paymentNature([goods, run([net('700000')])]).nature_reason, 'SEVERAL_NATURES');
  assert.equal(paymentNature([]).nature_reason, 'NOTHING_CLEARED');
});

test('the direct document types are direct only when posted as accounting documents', () => {
  for (const type of ['KR', 'KG', 'KA', 'DR', 'DG', 'DA']) {
    assert.equal(bookingRoute('BKPF', type), 'DIRECT_NO_ORDER', type);
    assert.equal(bookingRoute('MADEUP', type), 'JOURNAL', type);
  }
});

test('several natures are reported before an account that is not on the list', () => {
  assert.equal(run([net('799999'), net('400000'), net('700000')]).nature_reason, 'SEVERAL_NATURES');
});

test('two directions give none, in a document and in a payment', () => {
  const paid = run([net('700000')]);
  const received = run([net('710000')]);
  assert.equal(run([net('700000'), net('710000')]).direction, '');
  assert.equal(paymentNature([paid, paid]).direction, 'PAYABLE');
  assert.equal(paymentNature([paid, received]).direction, '');
});

test('a payment keeps the source and the reason that all its lines share', () => {
  const byAccount = run([net('400000')]);
  const byRoute = run([net('900000')], 'PURCHASE_ORDER');
  assert.equal(paymentNature([byAccount, byAccount]).nature_from, 'ACCOUNTS');
  assert.equal(paymentNature([byRoute, byRoute]).nature_from, 'ROUTE');
  assert.equal(paymentNature([byAccount, byRoute]).nature_from, '');
  const notListed = run([net('799999')]);
  assert.deepEqual(short(paymentNature([notListed, notListed])), ['NOT_KNOWN', '', 'ACCOUNT_NOT_LISTED']);
});

test('a payment of lines that are not known for different reasons still shows one, whatever their order', () => {
  const notListed = run([net('799999')]);
  const notCopied = run([{ kind: 'NOT_COPIED' }]);
  assert.equal(paymentNature([notListed, notCopied]).nature_reason, 'ACCOUNT_NOT_LISTED');
  assert.equal(paymentNature([notCopied, notListed]).nature_reason, 'ACCOUNT_NOT_LISTED');
});

test('a migration entry says that its document type gave it', () => {
  assert.deepEqual(short(migrationNature()), ['MIGRATION', 'MIGRATION_TYPE', '']);
});
