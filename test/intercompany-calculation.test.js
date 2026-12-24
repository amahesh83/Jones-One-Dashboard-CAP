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
  assert.deepEqual(dates([]), [['', '']]); // never the date of the invoice
  // Posted in February, counted by Paid in March: still the payment.
  assert.deepEqual(dates([header('1500000001', '2025-02-20', { type: 'KZ' })]), [['2025-02-20', '2025-02-20']]);
  // The same number in several years: the month chooses, else the latest one posted before it.
  const years = [header('1500000001', '2024-03-05', { year: '2024', type: 'KZ' }), header('1500000001', '2025-02-20', { type: 'KZ' }),
    header('1500000001', '2026-01-05', { year: '2026', type: 'KZ' })];
  assert.deepEqual(dates(years), [['2025-02-20', '2025-02-20']]);
  assert.deepEqual(dates([...years, header('1500000001', '2025-03-07', { year: '2027', type: 'KZ' })]), [['2025-03-07', '2025-03-07']]);
});

test('a Paid line with no item stops the calculation', () => {
  assert.throws(() => calculateIntercompany(input({
    headers: [header('5100000001', '2025-01-10')], items: [item('5100000001')], paid: [paid('1500000001')],
  })), /Paid line names an item that was not given/);
});

test('a migration entry and its reversal are both migration, on one day or later', () => {
  for (const reversed of ['2025-01-10', '2025-01-11']) {
    // The reversal's own type is not on the list and its number is the lower one.
    const result = calculateIntercompany(input({
      headers: [header('5100000001', '2025-01-10', { type: 'ZZ', reversal_document: '1700000001' }),
        header('1700000001', reversed, { type: 'KA', reversal_document: '5100000001' })],
      items: [item('5100000001'), item('1700000001', { posting_key: '22', debit_credit: 'S' })],
    }));
    assert.deepEqual(natures(result, 'BOUGHT').sort(), ['1700000001 MIGRATION', '5100000001 MIGRATION'], reversed);
  }
});

test('the invoice a payment names is the one of its year, or the only one with that number', () => {
  const run = (years) => calculateIntercompany(input({
    headers: [...years.map((year) => header('5100000001', `${year}-01-10`, { year })), header('1500000001', '2025-03-01', { type: 'KZ' })],
    items: [...years.map((year) => item('5100000001', { year })),
      item('1500000001', { posting_key: '25', debit_credit: 'S', invoice_reference: '5100000001' })],
    ledger: years.flatMap((year) => lines('5100000001', year === '2025' ? '400000' : '700000').map((row) => ({ ...row, year }))),
    paid: [paid('1500000001')],
  }));
  assert.deepEqual(natures(run(['2024', '2025']), 'PAID'), ['1500000001 GOODS_SERVICES']);
  assert.deepEqual(natures(run(['2024']), 'PAID'), ['1500000001 DIVIDEND']);
  assert.deepEqual(natures(run(['2023', '2024']), 'PAID'), ['1500000001 NOT_KNOWN NOTHING_CLEARED']);
});

test('every invoice and credit memo posting key is a line of its side, and a special G/L line is neither', () => {
  const figures = (side, keys, more = {}) => calculateIntercompany(input({
    partners: [{ side, number: 'ICSS01', company: 'SS01', state: 'CONFIRMED' }],
    headers: keys.map((key) => header(`51000000${key}`, '2025-01-10')),
    items: keys.map((key) => item(`51000000${key}`, { side, posting_key: key, ...more })),
  })).lines.map((line) => line.figure);
  assert.deepEqual(figures('SUPPLIER', ['21', '22', '31', '32']), ['BOUGHT', 'BOUGHT', 'BOUGHT', 'BOUGHT']);
  assert.deepEqual(figures('CUSTOMER', ['01', '02', '11', '12']), ['SOLD', 'SOLD', 'SOLD', 'SOLD']);
  assert.deepEqual(figures('SUPPLIER', ['31'], { special_gl: 'A' }), ['SPECIAL_GL']);
});

test('the month of a paid line is the Paid one, and the rate date is not the posting date', () => {
  const result = calculateIntercompany(input({
    headers: [header('5100000001', '2025-01-10', { rate_date: '2025-01-08' }), header('1500000001', '2025-02-28', { type: 'KZ' })],
    items: [item('5100000001'), item('1500000001', { posting_key: '25', debit_credit: 'S' })], paid: [paid('1500000001')],
  }));
  assert.deepEqual(result.lines.map((line) => [line.figure, line.month, line.rate_date]),
    [['PAID', '2025-03', '2025-02-28'], ['BOUGHT', '2025-01', '2025-01-08']]);
});

test('accounts that were not copied are not read, and only an account that gave a nature is left to confirm', () => {
  const run = (more) => calculateIntercompany(input({
    headers: [header('5100000001', '2025-01-10')], items: [item('5100000001')],
    ledger: [cost('5100000001', '160000', { account_type: 'K', debit_credit: 'H' }),
      cost('5100000001', '400000', { amount: '60.00', local_amount: '60.00' }),
      cost('5100000001', '190000', { amount: '40.00', local_amount: '40.00' })],
    account_list: [{ ...listed('400000', 'GOODS_SERVICES'), state: 'PROPOSED' }, { ...listed('190000', 'CLEARING'), state: 'PROPOSED' }],
    ...more,
  }));
  assert.deepEqual(run({}).unconfirmed_accounts, [{ chart: 'C1', account: '400000' }]);
  const without = run({ accounts_copied: false });
  assert.deepEqual(natures(without, 'BOUGHT'), ['5100000001 NOT_KNOWN NOT_COPIED']);
  assert.deepEqual(without.accounts.map((part) => part.kind), ['NOT_COPIED']);
});

test('a round amount of exactly 100,000 without an order is pointed out', () => {
  const points = (amount) => calculateIntercompany(input({
    headers: [header('5100000001', '2025-01-10')], items: [item('5100000001', { amount, local_amount: amount })],
  })).points.map((point) => point.code);
  assert.ok(points('100000.00').includes('NO_ORDER_LARGE_ROUND'));
  assert.ok(!points('99999.99').includes('NO_ORDER_LARGE_ROUND'));
});

// Payable and retention lines of one party, in both books and on every order route.
const chain = (side, awtyp, account, second = 'ICSS01') => {
  const [kind, own, other] = side === 'SUPPLIER' ? ['K', 'H', 'S'] : ['D', 'S', 'H'];
  const partnerLine = (amount, party) => cost('5100000001', '160000', { account_type: kind, debit_credit: own, amount, local_amount: amount, party });
  const posting_key = side === 'SUPPLIER' ? '31' : '01';
  return calculateIntercompany(input({
    partners: ['ICSS01', 'ICSS02'].map((number) => ({ side, number, company: 'SS01', state: 'CONFIRMED' })),
    headers: [header('5100000001', '2025-01-10', { awtyp })],
    items: [['001', '90.00', 'ICSS01'], ['002', '10.00', second]].map(([line, amount, partner]) =>
      item('5100000001', { item: line, side, partner, posting_key, debit_credit: own, amount, local_amount: amount })),
    ledger: [partnerLine('90.00', 'ICSS01'), partnerLine('10.00', second), cost('5100000001', account, { debit_credit: other })],
  }));
};
const shown = (result) => result.lines.map((line) => `${line.nature} ${line.nature_from} ${line.nature_reason}`.trim());

test('several lines of one party take the nature of an order route, listed or not, for purchases and sales', () => {
  for (const awtyp of ['DIDPC', 'RMRP', 'CATS', 'COBK']) {
    for (const side of ['SUPPLIER', 'CUSTOMER']) {
      const name = `${awtyp} ${side}`;
      const unlisted = chain(side, awtyp, '799999');
      assert.deepEqual(shown(unlisted), ['GOODS_SERVICES ROUTE', 'GOODS_SERVICES ROUTE'], name);
      assert.equal(unlisted.points.filter((point) => point.code === 'ACCOUNT_NOT_LISTED').length, 2, name);
      assert.deepEqual(shown(chain(side, awtyp, '700000')), ['DIVIDEND ACCOUNTS', 'DIVIDEND ACCOUNTS'], name);
      assert.deepEqual(shown(chain(side, awtyp, '400000', 'ICSS02')),
        ['NOT_KNOWN  SEVERAL_PARTIES', 'NOT_KNOWN  SEVERAL_PARTIES'], name);
    }
  }
});

test('several lines of one party are not several parties on a direct invoice either', () => {
  const direct = chain('SUPPLIER', 'BKPF', '400000');
  assert.deepEqual(shown(direct), ['GOODS_SERVICES ACCOUNTS', 'GOODS_SERVICES ACCOUNTS']);
  assert.deepEqual(direct.accounts.filter((part) => direct.lines[part.line].figure === 'BOUGHT' && direct.lines[part.line].route !== 'SUBCONTRACT_CHAIN')
    .map((part) => `${part.kind} ${part.account} ${part.amount}`), ['NET 400000 90.00', 'NET 400000 10.00']);
  assert.deepEqual(shown(chain('SUPPLIER', 'BKPF', '799999')), ['NOT_KNOWN  ACCOUNT_NOT_LISTED', 'NOT_KNOWN  ACCOUNT_NOT_LISTED']);
});
