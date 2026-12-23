// AUD-04: trend models withhold a chart when the fiscal-period page is not the whole set.
import assert from 'node:assert/strict';
import test from 'node:test';
import { fiscalCompanyComplete } from '../app/dashboard/fiscal-complete.js';
import { buildAmountTrendModel, buildCountTrendModel } from '../app/dashboard/home-company-first.js';

const row = (company_code, fiscal_period = 1) => ({
  version: 7, company_code, fiscal_year: '2026', fiscal_period,
  basis: 'LOCAL', currency: 'EUR', origin: 'PO', total: '10.00', lines: 1,
});
const rows = [row('S001'), row('S001', 2), row('S002')];
const state = (more) => ({ loading: false, error: null, data: { rows, version: 7, more } });

test('only companies ahead of the last one on a full page are complete', () => {
  assert.equal(fiscalCompanyComplete(rows, false, 'S002'), true);
  assert.equal(fiscalCompanyComplete(rows, false, 'S009'), true);
  assert.equal(fiscalCompanyComplete(rows, true, 'S001'), true);
  assert.equal(fiscalCompanyComplete(rows, true, 'S002'), false);
  assert.equal(fiscalCompanyComplete(rows, true, 'S009'), false);
});

test('a count across companies has no rows or total while more pages exist', () => {
  const model = buildCountTrendModel({ fiscalState: state(true), view: {} });
  assert.equal(model.state, 'truncated');
  assert.deepEqual(model.rows, []);
  assert.equal(model.total, null);
  assert.equal(buildCountTrendModel({ fiscalState: state(false), view: {} }).state, 'ready');
});

test('an amount trend is drawn for a complete company and withheld for any other', () => {
  const amount = (code) => buildAmountTrendModel({
    fiscalState: state(true), company: { code, currency: 'EUR' }, view: {},
  });
  assert.equal(amount('S001').state, 'ready');
  assert.equal(amount('S001').rows.length, 2);
  for (const code of ['S002', 'S009']) {
    assert.equal(amount(code).state, 'truncated');
    assert.deepEqual(amount(code).rows, []);
  }
});
