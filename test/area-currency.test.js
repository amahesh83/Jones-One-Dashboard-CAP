import assert from 'node:assert/strict';
import { test } from 'node:test';
import { companyCurrency, newestYearFirst, openingCurrency, scopeCurrency } from '../app/dashboard/area-currency.js';

const companies = [{ code: 'S002', currency: 'JPY' }, { code: 'S001', currency: 'eur' }, { code: 'S000', currency: null }];

test('AUD-48: a chart opens on the own currency of the first chosen company that has one', () => {
  assert.equal(scopeCurrency(companies, 'all'), 'EUR');
  assert.equal(scopeCurrency(companies, 'S000,S002'), 'JPY');
  assert.equal(scopeCurrency(null, 'all'), '');
  assert.equal(companyCurrency(companies, 'S002'), 'JPY');
  assert.equal(openingCurrency(['AED', 'BHD', 'EUR'], 'EUR'), 'EUR');
  assert.equal(openingCurrency(['AED', 'BHD'], 'EUR'), 'AED');
  assert.equal(openingCurrency([], ''), '');
});

test('AUD-48: the newest year comes first and the order inside a year is kept', () => {
  const rows = [['2025', 'a'], ['2026', 'b'], ['2026', 'c'], ['2024', 'd']].map(([fiscal_year, id]) => ({ fiscal_year, id }));
  assert.deepEqual(newestYearFirst(rows).map((row) => row.id), ['b', 'c', 'a', 'd']);
});
