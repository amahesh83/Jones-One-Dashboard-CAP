// AUD-18 on Compare: a company the server lists as read with no invoices is said so,
// and is not called "not published". All answers are synthetic.
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  compareCoverageChips, coverageGapText, measureCoverage, performanceRows, publicationGaps,
} from '../app/dashboard/compare-model.js';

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

const companies = ['S001', 'S002'].map((code) => ({ code, name: null, currency: 'EUR' }));
const published = (quiet) => ({
  loading: false, error: null,
  data: { ...summary(quiet).data, not_published: ['S002'] },
});
const po = {
  loading: false, error: null,
  data: { version: 3, rows: companies.map(({ code }) => ({ company_code: code, po_headers: 2, po_lines: 4 })) },
};

test('AUD-18: a company without invoices is no publication gap; one outside the list still is', () => {
  const listed = publicationGaps({ invoiced: published(['S002']) });
  assert.deepEqual(listed.companies, []);
  assert.equal(listed.allClear, true);
  assert.match(listed.checks[0].detail, /No invoices in FY2025: S002\./);
  const other = publicationGaps({ invoiced: published([]) });
  assert.deepEqual(other.companies, ['S002']);
  assert.equal(other.allClear, false);
});

test('AUD-18: a refusal is no gap only when it names every chosen company', () => {
  const refused = { invoiced: { loading: false, data: null, error: { status: 424, noActivity: ['S002'] } } };
  assert.deepEqual(publicationGaps(refused, ['S002']).unpublishedSources, []);
  assert.deepEqual(publicationGaps(refused, ['S002', 'S003']).unpublishedSources, ['invoiced']);
  assert.deepEqual(publicationGaps(refused).unpublishedSources, ['invoiced']);
});

test('AUD-18: the company table says no invoices only for a listed company', () => {
  const listed = performanceRows({ companies, invoicedState: published(['S002']), poCompaniesState: po });
  const row = listed.rows.find((item) => item.code === 'S002');
  assert.equal(row.status, 'No invoices');
  assert.equal(row.statusDetail, 'No invoices in FY2025 for this company; PO counts are available.');
  assert.equal(row.invoiceMissing, false);
  assert.equal(listed.invoicePartial, false);
  const other = performanceRows({ companies, invoicedState: published([]), poCompaniesState: po });
  assert.equal(other.rows.find((item) => item.code === 'S002').status, 'Partial');
  assert.equal(other.invoicePartial, true);
});
