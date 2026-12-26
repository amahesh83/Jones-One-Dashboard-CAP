// The EUR line detail contract (docs/measures/group-currency.md): original amount, rate, valid-from date, EUR amount.
// All values are made up. No conversion or addition is done here.
import assert from 'node:assert/strict';
import test from 'node:test';
import { eurLineDetail } from '../app/dashboard/eur-line-detail.js';

test('a converted line names its EUR amount, original amount and the rate really used', () => {
  const detail = eurLineDetail({
    company_code: 'S001', document_key: 'SYN-1', line_key: '00010', eur_status: 'converted',
    amount_eur: '1234.50', original_amount: '9200.00', original_currency: 'DKK',
    rate_type: 'EURX', rate_type_used: 'M', rate_direction: 'opposite', rate: '0.13420',
    rate_valid_from: '2025-02-01', eur_date: '2025-02-02', eur_date_source: 'translation',
    rate_factor_from: '100', rate_factor_to: '1',
  });
  assert.deepEqual(detail, {
    state: 'ready', amount: '1234.50', detail: null,
    originalAmount: '9200.00', originalCurrency: 'DKK',
    rateType: 'EURX, taken from M, rate from EUR to DKK',
    rate: '0.13420, factors 100 to 1',
    rateValidFrom: '2025-02-01', rateDate: '2025-02-02', rateDateSourcePosting: false,
  });
});

test('a missing rate has no EUR amount, never zero or one, and keeps the original amount', () => {
  const detail = eurLineDetail({
    eur_status: 'missing_rate', amount_eur: null, original_amount: '900.00', original_currency: 'NOK',
    rate_type: 'EURX', rate_type_used: null, rate: null, rate_valid_from: null, eur_date: '2025-03-01',
  });
  assert.equal(detail.state, 'no-rate');
  assert.equal(detail.amount, null);
  assert.equal(detail.rateType, '—');
  assert.equal(detail.rate, '—');
  assert.equal(detail.rateValidFrom, null);
  assert.equal(detail.originalAmount, '900.00');
  assert.equal(detail.originalCurrency, 'NOK');
  // An amount the server did not send is not turned into a zero.
  assert.equal(eurLineDetail({ eur_status: 'converted', amount_eur: null, original_currency: 'NOK' }).state, 'no-rate');
  assert.equal(eurLineDetail({ eur_status: 'converted', amount_eur: '', original_currency: 'NOK' }).amount, null);
});

test('a zero line that needs no rate and an amount already in EUR use no rate and show no factors', () => {
  const zero = eurLineDetail({
    eur_status: 'no_rate_needed', amount_eur: '0.000000', original_amount: '0.00', original_currency: 'NOK',
    rate_type: 'EURX', rate: null, rate_valid_from: null, eur_date: '2025-02-01',
  });
  assert.equal(zero.state, 'ready');
  assert.equal(zero.amount, '0.000000');
  assert.equal(zero.detail, 'No rate needed');
  assert.equal(zero.rateType, 'No rate needed');
  assert.equal(zero.rate, '—');
  assert.equal(zero.rateValidFrom, null);

  const eur = eurLineDetail({
    eur_status: 'converted', amount_eur: '12.00', original_amount: '12.00', original_currency: 'EUR',
    rate_type: 'EURX', rate: '1', rate_valid_from: '2025-01-01', eur_date: '2025-01-05', eur_date_source: 'posting',
  });
  assert.equal(eur.rateType, 'already EUR');
  assert.equal(eur.rate, '—');
  assert.equal(eur.rateValidFrom, null);
  assert.equal(eur.rateDateSourcePosting, true);
});

test('a server row outside the known states is not invented and invalid input returns null', () => {
  const unknown = eurLineDetail({
    eur_status: 'something_new', amount_eur: '12.00', original_amount: '12.00', original_currency: 'DKK',
    rate_type: 'EURX', rate_type_used: 'EURX', rate: '0.1', rate_valid_from: '2025-01-01',
  });
  assert.equal(unknown.state, 'ready');
  assert.equal(unknown.amount, '12.00');
  assert.equal(unknown.rateType, 'EURX');
  assert.equal(eurLineDetail(null), null);
  assert.equal(eurLineDetail('not a row'), null);
});
