import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { calculateReceivedDocument, calculateReceivedEvent } from '../srv/measures/received.ts';

const folder = new URL('../parity/received/', import.meta.url);
const inputs = JSON.parse(readFileSync(new URL('input/events.json', folder), 'utf8'));
const expected = JSON.parse(readFileSync(new URL('expected.json', folder), 'utf8'));
const currency_decimals = { EUR: 2, JPY: 0, KWD: 3 };
const calculate = (event) => {
  const { id, ...input } = event;
  return { id, ...calculateReceivedEvent({ ...input, currency_decimals }) };
};

test('Received equals reference golden event values and currencies', () => {
  assert.deepEqual(inputs.map(calculate), expected);
});

test('document rounding precedes conversion and indirect rates include both non-unit factors', () => {
  const rounded = inputs.find(({ id }) => id === 'round-before-convert');
  const indirect = inputs.find(({ id }) => id === 'indirect-nonunit-factors-credit');
  assert.deepEqual(calculate(rounded), expected.find(({ id }) => id === rounded.id));
  assert.equal(calculate(rounded).amount_local, '202'); // Without early rounding this is 201.
  assert.deepEqual(calculate(indirect), expected.find(({ id }) => id === indirect.id));
  assert.equal(calculate(indirect).amount_local, '-450.00'); // (3000 × 3) / (2 × 10), then H subtracts.
});

test('half-up happens per event and respects zero- and three-decimal currencies', () => {
  assert.equal(calculateReceivedEvent({ quantity: '1', net_price: '1.005', price_unit: '1',
    currency_document: 'EUR', currency_local: 'EUR', currency_decimals, shkzg: 'S' }).amount_document, '1.01');
  assert.equal(calculateReceivedEvent({ quantity: '1', net_price: '1.5', price_unit: '1',
    currency_document: 'JPY', currency_local: 'JPY', currency_decimals, shkzg: 'S' }).amount_document, '2');
  assert.equal(calculateReceivedEvent({ quantity: '1', net_price: '10.0005', price_unit: '1',
    currency_document: 'KWD', currency_local: 'KWD', currency_decimals, shkzg: 'S' }).amount_document, '10.001');
});

test('invalid or missing valuation inputs refuse, including a foreign currency without a rate', () => {
  const base = { quantity: '1', net_price: '2', price_unit: '1', currency_document: 'EUR',
    currency_local: 'EUR', currency_decimals, shkzg: 'S' };
  for (const patch of [{ quantity: '' }, { price_unit: '0' }, { price_unit: '-1' },
    { net_price: '-1' }, { shkzg: '?' }, { currency_document: 'JPY', currency_local: 'EUR' },
    { currency_document: 'JPY', currency_local: 'EUR', exchange_rate: '0', from_factor: '1', to_factor: '1' }]) {
    assert.throws(() => calculateReceivedEvent({ ...base, ...patch }), /Received input rejected/);
  }
});

test('zero BPMNG stays zero even when unrelated fallback amounts or quantities exist', () => {
  const event = { ...inputs[3], wrbtr: '999', dmbtr: '888', menge: '50' };
  const result = calculate({ ...event, currency_decimals });
  assert.equal(result.amount_document, '0');
  assert.equal(result.amount_local, '0');
  const roundedAwayCredit = calculate(inputs.find(({ id }) => id === 'credit-rounds-to-zero'));
  assert.equal(roundedAwayCredit.amount_document, '0');
  assert.equal(roundedAwayCredit.amount_local, '0');
});

test('calculateReceivedDocument is the event document leg: same rounding, null currency, validated inputs', () => {
  const input = { quantity: '1', net_price: '1.005', price_unit: '1', currency_document: 'EUR', currency_decimals, shkzg: 'S' };
  // The one rounding rule, not a second copy: the document leg equals the event's.
  assert.equal(calculateReceivedDocument(input), '1.01');
  assert.equal(calculateReceivedDocument(input), calculateReceivedEvent({ ...input, currency_local: 'EUR' }).amount_document);
  assert.equal(calculateReceivedDocument({ ...input, shkzg: 'H' }), '-1.01');
  // No PO currency: no amount can be rounded, and nothing is guessed from the company currency.
  assert.equal(calculateReceivedDocument({ ...input, currency_document: null, currency_decimals: {} }), null);
  // BPMNG, NETPR, PEINH and SHKZG are validated even when there is no currency.
  for (const patch of [{ quantity: '' }, { net_price: '' }, { net_price: '1,5' }, { price_unit: '0' }, { price_unit: '-1' }, { shkzg: '?' }]) {
    assert.throws(() => calculateReceivedDocument({ ...input, ...patch }), /Received input rejected/);
    assert.throws(() => calculateReceivedDocument({ ...input, currency_document: null, currency_decimals: {}, ...patch }), /Received input rejected/);
  }
});

test('regression: reference valuation differs from old raw WRBTR history amount', () => {
  const event = inputs[0];
  const result = calculate({ ...event, currency_decimals });
  // The previous raw-history calculation would report WRBTR=0 for this non-valuated receipt.
  assert.equal(result.amount_document, '3000');
  assert.notEqual(result.amount_document, '0');
});
