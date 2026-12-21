import assert from 'node:assert/strict';
import test from 'node:test';
import {
  compareDecimalText, compareInteger, compareIsoDate, compareText,
  parseSortValue, serverOrderBy, sortRows, sortValue,
} from '../app/dashboard/custom-sort.js';

test('exact signed decimal compare uses BigInt and ignores scale', () => {
  assert.equal(compareDecimalText('100', '20.00'), 1);
  assert.equal(compareDecimalText('20.00', '20'), 0);
  assert.equal(compareDecimalText('-0.10', '-0.1'), 0);
  assert.equal(compareDecimalText('-2', '-10'), 1);
  assert.equal(compareDecimalText('-9007199254740993.125', '9007199254740993.126'), -1);
  assert.equal(compareDecimalText('9007199254740993.126', '9007199254740993.125'), 1);
  assert.equal(compareDecimalText('123456789012345678901234567890.000001', '123456789012345678901234567890.000000'), 1);
  assert.equal(compareDecimalText('0.000000000000000000000001', '0'), 1);
  assert.equal(compareDecimalText('-0.00', '0'), 0);
});

test('integer compare stays exact past JavaScript number precision', () => {
  assert.equal(compareInteger('9007199254740993', '9007199254740992'), 1);
  assert.equal(compareInteger(10, '2'), 1);
  assert.equal(compareInteger('-5', '-4'), -1);
  assert.equal(compareInteger('0003', 3), 0);
});

test('text compare is numeric-aware and ISO dates compare chronologically', () => {
  assert.equal(compareText('A2', 'A10'), -1);
  assert.equal(compareText('S001', 'S002'), -1);
  assert.equal(compareIsoDate('2026-01-31', '2026-02-01'), -1);
  assert.equal(compareIsoDate('2026-02-01T10:00:00.000Z', '2026-02-01T09:00:00.000Z'), 1);
  assert.equal(compareIsoDate('2026-02-01', '2026-02-01'), 0);
});

test('sortRows defaults to highest amount first and lowest after direction switch', () => {
  const rows = [
    { id: 'a', total: '9.99' },
    { id: 'b', total: '100' },
    { id: 'c', total: '-5.50' },
    { id: 'd', total: '20.000001' },
  ];
  assert.deepEqual(
    sortRows(rows, { field: 'total', direction: 'desc' }, { total: 'amount' }).map((row) => row.id),
    ['b', 'd', 'a', 'c'],
  );
  assert.deepEqual(
    sortRows(rows, { field: 'total', direction: 'asc' }, { total: 'amount' }).map((row) => row.id),
    ['c', 'a', 'd', 'b'],
  );
});

test('sortRows is stable and keeps nulls and blanks last in both directions', () => {
  const rows = [
    { id: 'one', value: '1' },
    { id: 'null', value: null },
    { id: 'blank', value: '   ' },
    { id: 'three', value: '3' },
    { id: 'undefined', value: undefined },
    { id: 'two', value: '2' },
  ];
  assert.deepEqual(
    sortRows(rows, { field: 'value', direction: 'desc' }, { value: 'amount' }).map((row) => row.id),
    ['three', 'two', 'one', 'null', 'blank', 'undefined'],
  );
  assert.deepEqual(
    sortRows(rows, { field: 'value', direction: 'asc' }, { value: 'amount' }).map((row) => row.id),
    ['one', 'two', 'three', 'null', 'blank', 'undefined'],
  );
  const tied = [
    { id: 'first', group: 'A', count: 2 },
    { id: 'second', group: 'B', count: 2 },
    { id: 'third', group: 'A', count: 1 },
  ];
  assert.deepEqual(
    sortRows(tied, { field: 'count', direction: 'desc' }, { count: 'numeric' }, [
      { field: 'group', direction: 'asc' },
      { field: 'id', direction: 'asc' },
    ]).map((row) => row.id),
    ['first', 'second', 'third'],
  );
});

test('sortRows handles nullable numeric and date fields with nulls last', () => {
  const rows = [
    { id: 'missing', median_days: null },
    { id: 'old', median_days: '12.5', updated: '2026-01-01' },
    { id: 'new', median_days: '-1.0', updated: '2026-03-01' },
  ];
  assert.deepEqual(
    sortRows(rows, { field: 'median_days', direction: 'desc' }, { median_days: 'amount' }).map((row) => row.id),
    ['old', 'new', 'missing'],
  );
  assert.deepEqual(
    sortRows(rows, { field: 'median_days', direction: 'asc' }, { median_days: 'amount' }).map((row) => row.id),
    ['new', 'old', 'missing'],
  );
  assert.deepEqual(
    sortRows(rows, { field: 'updated', direction: 'desc' }, { updated: 'date' }).map((row) => row.id),
    ['new', 'old', 'missing'],
  );
});

test('sort option values round-trip through an allow-list and fall back safely', () => {
  const options = [
    { field: 'total', direction: 'desc', label: 'Amount: highest first' },
    { field: 'company_code', direction: 'asc', label: 'Company: A–Z' },
  ];
  assert.equal(sortValue('total', 'desc'), 'total:desc');
  assert.deepEqual(parseSortValue('company_code:asc', options, options[0]), { field: 'company_code', direction: 'asc' });
  assert.deepEqual(parseSortValue('not_allowed:desc', options, options[0]), { field: 'total', direction: 'desc' });
  assert.deepEqual(parseSortValue('', [], { field: 'x', direction: 'desc' }), { field: 'x', direction: 'desc' });
});

test('serverOrderBy writes an allow-listed clause with unique ascending tie-breaks', () => {
  const allowed = ['still_to_pay', 'company_code', 'currency'];
  assert.equal(serverOrderBy({ field: 'still_to_pay', direction: 'desc' }, allowed, ['company_code', 'currency']),
    'still_to_pay desc,company_code,currency');
  assert.equal(serverOrderBy({ field: 'currency', direction: 'asc' }, allowed, ['company_code', 'currency']),
    'currency,company_code');
  assert.equal(serverOrderBy({ field: 'not_allowed', direction: 'desc' }, allowed, ['company_code']), '');
  assert.equal(serverOrderBy({ field: 'company_code', direction: 'desc' }, allowed, ['company_code']),
    'company_code desc');
});
