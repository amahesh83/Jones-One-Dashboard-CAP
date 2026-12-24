// AUD-66: the company table lists companies with figures first until the reader sorts a column.
// The rendered order on Home is checked in e2e/home-company-order.spec.js.
import assert from 'node:assert/strict';
import test from 'node:test';
import { figuresFirst, filterCompanies } from '../app/dashboard/company-first/model.js';

const row = (code, state) => ({ code, permittedName: `Synthetic ${code}`, cells: { invoiced: { state }, paid: { state: 'unpublished' } } });
const order = (rows) => figuresFirst(filterCompanies(rows, '')).map((entry) => entry.code);

test('companies with figures come first, each group keeping its name order', () => {
  assert.deepEqual(order([row('S004', 'ready'), row('S001', 'unpublished'), row('S002', 'partial'), row('S003', 'empty')]),
    ['S002', 'S004', 'S001', 'S003']);
});

test('the order stays while a figure is still being read', () => {
  assert.deepEqual(order([row('S002', 'ready'), row('S001', 'loading')]), ['S001', 'S002']);
});
