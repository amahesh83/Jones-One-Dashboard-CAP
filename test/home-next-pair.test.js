// Home month table books-currency Invoiced column (UXF-02): the paired read is built from the same company,
// month range, Invoiced version and rate type as the figures above, and its answer is matched before shown.
// Synthetic only; all figures are made up.
import assert from 'node:assert/strict';
import test from 'node:test';
import { booksColumnLabel, invoicedPairUrl, pairView } from '../app/dashboard/home-next/pair-model.js';

const expected = { company: 'T001', version: 41, rateType: 'EURX' };
const pair = (overrides = {}) => ({
  company_code: 'T001', version: 41, books_currency: 'GBP', distinct_books_column: true,
  rate_type: 'EURX', date_rule: 'translation date', readiness: 'ready',
  covered_from: '2025-02-01', covered_to: '2025-04-30',
  months: [
    { month: '2025-02', date_from: '2025-02-01', date_to: '2025-02-28', company_code: 'T001',
      books: '7500.00', books_lines: 2, eur: '1000.00', eur_lines: 2, eur_state: 'ready', eur_lines_without_rate: 0 },
    { month: '2025-03', date_from: '2025-03-01', date_to: '2025-03-31', company_code: 'T001',
      books: null, books_lines: 0, eur: '50.00', eur_lines: 1, eur_state: 'none', eur_lines_without_rate: 1 },
  ],
  eur: { rate_type: 'EURX', date_rule: 'translation date', state: 'ready', total: '1050.00', lines: 3 },
  ...overrides,
});
const loaded = (data) => ({ loading: false, data, error: null });
const failed = (status, code, message = 'synthetic') => ({
  loading: false, data: null, error: Object.assign(new Error(message), { status, code }),
});

test('the paired URL uses the same company, dates, Invoiced version and shown rate type', () => {
  assert.equal(
    invoicedPairUrl({ company: 'T001', version: 41, rateType: 'EURX' }),
    "odata/v4/home-series/invoicedPair(company='T001',expected_version=41,expected_rate_type='EURX')",
  );
  assert.equal(
    invoicedPairUrl({ company: 'T001', version: 41, rateType: 'M', from: '2025-02-01', to: '2025-02-28' }),
    "odata/v4/home-series/invoicedPair(company='T001',expected_version=41,date_from=2025-02-01,date_to=2025-02-28,expected_rate_type='M')",
  );
  // Half a date range is not sent, as on the other monthly reads.
  assert.equal(
    invoicedPairUrl({ company: 'T001', version: 41, rateType: 'EURX', from: '2025-02-01' }),
    "odata/v4/home-series/invoicedPair(company='T001',expected_version=41,expected_rate_type='EURX')",
  );
});

test('the paired URL is refused without one company, a version or a shown rate type', () => {
  const base = { company: 'T001', version: 41, rateType: 'EURX' };
  assert.equal(invoicedPairUrl({ ...base, company: '' }), null);
  assert.equal(invoicedPairUrl({ ...base, company: 'all' }), null);
  assert.equal(invoicedPairUrl({ ...base, company: 'T001,T002' }), null);
  assert.equal(invoicedPairUrl({ ...base, version: null }), null);
  assert.equal(invoicedPairUrl({ ...base, version: '41' }), null);
  assert.equal(invoicedPairUrl({ ...base, version: 0 }), null);
  assert.equal(invoicedPairUrl({ ...base, rateType: '' }), null);
  assert.equal(invoicedPairUrl({ ...base, rateType: 'BAD' }), null);
});

test('a non-EUR pair maps exact books amounts by month and never adds a total in the browser', () => {
  const view = pairView(loaded(pair()), expected);
  assert.deepEqual(
    [view.kind, view.booksCurrency, view.readiness, view.months['2025-02'], view.months['2025-03'], view.total],
    ['books', 'GBP', 'ready', '7500.00', null, null],
  );
  assert.equal(booksColumnLabel(view.booksCurrency), 'Invoiced (GBP)');
  assert.equal(booksColumnLabel('EUR'), null);
  assert.equal(booksColumnLabel('gbp'), null);
  // A missing month stays null, never a zero amount.
  assert.equal(view.months['2025-04'], undefined);
});

test('an EUR-books company or distinct_books_column false adds no duplicate column', () => {
  assert.equal(pairView(loaded(pair({ distinct_books_column: false })), expected).kind, 'same');
  assert.equal(pairView(loaded(pair({ books_currency: 'EUR' })), expected).kind, 'same');
});

test('a pair from another company, version or rate type is never shown', () => {
  assert.equal(pairView(loaded(pair({ version: 42 })), expected).kind, 'stale');
  assert.equal(pairView(loaded(pair({ rate_type: 'M' })), expected).kind, 'stale');
  assert.equal(pairView(loaded(pair({ company_code: 'T002' })), expected).kind, 'unavailable');
  assert.equal(pairView(loaded(pair({ months: 'not-a-list' })), expected).kind, 'unavailable');
  assert.equal(pairView(loaded(pair({ books_currency: 'GB' })), expected).kind, 'unavailable');
  assert.equal(pairView(loaded(pair({ months: [{ month: '2025-13', books: '1.00' }] })), expected).kind, 'unavailable');
  assert.equal(pairView(loaded(pair({ months: [{ month: '2025-02', books: 12 }] })), expected).kind, 'unavailable');
});

test('refusals and unavailable answers keep a readable reason and never fake zero', () => {
  assert.equal(pairView({ loading: true }, expected).kind, 'loading');
  const refused = (status, code) => {
    const view = pairView(failed(status, code), expected);
    return [view.kind, view.reason];
  };
  assert.deepEqual(refused(424, 'EurNotAvailable'), ['refused', 'EUR is available after the next load']);
  assert.deepEqual(refused(424, 'EurHeldBack'), ['refused', 'EUR is held back: a check failed']);
  assert.deepEqual(refused(424, 'SourceNotPublished'), ['refused', 'Invoiced is not published yet']);
  assert.deepEqual(refused(424, 'BooksCurrencyUnavailable'),
    ['refused', 'The company currency is not available for this company']);
  assert.deepEqual(refused(403, 'Forbidden'), ['refused', 'Access denied']);
  assert.deepEqual(refused(409, 'VersionChanged'), ['stale', 'Data was updated.']);
  assert.deepEqual(refused(409, 'RateTypeChanged'), ['stale', 'Data was updated.']);
  assert.deepEqual(refused(500, 'Internal'), ['unavailable', 'The books-currency Invoiced column could not be loaded']);
  assert.equal(pairView(loaded(null), expected).kind, 'unavailable');
  assert.equal(pairView(loaded({}), expected).kind, 'unavailable');
});
