// The thresholds of a pair's outcome (docs/measures/intercompany.md, "Pair"), one case on each side of each. All
// values are made up.
import assert from 'node:assert/strict';
import test from 'node:test';
import { pairsOf } from '../srv/measures/intercompany-pairs.ts';

const loaded = new Map(['BB01', 'SS01'].map((company) => [company, { has_postings: true }]));
const line = (figure, amount, nature) => ({
  figure, currency: 'EUR', state: 'CONFIRMED', nature, amount,
  company: figure === 'SOLD' ? 'SS01' : 'BB01', partner_company: figure === 'SOLD' ? 'BB01' : 'SS01',
});
const bought = (amount, nature = 'GOODS_SERVICES') => line('BOUGHT', amount, nature);
const sold = (amount, nature = 'GOODS_SERVICES') => line('SOLD', amount, nature);
const outcome = (lines, companies = loaded) => {
  const [pair] = pairsOf(lines, companies);
  return pair.reason || pair.result;
};

test('small is below 1,000 on both sides, the not known amounts counted with the goods', () => {
  assert.equal(outcome([bought('999.99'), sold('1.00')]), 'SMALL');
  assert.notEqual(outcome([bought('1000.00'), sold('1.00')]), 'SMALL');
  assert.notEqual(outcome([bought('1.00'), sold('1000.00')]), 'SMALL');
  assert.notEqual(outcome([bought('600.00'), bought('400.00', 'NOT_KNOWN'), sold('1.00')]), 'SMALL');
  assert.equal(outcome([bought('600.00'), bought('399.99', 'NOT_KNOWN'), sold('1.00')]), 'SMALL');
  assert.equal(outcome([bought('-999.99'), sold('-999.99')]), 'SMALL', 'sizes without sign');
});

test('small comes before not settled', () => {
  assert.equal(outcome([bought('500.00', 'NOT_KNOWN'), sold('1.00')]), 'SMALL');
});

test('a difference of up to 100, or up to 0.1% of the larger side, agrees', () => {
  assert.equal(outcome([bought('5000.00'), sold('5100.00')]), 'AGREES');
  assert.equal(outcome([bought('5000.00'), sold('5100.01')]), 'DIFFERS');
  assert.equal(outcome([bought('1000000.00'), sold('999000.00')]), 'AGREES');
  assert.equal(outcome([bought('1000000.00'), sold('998999.99')]), 'DIFFERS');
  // 0.1% is measured on the larger side: here 1,001 of 1,001,000, whichever side holds it.
  assert.equal(outcome([bought('999999.00'), sold('1001000.00')]), 'AGREES');
  assert.equal(outcome([bought('1001000.00'), sold('999999.00')]), 'AGREES');
});

test('not known amounts of both sides, without their sign, stop a comparison when they pass the tolerance', () => {
  const both = [bought('5000.00'), sold('5000.00')];
  assert.equal(outcome([...both, bought('100.00', 'NOT_KNOWN')]), 'AGREES');
  assert.equal(outcome([...both, bought('100.01', 'NOT_KNOWN')]), 'NOT_SETTLED');
  assert.equal(outcome([...both, sold('100.01', 'NOT_KNOWN')]), 'NOT_SETTLED', 'the seller alone');
  assert.equal(outcome([...both, bought('60.00', 'NOT_KNOWN'), sold('-60.00', 'NOT_KNOWN')]), 'NOT_SETTLED', 'they do not cancel');
});

test('one side only, a company not loaded, and only migration entries', () => {
  assert.equal(outcome([bought('5000.00')]), 'BUYER_ONLY');
  assert.equal(outcome([sold('5000.00')]), 'SELLER_ONLY');
  assert.equal(outcome([sold('5000.00')], new Map([['SS01', { has_postings: true }], ['BB01', { has_postings: false }]])), 'NOT_LOADED');
  assert.equal(outcome([bought('5000.00')], new Map([['BB01', { has_postings: true }]])), 'NOT_LOADED');
  assert.equal(outcome([bought('5000.00', 'MIGRATION'), sold('5000.00')]), 'MIGRATION_ONLY');
  assert.equal(outcome([bought('5000.00', 'MIGRATION'), bought('5000.00'), sold('5000.00')]), 'AGREES');
});
