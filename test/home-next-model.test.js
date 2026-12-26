// What a figure on the new Home may show. All figures are made up.
import assert from 'node:assert/strict';
import test from 'node:test';
import { chosenCodes, figureView, orderCompanies, orderCompaniesEur } from '../app/dashboard/home-next/model.js';

const companies = [{ code: 'T001' }, { code: 'T002' }, { code: 'T003' }];
const row = (company_code, currency, total, basis = 'LOCAL') => ({ company_code, currency, total, basis });
const loaded = (totals, extra = {}) => ({ loading: false, error: null, data: { version: 7, totals, ...extra } });

test('only the chosen companies the user may see are counted', () => {
  assert.deepEqual(chosenCodes({ companies: 'all' }, companies), ['T001', 'T002', 'T003']);
  assert.deepEqual(chosenCodes({ companies: 'T003,T009,T001' }, companies), ['T001', 'T003']);
  assert.deepEqual(chosenCodes({ companies: '' }, companies), []);
  assert.deepEqual(chosenCodes({ companies: 'all' }, null), []);
});

test('one company shows its company currency amount, not the document currency', () => {
  const view = figureView(loaded([row('T001', 'USD', '9.00', 'DOCUMENT'), row('T001', 'DKK', '5.00')]), ['T001']);
  assert.deepEqual(view.amounts, [{ currency: 'DKK', total: '5.00' }]);
});

test('several companies are never added up here, also with one currency', () => {
  const view = figureView(loaded([row('T001', 'DKK', '5.00'), row('T002', 'DKK', '6.00')]), ['T001', 'T002']);
  assert.equal(view.kind, 'several');
  assert.equal(view.currencies, 1);
});

test('with the server sum, currencies are ordered by number of companies, never by amount', () => {
  const view = figureView(loaded(
    [row('T001', 'SEK', '900.00'), row('T002', 'DKK', '1.00'), row('T003', 'DKK', '2.00')],
    { currency_totals: [
      { basis: 'LOCAL', currency: 'SEK', total: '900.00' },
      { basis: 'LOCAL', currency: 'DKK', total: '3.00' },
      { basis: 'DOCUMENT', currency: 'USD', total: '77.00' },
    ] },
  ), ['T001', 'T002', 'T003']);
  assert.deepEqual(view.amounts, [{ currency: 'DKK', total: '3.00' }, { currency: 'SEK', total: '900.00' }]);
});

test('unknown is never zero: not published, no invoices and no amounts stay words', () => {
  const codes = ['T001', 'T002'];
  assert.equal(figureView(loaded([], { not_published: codes }), codes).kind, 'unpublished');
  assert.equal(figureView(loaded([], { not_published: codes, no_activity: codes }), codes).kind, 'no-invoices');
  assert.equal(figureView(loaded([]), codes).kind, 'no-amounts');
  const partly = figureView(loaded([row('T001', 'DKK', '5.00')], { not_published: ['T002', 'T003'] }), codes);
  assert.deepEqual([partly.reporting, partly.total, partly.missing], [1, 2, ['T002']]);
  const quiet = figureView(loaded([row('T001', 'DKK', '5.00')], { not_published: ['T002'], no_activity: ['T002'] }), codes);
  assert.deepEqual([quiet.reporting, quiet.missing], [2, []]);
});

test('each failure says what it is', () => {
  const failed = (error) => figureView({ loading: false, data: null, error }, ['T001']).kind;
  assert.equal(failed({ status: 424 }), 'unpublished');
  assert.equal(failed({ status: 424, noActivity: ['T001'] }), 'no-invoices');
  assert.equal(failed({ status: 409 }), 'stale');
  assert.equal(failed({ status: 500 }), 'error');
  assert.equal(failed({ status: 403 }), 'access-denied');
  assert.equal(failed({ status: 400, code: 'AccessDenied' }), 'access-denied');
  assert.equal(figureView({ loading: true }, ['T001']).kind, 'loading');
});

test('companies stay together by currency, and a missing amount comes after the amounts', () => {
  const cell = (total) => ({ kind: 'amounts', amounts: [{ total }] });
  const company = (code, currency, invoiced) => ({ code, currency, cells: { invoiced } });
  const rows = [
    company('T001', 'SEK', cell('900000.00')),
    company('T002', 'DKK', cell('2.00')),
    company('T003', 'DKK', { kind: 'unpublished' }),
    company('T004', 'DKK', cell('10.00')),
    company('T005', 'DKK', { kind: 'no-invoices' }),
    company('T006', 'DKK', cell('-5.00')),
  ];
  const codes = (sort) => orderCompanies(rows, sort).map((row) => row.code);
  // DKK has the most companies, so it comes first although the SEK amount is the largest number.
  assert.deepEqual(codes('invoiced'), ['T004', 'T002', 'T006', 'T005', 'T003', 'T001']);
  assert.deepEqual(codes('code'), ['T001', 'T002', 'T003', 'T004', 'T005', 'T006']);
});

test('the home company comes first in both views, then the chosen column order', () => {
  const cell = (total) => ({ kind: 'amounts', amounts: [{ total }] });
  const company = (code, currency, invoiced) => ({ code, currency, cells: { invoiced } });
  const rows = [
    company('T001', 'SEK', cell('900000.00')),
    company('T002', 'DKK', cell('2.00')),
    company('T004', 'DKK', cell('10.00')),
    company('T005', 'DKK', { kind: 'no-invoices' }),
  ];
  assert.equal(orderCompanies(rows, 'invoiced', 'T005')[0].code, 'T005');
  assert.equal(orderCompanies(rows, 'code', 'T004')[0].code, 'T004');
  // An unknown or lost home company changes nothing.
  assert.equal(orderCompanies(rows, 'invoiced', 'T999')[0].code, 'T004');
  const eurRow = (code, total, state = 'ready') => ({
    code, currency: 'DKK', cells: { invoiced: { kind: 'eur', eur: {}, cell: { state, total } } },
  });
  const eurRows = [eurRow('T001', '1.00'), eurRow('T002', '5.00', 'incomplete'), eurRow('T004', '3.00')];
  assert.equal(orderCompaniesEur(eurRows, 'invoiced', 'T002')[0].code, 'T002');
  assert.equal(orderCompaniesEur(eurRows, 'invoiced', '')[0].code, 'T004');
  assert.equal(orderCompaniesEur(eurRows, 'code', 'T004')[0].code, 'T004');
});
