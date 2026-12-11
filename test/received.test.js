import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { calculateReceivedEvent } from '../srv/measures/received.ts';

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
  assert.equal(result.amount_document, '0.00');
  assert.equal(result.amount_local, '0.00');
});

test('regression: reference valuation differs from old raw WRBTR history amount', () => {
  const event = inputs[0];
  const result = calculate({ ...event, currency_decimals });
  // The previous raw-history calculation would report WRBTR=0 for this non-valuated receipt.
  assert.equal(result.amount_document, '3000');
  assert.notEqual(result.amount_document, '0');
});
