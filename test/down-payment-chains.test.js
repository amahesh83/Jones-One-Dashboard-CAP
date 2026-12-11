import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { calculateDownPaymentChains, DPC_CARD_TEXT } from '../srv/measures/downPaymentChains.ts';
import { parseCsv } from '../srv/measures/csv.ts';
import { addDecimal, parseDecimal, toFixedDecimal } from '../srv/measures/decimal.ts';

function csv(name) {
  const [header, ...rows] = parseCsv(readFileSync(new URL(`../parity/down-payment-chains/input/${name}`, import.meta.url), 'utf8'));
  return rows.map((row) => Object.fromEntries(header.map((key, index) => [key, row[index]])));
}

const expected = JSON.parse(readFileSync(new URL('../parity/down-payment-chains/expected.json', import.meta.url), 'utf8'));
const actual = calculateDownPaymentChains(csv('chains.csv'), csv('documents.csv'), csv('segments.csv'), expected.windows);

test('DPC parity matches reference totals, chain rows and contributing keys exactly', () => {
  assert.deepEqual({ groups: actual.groups, chains: actual.chains }, { groups: expected.groups, chains: expected.chains });
  assert.equal(actual.skipped.some((item) => item.code === 'identity-1'), true);
  assert.deepEqual(actual.groups.map(({ basis, company, currency }) => [basis, company, currency]), [
    ['DOCUMENT', 'C1', 'EUR'], ['DOCUMENT', 'C1', 'USD'],
  ]);
});

test('Certified running total stays separate; identities, reversals and flags are explicit', () => {
  const healthy = actual.chains.find((chain) => chain.chain === '10');
  const noPo = actual.chains.find((chain) => chain.chain === '20');
  const reversal = actual.chains.find((chain) => chain.chain === '30');
  const broken = actual.chains.find((chain) => chain.chain === '40');
  assert.equal(healthy.certified_period, '100.00');
  assert.equal(healthy.certified_running_total, '125.00');
  assert.equal(healthy.awaiting_release, '0.00');
  assert.equal(healthy.released, '100.00');
  assert.equal(toFixedDecimal(addDecimal(parseDecimal(healthy.awaiting_release), parseDecimal(healthy.released)), 2), healthy.certified_period);
  assert.equal(noPo.flags.includes('no_purchase_order'), true);
  assert.equal(reversal.certified_period, '0.00');
  assert.equal(reversal.awaiting_release, '0.00');
  assert.deepEqual(reversal.flags, ['certificate debit line (a reversal); netted, never dropped']);
  assert.deepEqual(broken.flags, ['identity_break']);
  assert.equal(broken.certified_period, '0');
  assert.equal(broken.awaiting_release, '0');
  const eur = actual.groups.find((group) => group.currency === 'EUR');
  assert.equal(eur?.certified_period, '140.00');
  assert.equal(eur?.certified_running_total, '165.00');
  assert.notEqual(eur?.certified_period, eur?.certified_running_total);
});

test('owner card explanation text is copied exactly', () => {
  assert.equal(actual.card_text, expected.card_text);
  assert.equal(DPC_CARD_TEXT, expected.card_text);
});
