// What the intercompany screen says and how it arranges an answer. Made-up companies and amounts.
import assert from 'node:assert/strict';
import test from 'node:test';
import { MIGRATION_ENTRIES_WORDS, MIGRATION_LIST, NO_ACCESS, accountWords, bookTables, errorWords, eurTotalRows,
  figureOfBlock, lineCount, migrationListNotice, migrationListState, noPaymentDetail, figureOfPair, figureWords, holds,
  natureOfLine, outcomeWords, pairCounts, pointWords, rowWords, splitPairs }
  from '../app/dashboard/pages/intercompany/words.js';

const total = (figure, nature, amount, extra = {}) =>
  ({ currency: 'EUR', state: 'CONFIRMED', figure, nature, reason: '', amount, lines: 1, ...extra });

test('booked invoices make one table for each currency and state, amounts as they came, with "Not known" always there', () => {
  const [table, ...others] = bookTables([
    total('BOUGHT', 'ALL', '150.00'), total('BOUGHT', 'DIVIDEND', '50.00'), total('BOUGHT', 'GOODS_SERVICES', '100.00'),
    total('SOLD', 'GOODS_SERVICES', '90.00'),
  ]);
  assert.equal(others.length, 0);
  assert.deepEqual(table.rows.map((row) => [rowWords(row), row.BOUGHT?.amount, row.SOLD?.amount, Boolean(row.none)]), [
    ['Goods and services', '100.00', '90.00', false], ['Dividend', '50.00', undefined, false],
    ['Not known', undefined, undefined, true], ['All booked', '150.00', undefined, false],
  ]);
  const unknown = bookTables([total('BOUGHT', 'NOT_KNOWN', '1.00', { reason: 'ACCOUNT_NOT_LISTED' }),
    total('BOUGHT', 'GOODS_SERVICES', '2.00', { state: 'TO_BE_CONFIRMED' })]);
  assert.deepEqual(unknown.map((found) => found.state), ['CONFIRMED', 'TO_BE_CONFIRMED']);
  assert.deepEqual(unknown[0].rows.map(rowWords), ['Not known: account not in the list']);
});

test('a result is told only with both books, and a book that is not held says so', () => {
  const row = { access: 'BOTH', compared: true, outcome: 'CANNOT_COMPARE', outcome_reason: 'NOT_LOADED' };
  assert.equal(outcomeWords(row), 'Cannot compare: the other company is not in this load');
  assert.equal(outcomeWords({ ...row, compared: false }), 'Not compared');
  assert.equal(outcomeWords({ ...row, access: 'BUYER' }), 'Needs both books');
  assert.deepEqual(['BOUGHT', 'PAID', 'SOLD'].map((figure) => holds({ access: 'BUYER' }, figure)), [true, true, false]);
  assert.equal(holds({ access: 'SELLER' }, 'SOLD'), true);
  assert.equal(NO_ACCESS, 'You do not have access to this company');
});

test('pairs with nothing to compare stand apart, and only pairs seen in both books can agree', () => {
  const pairs = [
    { compared: true, access: 'BOTH', outcome: 'AGREES' }, { compared: true, access: 'BOTH', outcome: 'DIFFERS' },
    { compared: true, access: 'SELLER', outcome: null }, { compared: false, access: 'BOTH', outcome: null },
  ];
  assert.deepEqual(splitPairs(pairs).map((rows) => rows.length), [3, 1]);
  assert.deepEqual(pairCounts(pairs), { agree: 1, both: 2, one: 1 });
});

test('a figure asks for exactly what it shows, and a line says where its nature comes from', () => {
  const pair = { currency: 'EUR', state: 'CONFIRMED' };
  assert.deepEqual(figureOfPair(pair, 'SOLD'), { ...pair, figure: 'SOLD', nature: 'GOODS_SERVICES' });
  assert.deepEqual(figureOfPair(pair, 'PAID'), { ...pair, figure: 'PAID' });
  assert.deepEqual(figureOfBlock({ ...pair, figure: 'BOUGHT', nature: 'DIVIDEND', direction: 'PAYABLE', amount: '1.00' }),
    { ...pair, figure: 'BOUGHT', nature: 'DIVIDEND', reason: '', direction: 'PAYABLE' });
  assert.equal(figureWords({ seller: 'ZB01', buyer: 'ZA01', ...pair, figure: 'BOUGHT', nature: 'DIVIDEND', direction: 'PAYABLE' }),
    'ZB01 to ZA01 · Bought, Dividend, payable · EUR · Confirmed');
  assert.equal(natureOfLine({ nature: 'LOAN', nature_direction: 'RECEIVABLE', nature_proposed: true, nature_from: 'ACCOUNTS' }),
    'Loan, receivable (proposed)');
  assert.equal(natureOfLine({ nature: 'GOODS_SERVICES', nature_from: 'ROUTE' }), 'Goods and services, from the booking route');
  assert.equal(accountWords({ accounts: [{ account: '1' }, { account: '1' }, { account: '2' }] }), '1, 2');
  assert.equal(accountWords({ accounts: [] }), 'Not available');
});

test('a failed request says what the person can do, and repeats nothing they sent', () => {
  assert.equal(errorWords({ status: 424 }), 'The intercompany report has not been published for these companies.');
  assert.equal(errorWords({ status: 409 }), 'The data has changed. Refresh.');
  assert.equal(errorWords({ status: 500, message: 'secret' }), 'Could not load. Try again.');
});

test('a payment that is not in the load is not called a missing rate', () => {
  const unpaid = [{ amount: 'GBP 100.00', lines: 1 }];
  assert.equal(noPaymentDetail({ rateType: 'EURX', converted: null, rated: [], unpaid }),
    'No EUR amount. Not converted: GBP 100.00 (1 line), the payment is not in this load, so there is no rate date.');
  assert.equal(noPaymentDetail({ rateType: 'M', converted: 'EUR 9.00', rated: [{ amount: 'JPY 5', lines: 2 }], unpaid }),
    'EUR 9.00 converted. Not converted: JPY 5 (2 lines), no M rate for this date. ' +
    'Not converted: GBP 100.00 (1 line), the payment is not in this load, so there is no rate date.');
  assert.deepEqual([lineCount(1), lineCount(0), lineCount(3)], ['1 line', '0 lines', '3 lines']);
});

test('EUR totals make one table for each state with the service figure, and the partner list is told in words', () => {
  const part = { state: 'incomplete', total: '9.00', lines: 4 };
  const [table] = bookTables(eurTotalRows([{ state: 'CONFIRMED', figure: 'SOLD', nature: 'ALL', reason: '', eur: part }]));
  assert.deepEqual([table.currency, table.rows.at(-1).SOLD], ['EUR', { amount: part, lines: 4 }]);
  assert.equal(pointWords('OUTSIDE_BY_LIST'), 'Numbers the group partner list leaves out');
  assert.match(pointWords('OUTSIDE_CONFLICT'), /marks as outside, but another sign says group company$/);
  assert.equal(errorWords({ status: 424, code: 'EurHeldBack' }), 'EUR is held back: a check failed');
  assert.equal(errorWords({ status: 424, code: 'EurNotAvailable' }), 'EUR is available after the next load');
});

test('migration entries say what they are and stay in Invoiced, and the list has three honest states', () => {
  assert.match(MIGRATION_ENTRIES_WORDS, /^Migration entries are open items carried over from another system, not trade of the year\./);
  assert.match(MIGRATION_ENTRIES_WORDS, /They stay in Invoiced; here they are shown apart and never compared\.$/);

  // unchanged: a recorded list version, and a report built with an empty list
  assert.equal(migrationListState({ migration_list_changed: false, migration_list_version: 'abc123' }), MIGRATION_LIST.UNCHANGED);
  assert.equal(migrationListNotice({ migration_list_changed: false, migration_list_version: 'abc123' }),
    'The list of migration document types has not changed since this report was built.');
  assert.equal(migrationListState({ migration_list_changed: false, migration_list_version: '' }), MIGRATION_LIST.UNCHANGED);
  assert.equal(migrationListNotice({ migration_list_changed: false, migration_list_version: '' }),
    'This report was built with an empty list of migration document types, so nothing is a migration entry.');

  // changed: also when the report was built before the list version was recorded
  assert.equal(migrationListState({ migration_list_changed: true, migration_list_version: 'abc123' }), MIGRATION_LIST.CHANGED);
  assert.equal(migrationListState({ migration_list_changed: true, migration_list_version: null }), MIGRATION_LIST.CHANGED);
  assert.equal(migrationListNotice({ migration_list_changed: true, migration_list_version: 'abc123' }),
    'The list of migration document types has changed since this report was built. The change shows after the next load.');

  // not available: not recorded, or the answer does not carry the fields at all
  assert.equal(migrationListState({ migration_list_changed: false, migration_list_version: null }), MIGRATION_LIST.NOT_AVAILABLE);
  assert.equal(migrationListNotice({ migration_list_changed: false, migration_list_version: null }),
    'This report was built before the migration document types list version was recorded, so the list it used is not available.');
  for (const answer of [{}, null]) {
    assert.equal(migrationListState(answer), MIGRATION_LIST.NOT_AVAILABLE);
    assert.equal(migrationListNotice(answer),
      'The list of migration document types this report was built with is not available, so whether it has changed cannot be checked.');
  }
});
