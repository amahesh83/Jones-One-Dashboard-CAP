import { strict as assert } from 'node:assert';
import { addDecimal, compareDecimal, parseDecimal, subtractDecimal } from '../../srv/measures/decimal.ts';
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

  for (const figure of expected.figures) {
    const amounts = figure.figure === 'PAID' ? figure.rows.map((key) => parseDecimal(events.get(key).amount))
      : figure.rows.map((key) => signed(figure.figure, items.get(key)));
    same(sum(amounts), figure.amount, `${figure.figure} ${figure.company} ${figure.partner} ${figure.state} ${figure.currency}`);
  }

  const figureOf = (figure, company, partner, state, currency) => expected.figures.find((entry) => entry.figure === figure &&
    entry.company === company && entry.partner === partner && entry.state === state && entry.currency === currency);
  for (const account of expected.accounts) {
    const figure = figureOf(account.figure, account.company, account.partner, account.state, account.currency);
    same(sum(account.groups.map((group) => parseDecimal(group.amount))), figure.amount, 'account groups equal the figure');
  }

  for (const pair of expected.pairs) {
    assert.equal(figureOf('BOUGHT', pair.buyer, pair.seller, pair.state, pair.currency)?.amount ?? null, pair.bought);
    assert.equal(figureOf('SOLD', pair.seller, pair.buyer, pair.state, pair.currency)?.amount ?? null, pair.sold);
    assert.equal(figureOf('PAID', pair.buyer, pair.seller, pair.state, pair.currency)?.amount ?? null, pair.paid);
    if (pair.difference !== null) same(subtractDecimal(parseDecimal(pair.bought), parseDecimal(pair.sold)), pair.difference, 'pair difference');
  }

  for (const link of expected.links) {
    const total = (figure, keys) => sum(keys.map((key) => signed(figure, items.get(key))));
    same(subtractDecimal(total('BOUGHT', link.buyer), total('SOLD', link.seller)), link.difference, 'link difference');
  }
  const labelled = [...expected.links.flatMap((link) => [...link.buyer, ...link.seller]),
    ...expected.unlinked.SEVERAL, ...expected.unlinked.NONE];
  const paired = expected.figures.filter((figure) => ['BOUGHT', 'SOLD'].includes(figure.figure) && figure.partner)
    .flatMap((figure) => figure.rows);
  assert.deepEqual([...labelled].sort(), [...paired].sort(), 'every line of a pair has exactly one match label');
}
