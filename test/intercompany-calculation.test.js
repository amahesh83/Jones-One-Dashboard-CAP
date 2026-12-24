// What the calculation does past the parity case (parity/intercompany): a reversal and a payment take the nature of
// what they reverse or clear, and bad input stops it. All values are made up.
import assert from 'node:assert/strict';
import test from 'node:test';
import { calculateIntercompany } from '../srv/measures/intercompany.ts';

const header = (document, posting_date, more = {}) => ({
  company: 'BB01', document, year: '2025', type: 'KR', awtyp: 'BKPF', posting_date, rate_date: posting_date,
  reference: '', cross_company_number: '', header_text: '', reversal_document: '', ...more,
});
const item = (document, more = {}) => ({
  company: 'BB01', document, year: '2025', item: '001', side: 'SUPPLIER', partner: 'ICSS01', posting_key: '31',
  debit_credit: 'H', special_gl: '', currency: 'EUR', amount: '100.00', local_amount: '100.00', order: '',
  clearing_document: '', invoice_reference: '', on_account: false, ...more,
});
const cost = (document, account, more = {}) => ({
  company: 'BB01', document, year: '2025', account_type: 'S', debit_credit: 'S', amount: '100.00', local_amount: '100.00',
  account, tax_key: null, ...more,
});
// The supplier line of a document and its other line.
const lines = (document, account, more = {}) => [
  cost(document, '160000', { account_type: 'K', debit_credit: 'H' }), cost(document, account, more)];
const paid = (document, event_document = document) => ({
  company: 'BB01', document, year: '2025', item: '001', event_document, month: '2025-03', currency: 'EUR',
  amount: '100.00', local_amount: '100.00',
});
const listed = (account, nature) => ({ chart: 'C1', account, nature, direction: '', state: 'CONFIRMED' });

const input = (more) => ({
  companies: ['BB01', 'SS01'].map((company) => ({ company, currency: 'EUR', chart: 'C1', has_postings: true })),
  decimals: { EUR: 2 }, order_accounts: [], paid: [], accounts_copied: true, migration_types: ['ZZ'],
  partners: [{ side: 'SUPPLIER', number: 'ICSS01', company: 'SS01', state: 'CONFIRMED' }],
  account_list: [listed('400000', 'GOODS_SERVICES'), listed('700000', 'DIVIDEND')],
  headers: [], items: [], ledger: [], ...more,
});
const natures = (result, figure) => result.lines.filter((line) => line.figure === figure)
  .map((line) => `${line.document} ${line.nature} ${line.nature_reason}`.trim());

test('a reversal takes the nature of the document it reverses, the earlier of the two', () => {
  const result = calculateIntercompany(input({
    headers: [header('5100000001', '2025-01-10', { reversal_document: '5100000002' }),
      header('5100000002', '2025-02-10', { type: 'KA', reversal_document: '5100000001' })],
    items: [item('5100000001'), item('5100000002', { posting_key: '22', debit_credit: 'S' })],
    // The reversing document's own account would say goods and services.
    ledger: [...lines('5100000001', '700000'), cost('5100000002', '160000', { account_type: 'K' }),
      cost('5100000002', '400000', { debit_credit: 'H' })],
  }));
  assert.deepEqual(natures(result, 'BOUGHT'), ['5100000001 DIVIDEND', '5100000002 DIVIDEND']);
});

test('a payment takes the nature of the invoice it cleared or names, and mixed natures are not known', () => {
  const run = (payment) => calculateIntercompany(input({
    headers: [header('5100000001', '2025-01-10'), header('5100000002', '2025-01-11'), header('1500000001', '2025-03-01', { type: 'KZ' })],
    items: [item('5100000001', { clearing_document: 'C1' }), item('5100000002', { clearing_document: 'C2' }),
      item('1500000001', { posting_key: '25', debit_credit: 'S', ...payment })],
    ledger: [...lines('5100000001', '700000'), ...lines('5100000002', '400000')], paid: [paid('1500000001')],
  }));
  assert.deepEqual(natures(run({ clearing_document: 'C1' }), 'PAID'), ['1500000001 DIVIDEND']);
  assert.deepEqual(natures(run({ invoice_reference: '5100000002' }), 'PAID'), ['1500000001 GOODS_SERVICES']);
  assert.deepEqual(natures(run({ clearing_document: 'C1', invoice_reference: '5100000002' }), 'PAID'),
    ['1500000001 NOT_KNOWN SEVERAL_NATURES']);
  assert.deepEqual(natures(run({}), 'PAID'), ['1500000001 NOT_KNOWN NOTHING_CLEARED']);
});

test('input that cannot be right stops the calculation', () => {
  const one = (more, extra = {}) => () => calculateIntercompany(input({
    headers: [header('5100000001', '2025-01-10')], items: [item('5100000001', more)], ...extra,
  }));
  assert.throws(one({ amount: '-100.00' }), /must be unsigned/);
  assert.throws(one({ debit_credit: 'X' }), /must be S or H/);
  assert.throws(one({ currency: 'GBP' }), /no decimal places/);
  assert.throws(one({}, { items: [item('5100000001'), item('5100000001')] }), /listed twice/);
});

test('a paid line is dated by its payment document, and says so when that document is not there', () => {
  const dates = (payment) => calculateIntercompany(input({
    headers: [header('5100000001', '2025-01-10'), ...payment], items: [item('5100000001', { clearing_document: 'C1' })],
    ledger: lines('5100000001', '400000'), paid: [paid('5100000001', '1500000001')],
  })).lines.filter((line) => line.figure === 'PAID').map((line) => [line.posting_date, line.rate_date]);
  assert.deepEqual(dates([header('1500000001', '2025-03-01', { type: 'KZ', rate_date: '2025-02-27' })]), [['2025-03-01', '2025-02-27']]);
  assert.deepEqual(dates([]), [['2025-01-10', '']]);
});
