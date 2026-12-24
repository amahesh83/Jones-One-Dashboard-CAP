// AUD-66: on Home the companies that have figures are listed first.
import assert from 'node:assert/strict';
import test from 'node:test';
import { buildCompanyRows } from '../app/dashboard/home-company-first.js';

const summary = (codes) => ({
  loading: false,
  error: null,
  data: {
    readiness: 'ready', version: 1, covered_from: '2026-01-01', covered_to: '2026-03-31', not_published: [],
    totals: codes.map((company_code) => ({ company_code, basis: 'LOCAL', currency: 'EUR', origin: 'PO', total: '1.00', lines: 1 })),
  },
});
const companies = ['S001', 'S002', 'S003', 'S004'].map((code) => ({ code, name: `Synthetic ${code}`, currency: 'EUR' }));
const order = (states) => buildCompanyRows({ companies, states, view: { companies: 'all' } }).map((row) => row.code);

test('companies with figures come first, each group keeping its order', () => {
  const states = { invoiced: summary(['S002', 'S004']), paid: summary([]), committed: summary([]), open: summary([]) };
  assert.deepEqual(order(states), ['S002', 'S004', 'S001', 'S003']);
});

test('the order stays while a figure is still being read', () => {
  const states = { invoiced: summary(['S002']), paid: { loading: true }, committed: summary([]), open: summary([]) };
  assert.deepEqual(order(states), ['S001', 'S002', 'S003', 'S004']);
});
