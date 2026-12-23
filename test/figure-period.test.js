// AUD-47: each amount says its own dates.
import assert from 'node:assert/strict';
import test from 'node:test';
import { companyPeriod, countPeriod, figurePeriod } from '../app/dashboard/figure-period.js';

test('published dates are written in words, by day or by month', () => {
  assert.equal(figurePeriod({ covered_from: '2025-01-02', covered_to: '2025-12-31' }), '2 Jan 2025 to 31 Dec 2025');
  assert.equal(figurePeriod({ covered_from: '2025-01', covered_to: '2026-10' }), 'Jan 2025 to Oct 2026');
  assert.equal(figurePeriod({ covered_from: '2025-03', covered_to: '2025-03' }), 'Mar 2025');
});

test('chosen dashboard dates narrow the period and never widen it', () => {
  const data = { covered_from: '2025-01-02', covered_to: '2025-12-31' };
  assert.equal(figurePeriod(data, { view: { from: '2025-03-01', to: '2025-03-31' } }), '1 Mar 2025 to 31 Mar 2025');
  assert.equal(figurePeriod(data, { view: { from: '2024-01-01', to: '2027-01-01' } }), '2 Jan 2025 to 31 Dec 2025');
  assert.equal(figurePeriod(data, { view: { from: '2026-01-01', to: '2026-02-01' } }), 'Outside the published dates');
  // Paid goes by month, so a day range counts its whole months.
  assert.equal(figurePeriod({ covered_from: '2025-01', covered_to: '2026-10' }, { view: { from: '2025-03-15', to: '2025-04-20' } }), 'Mar 2025 to Apr 2025');
});

test('no dates are claimed without them', () => {
  assert.equal(figurePeriod(null), '');
  assert.equal(figurePeriod({ covered_from: null, covered_to: null }), '');
  assert.equal(figurePeriod({ covered_from: null, covered_to: null }, { noDates: true }), 'Snapshot, no date range');
  assert.equal(countPeriod({ date_from: '2025-01-05', date_to: '2025-12-30' }), '5 Jan 2025 to 30 Dec 2025');
  assert.equal(countPeriod(undefined), '');
});

test('a company’s own dates are cut to the chosen ones, and none in them is said', () => {
  const data = {
    company_dates: [{ company_code: 'A', covered_from: '2025-01-02', covered_to: '2025-12-31' }],
    totals: [{ company_code: 'A' }],
  };
  assert.equal(companyPeriod(data, 'A'), 'Records from 2 Jan 2025 to 31 Dec 2025');
  assert.equal(companyPeriod(data, 'A', { from: '2025-03-01', to: '2025-03-31' }), 'Records from 1 Mar 2025 to 31 Mar 2025');
  // Outside the company's dates, or inside them with no amount there.
  assert.equal(companyPeriod(data, 'A', { from: '2026-01-01', to: '2026-02-01' }), 'No records in the chosen dates');
  assert.equal(companyPeriod({ ...data, totals: [] }, 'A', { from: '2025-03-01', to: '2025-03-31' }), 'No records in the chosen dates');
  assert.equal(companyPeriod({ ...data, company_dates: [{ company_code: 'A', covered_from: '2025-04', covered_to: '2025-04' }] }, 'A'), 'Records: Apr 2025');
  // A server that does not send the dates, or a company it does not list.
  assert.equal(companyPeriod({ totals: [] }, 'A'), '');
  assert.equal(companyPeriod(data, 'B'), '');
  assert.equal(companyPeriod(null, 'A'), '');
});
