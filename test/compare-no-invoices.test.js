// AUD-18 on Compare: a company the server lists as read with no invoices is said so,
// and is not called "not published". All answers are synthetic.
import assert from 'node:assert/strict';
import test from 'node:test';
import { compareCoverageChips, coverageGapText, measureCoverage } from '../app/dashboard/compare-model.js';

const summary = (quiet) => ({
  loading: false,
  error: null,
  data: {
    version: 3, readiness: 'ready', covered_from: '2025-01-02', covered_to: '2025-12-31',
    not_published: ['S002', 'S003'], no_activity: quiet,
    totals: [{ company_code: 'S001', basis: 'LOCAL', currency: 'EUR', total: '10.00', lines: 1 }],
  },
});

test('AUD-18: listed companies are said to have no invoices, others stay not published', () => {
  const coverage = measureCoverage(summary(['S002']), ['S001', 'S002', 'S003']);
  assert.deepEqual(coverage.missing, ['S003']);
  assert.deepEqual(coverage.quiet, ['S002']);
  assert.equal(coverage.reported, 1);
  assert.equal(coverageGapText(coverage), 'Not published: S003 · No invoices in FY2025: S002');
  const { chips: [invoiced] } = compareCoverageChips({
    companies: ['S001', 'S002', 'S003'].map((code) => ({ code })), states: { invoiced: summary(['S002']) },
  });
  assert.match(invoiced.detail, /Not published: S003 · No invoices in FY2025: S002/);
});

test('AUD-18: without the server list nothing changes', () => {
  const coverage = measureCoverage(summary(undefined), ['S001', 'S002', 'S003']);
  assert.deepEqual(coverage.missing, ['S002', 'S003']);
  assert.equal(coverageGapText(coverage), 'Not published: S002, S003');
});

test('AUD-18: a refusal that names every chosen company is no invoices, not unpublished', () => {
  const refused = { loading: false, data: null, error: { status: 424, noActivity: ['S002'] } };
  const coverage = measureCoverage(refused, ['S002']);
  assert.equal(coverage.status, 'empty');
  assert.equal(coverage.label, 'No invoices in the published data');
  assert.deepEqual(coverage.missing, []);
  assert.equal(measureCoverage(refused, ['S002', 'S003']).status, 'unpublished');
});
