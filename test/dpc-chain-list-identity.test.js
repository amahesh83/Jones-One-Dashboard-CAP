import assert from 'node:assert/strict';
import test from 'node:test';
import { IDENTITY, identityProblems } from '../app/dashboard/pages/dpc-chain-list/identity.js';

test('a chain without a purchase order is complete identity, not a missing field', () => {
  assert.deepEqual(IDENTITY, ['company_code', 'currency', 'chain_id']);
  const result = identityProblems([
    { company_code: 'C1', currency: 'EUR', chain_id: '20', purchase_order: '', flags: '["no_purchase_order"]' },
    { company_code: 'C1', currency: 'EUR', chain_id: '10', purchase_order: '8000000001', flags: '[]' },
  ]);
  assert.deepEqual(result, { missing: [], duplicates: [] });
});

test('a blank identity field or repeated chain identity is still flagged', () => {
  const result = identityProblems([
    { company_code: 'C1', currency: 'EUR', chain_id: '10', purchase_order: '' },
    { company_code: 'C1', currency: 'EUR', chain_id: '10', purchase_order: '8000000001' },
    { company_code: ' ', currency: 'EUR', chain_id: '11', purchase_order: '8000000011' },
    { company_code: 'C1', currency: 'EUR', chain_id: '', purchase_order: '8000000012' },
  ]);
  assert.deepEqual(result.missing, ['company_code', 'chain_id']);
  assert.deepEqual(result.duplicates, ['C1|EUR|10']);
});
