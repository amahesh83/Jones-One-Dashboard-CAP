import assert from 'node:assert/strict';
import test from 'node:test';
import { normalizeSort, sortRecords } from '../app/dashboard/sort-utils.js';

const ids = (rows) => rows.map((row) => row.id);

test('integer counts compare exactly as BigInt and blank, null or unknown values stay last', () => {
  const rows = [
    { id: 'huge-a', count: '9007199254740993' },
    { id: 'huge-b', count: '9007199254740992' },
    { id: 'ten', count: 10 },
    { id: 'null', count: null },
    { id: 'blank', count: '' },
    { id: 'fraction', count: '12.5' },
    { id: 'four', count: '4' },
    { id: 'four-tie', count: 4 },
  ];
  const types = { count: 'integer' };
  assert.deepEqual(
    ids(sortRecords(rows, { field: 'count', direction: 'desc' }, types)),
    ['huge-a', 'huge-b', 'ten', 'four', 'four-tie', 'null', 'blank', 'fraction'],
  );
  assert.deepEqual(
    ids(sortRecords(rows, { field: 'count', direction: 'asc' }, types)),
    ['four', 'four-tie', 'ten', 'huge-b', 'huge-a', 'null', 'blank', 'fraction'],
  );
  assert.deepEqual(ids(rows), ['huge-a', 'huge-b', 'ten', 'null', 'blank', 'fraction', 'four', 'four-tie']);
});

test('signed decimal amounts compare exactly across negative values and differing scales', () => {
  const rows = [
    { id: 'neg-big', amount: '-100.5000' },
    { id: 'neg-small', amount: '-24.7500' },
    { id: 'positive', amount: '80.000000' },
    { id: 'zero-neg', amount: '-0.00' },
    { id: 'zero', amount: '0' },
    { id: 'tiny', amount: '0.1000000000000000000001' },
    { id: 'tenth', amount: '0.1' },
    { id: 'scale-a', amount: '1.10' },
    { id: 'scale-b', amount: '1.1' },
    { id: 'large-high', amount: '123456789012345678901234567890.00000000000000000002' },
    { id: 'large-low', amount: '123456789012345678901234567890.00000000000000000001' },
    { id: 'null', amount: null },
    { id: 'blank', amount: '   ' },
    { id: 'scientific', amount: '1e3' },
  ];
  const types = { amount: 'decimal' };
  assert.deepEqual(
    ids(sortRecords(rows, { field: 'amount', direction: 'desc' }, types)),
    [
      'large-high', 'large-low', 'positive', 'scale-a', 'scale-b', 'tiny', 'tenth',
      'zero-neg', 'zero', 'neg-small', 'neg-big', 'null', 'blank', 'scientific',
    ],
  );
  assert.deepEqual(
    ids(sortRecords(rows, { field: 'amount', direction: 'asc' }, types)),
    [
      'neg-big', 'neg-small', 'zero-neg', 'zero', 'tenth', 'tiny', 'scale-a', 'scale-b',
      'positive', 'large-low', 'large-high', 'null', 'blank', 'scientific',
    ],
  );
});

test('text compares case-insensitively with numeric-aware order and keeps ties stable', () => {
  const rows = [
    { id: 'v10', code: 'V10' },
    { id: 'v2-lower', code: 'v2' },
    { id: 'v2-upper', code: 'V2' },
    { id: 'alpha', code: 'alpha' },
    { id: 'beta', code: 'BETA' },
    { id: 'blank', code: '   ' },
    { id: 'null', code: null },
  ];
  const types = { code: 'text' };
  assert.deepEqual(
    ids(sortRecords(rows, { field: 'code', direction: 'asc' }, types)),
    ['alpha', 'beta', 'v2-lower', 'v2-upper', 'v10', 'blank', 'null'],
  );
  assert.deepEqual(
    ids(sortRecords(rows, { field: 'code', direction: 'desc' }, types)),
    ['v10', 'v2-lower', 'v2-upper', 'beta', 'alpha', 'blank', 'null'],
  );
});

test('ISO date strings compare chronologically with invalid dates last in both directions', () => {
  const rows = [
    { id: 'late', date: '2025-01-31T10:00:00Z' },
    { id: 'early', date: '2025-01-31' },
    { id: 'newer', date: '2025-02-01' },
    { id: 'invalid', date: '31/01/2025' },
    { id: 'blank', date: '' },
    { id: 'null', date: null },
  ];
  const types = { date: 'date' };
  assert.deepEqual(
    ids(sortRecords(rows, { field: 'date', direction: 'asc' }, types)),
    ['early', 'late', 'newer', 'invalid', 'blank', 'null'],
  );
  assert.deepEqual(
    ids(sortRecords(rows, { field: 'date', direction: 'desc' }, types)),
    ['newer', 'late', 'early', 'invalid', 'blank', 'null'],
  );
});

test('stable tie breakers run ascending and unknown values in a tie breaker also stay last', () => {
  const rows = [
    { id: 'b2', amount: '5', vendor_code: 'V2' },
    { id: 'b1', amount: '5', vendor_code: 'V1' },
    { id: 'bnull', amount: '5', vendor_code: null },
    { id: 'a', amount: '10', vendor_code: 'V9' },
  ];
  const types = { amount: 'decimal', vendor_code: 'text' };
  assert.deepEqual(
    ids(sortRecords(rows, { field: 'amount', direction: 'desc' }, types, ['vendor_code'])),
    ['a', 'b1', 'b2', 'bnull'],
  );
  assert.deepEqual(
    ids(sortRecords(rows, { field: 'amount', direction: 'asc' }, types, [{ field: 'vendor_code', direction: 'asc' }])),
    ['b1', 'b2', 'bnull', 'a'],
  );
  assert.deepEqual(
    ids(sortRecords(rows, { field: 'amount', direction: 'asc' }, types)),
    ['b2', 'b1', 'bnull', 'a'],
  );
});

test('unknown primary field returns a new array in the original order and input is not mutated', () => {
  const rows = [{ id: 'one' }, { id: 'two' }];
  const result = sortRecords(rows, { field: 'missing', direction: 'desc' }, { other: 'text' });
  assert.notEqual(result, rows);
  assert.deepEqual(result, rows);
  assert.deepEqual(sortRecords(null, { field: 'x', direction: 'asc' }, { x: 'text' }), []);
  assert.equal(normalizeSort('vendor_code').direction, 'asc');
  assert.deepEqual(normalizeSort({ field: 'amount', direction: 'sideways' }), { field: 'amount', direction: 'asc' });
});
