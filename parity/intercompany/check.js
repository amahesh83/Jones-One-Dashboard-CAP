import { strict as assert } from 'node:assert';
import { addDecimal, compareDecimal, parseDecimal, subtractDecimal } from '../../srv/measures/decimal.ts';
import { calculate, recognise, shaped } from './calculate.js';
import { readCase } from './read.js';

const sum = (amounts) => amounts.reduce((total, amount) => addDecimal(total, amount), parseDecimal('0'));
const same = (actual, expected, what) => assert.equal(compareDecimal(actual, parseDecimal(expected)), 0, what);

// The sign of one item in a figure (the rule sheet's table).
const signed = (figure, item) => {
  const amount = parseDecimal(item.amount);
  return item.debit_credit === (figure === 'BOUGHT' ? 'H' : 'S') ? amount : subtractDecimal(parseDecimal('0'), amount);
};

export default async function check() {
  const { input, expected } = readCase();
  const items = new Map(input.items.map((item) => [`${item.company}/${item.document}/${item.item}`, item]));
  // A Paid row is an event of the Paid measure: `key`, or `key@document` for the event a reversal adds.
  const events = new Map(input.paid_events.map((event) => {
    const key = `${event.company}/${event.document}/${event.item}`;
    return [event.event_document === event.document ? key : `${key}@${event.event_document}`, event];
  }));
  const listed = [...expected.figures.filter((figure) => figure.figure !== 'PAID').flatMap((figure) => figure.rows),
    ...expected.figures.filter((figure) => figure.figure === 'PAID').flatMap((figure) => figure.rows.filter((key) => !key.includes('@'))),
    ...expected.excluded.map((entry) => entry.row)];
  assert.deepEqual([...listed].sort(), [...items.keys()].sort(), 'every item is in exactly one figure or exclusion');
  assert.deepEqual(expected.figures.filter((figure) => figure.figure === 'PAID').flatMap((figure) => figure.rows).sort(),
    [...events.keys()].sort(), 'Paid holds every Paid event once');

  const natures = ['GOODS_SERVICES', 'MIGRATION', 'DIVIDEND', 'LOAN', 'OTHER', 'NOT_KNOWN'];
  const keys = expected.figures.map((figure) =>
    [figure.figure, figure.company, figure.partner, figure.state, figure.currency, figure.nature].join('|'));
  assert.equal(new Set(keys).size, keys.length, 'one row for each figure and nature');
  for (const figure of expected.figures) {
    assert.ok(natures.includes(figure.nature), `a nature: ${figure.nature}`);
    const amounts = figure.figure === 'PAID' ? figure.rows.map((key) => parseDecimal(events.get(key).amount))
      : figure.rows.map((key) => signed(figure.figure, items.get(key)));
    same(sum(amounts), figure.amount, `${figure.figure} ${figure.company} ${figure.partner} ${figure.state} ${figure.currency}`);
  }

  // The amounts of a figure, one for each nature, or only those of one nature.
  const amountsOf = (figure, company, partner, state, currency, nature) => expected.figures.filter((entry) =>
    entry.figure === figure && entry.company === company && entry.partner === partner && entry.state === state &&
    entry.currency === currency && (!nature || entry.nature === nature)).map((entry) => parseDecimal(entry.amount));
  const expectAmount = (amounts, value, what) => (value === null ? assert.equal(amounts.length, 0, what)
    : same(sum(amounts), value, what));
  for (const account of expected.accounts) {
    const amounts = amountsOf(account.figure, account.company, account.partner, account.state, account.currency);
    assert.equal(compareDecimal(sum(account.groups.map((group) => parseDecimal(group.amount))), sum(amounts)), 0,
      'account groups equal the figure');
  }

  for (const pair of expected.pairs) {
    const bought = ['BOUGHT', pair.buyer, pair.seller, pair.state, pair.currency];
    const sold = ['SOLD', pair.seller, pair.buyer, pair.state, pair.currency];
    expectAmount(amountsOf(...bought, 'GOODS_SERVICES'), pair.bought, 'pair bought');
    expectAmount(amountsOf(...sold, 'GOODS_SERVICES'), pair.sold, 'pair sold');
    expectAmount(amountsOf(...bought, 'NOT_KNOWN'), pair.notKnownBought, 'pair bought, nature not known');
    expectAmount(amountsOf(...sold, 'NOT_KNOWN'), pair.notKnownSold, 'pair sold, nature not known');
    expectAmount(amountsOf('PAID', pair.buyer, pair.seller, pair.state, pair.currency), pair.paid, 'pair paid');
    if (pair.difference !== null) same(subtractDecimal(parseDecimal(pair.bought), parseDecimal(pair.sold)), pair.difference, 'pair difference');
  }

  // A pair has a row when it holds goods and services, migration entries or amounts of no known nature.
  const compared = new Set(expected.figures.filter((figure) => ['BOUGHT', 'SOLD'].includes(figure.figure) && figure.partner &&
    ['GOODS_SERVICES', 'MIGRATION', 'NOT_KNOWN'].includes(figure.nature)).map((figure) => {
    const [seller, buyer] = figure.figure === 'BOUGHT' ? [figure.partner, figure.company] : [figure.company, figure.partner];
    return [seller, buyer, figure.currency, figure.state].join('|');
  }));
  assert.deepEqual(expected.pairs.map((pair) => [pair.seller, pair.buyer, pair.currency, pair.state].join('|')).sort(),
    [...compared].sort(), 'pair rows');

  for (const link of expected.links) {
    const total = (figure, keys) => sum(keys.map((key) => signed(figure, items.get(key))));
    same(subtractDecimal(total('BOUGHT', link.buyer), total('SOLD', link.seller)), link.difference, 'link difference');
  }
  const labelled = [...expected.links.flatMap((link) => [...link.buyer, ...link.seller]),
    ...expected.unlinked.SEVERAL, ...expected.unlinked.NONE, ...expected.unlinked.MIGRATION];
  const migrated = expected.figures.filter((figure) => figure.nature === 'MIGRATION').flatMap((figure) => figure.rows);
  assert.deepEqual([...expected.unlinked.MIGRATION].sort(), [...migrated].sort(), 'no migration entry is matched');
  compareRecognition(input, expected);
  compareCalculation(input, expected);
  const paired = expected.figures.filter((figure) => ['BOUGHT', 'SOLD'].includes(figure.figure) && figure.partner)
    .flatMap((figure) => figure.rows);
  assert.deepEqual([...labelled].sort(), [...paired].sort(), 'every line of a pair has exactly one match label');
}

// Figures, accounts, pairs, exclusions and the points about lines, pairs and accounts, as the code works them out.
function compareCalculation(input, expected) {
  const actual = shaped(calculate(input));
  const sorted = (rows) => rows.map((row) => JSON.stringify(row, Object.keys(row).sort())).sort();
  assert.deepEqual(sorted(actual.figures), sorted(expected.figures.map((row) => ({ ...row, rows: [...row.rows].sort() }))),
    'calculated figures');
  for (const account of expected.accounts) {
    const head = [account.figure, account.company, account.partner, account.state, account.currency].join('|');
    assert.deepEqual(sorted(actual.accounts.get(head) ?? []), sorted(account.groups), `calculated accounts ${head}`);
  }
  assert.deepEqual(sorted(actual.excluded), sorted(expected.excluded), 'calculated exclusions');
  assert.deepEqual(sorted(actual.pairs), sorted(expected.pairs), 'calculated pairs');
  const linked = (links) => links.map((link) => JSON.stringify([[...link.buyer].sort(), [...link.seller].sort(), link.rule, link.difference])).sort();
  assert.deepEqual(linked(actual.links), linked(expected.links), 'calculated links');
  for (const [label, rows] of Object.entries(expected.unlinked)) {
    assert.deepEqual(actual.unlinked[label], [...rows].sort(), `calculated ${label}`);
  }
  // Partner points are compared with the recognition.
  const codes = new Set(['OWN_PARTNER', 'TEXT_SAYS', 'NO_ORDER_LARGE_ROUND', 'CHAIN_WITHOUT_ORDER', 'BOOKED_NOT_PURCHASE',
    'NATURE_NOT_KNOWN', 'MIGRATION_ENTRY', 'ACCOUNT_NOT_CONFIRMED', 'BOOKS_DIFFER', 'DIFFERENT_MONTHS', 'DIFFERENT_NATURES']);
  assert.deepEqual(actual.points.sort(),
    expected.points.filter((point) => codes.has(point.code)).map((point) => `${point.code} ${point.key}`).sort(),
    'calculated points');
}

// Who is a group company, and the points about partners, as the code works them out.
function compareRecognition(input, expected) {
  const { partners, points } = recognise(input);
  const sorted = (rows) => rows.map((row) => JSON.stringify(row)).sort();
  assert.deepEqual(sorted(partners), sorted(expected.partners), 'partners');
  const codes = new Set(['NOT_CONFIRMED', 'TRADING_PARTNER_ONLY', 'MISSED_BY_CLASS', 'TRADING_PARTNER_CONFLICT',
    'FLAG_NOT_SET', 'UNKNOWN_FLAG_VALUE', 'UNKNOWN_IC_NUMBER', 'UNKNOWN_FINANCE_COMPANY']);
  assert.deepEqual(points.map((point) => `${point.code} ${point.side}/${point.number}`).sort(),
    expected.points.filter((point) => codes.has(point.code)).map((point) => `${point.code} ${point.key}`).sort(),
    'partner points');
}
