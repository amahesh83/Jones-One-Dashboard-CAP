import test from 'node:test';
import assert from 'node:assert/strict';
import { orderSupplierGroups } from '../app/dashboard/pages/invoiced/group-order.js';

const group = (company_code, basis, currency, invoiced) => ({ company_code, basis, currency, invoiced });

test('company currency comes first, then each currency\'s largest, without comparing currencies', () => {
  const ordered = orderSupplierGroups([
    group('A', 'DOCUMENT', 'USD', '900.00'),
    group('B', 'LOCAL', 'JPY', '5'),
    group('C', 'LOCAL', 'JPY', '70000'),
    group('D', 'LOCAL', 'EUR', '2.50'),
    group('E', 'LOCAL', 'EUR', '10.5'),
    group('F', 'LOCAL', 'EUR', '-99.00'),
  ]);
  assert.deepEqual(ordered.map((row) => row.company_code), ['E', 'C', 'D', 'B', 'F', 'A']);
});
