// The books-currency Invoiced column of the Home month table (UXF-02). Pure helpers: the paired read is built from
// the company, dates, Invoiced version and rate type on screen, and its answer is shown only when it matches them.
// Nothing is converted or added here: amounts are the server's exact decimal text.
import { dated, text } from '../api.js';
import { EUR_HELD_BACK, EUR_NOT_AVAILABLE, EUR_RATE_TYPES } from '../eur-view.js';

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
const CURRENCY = /^[A-Z]{3}$/;

// The label of the additional column, or null when it is not a distinct books currency.
export function booksColumnLabel(currency) {
  if (typeof currency !== 'string' || !CURRENCY.test(currency) || currency === 'EUR') return null;
  return `Invoiced (${currency})`;
}

// `expected_version` is the Invoiced version shown above the table; `expected_rate_type` is its shown rate type.
// The date range is sent only when both ends are chosen, as on the other monthly reads.
export function invoicedPairUrl({ company, version, rateType, from, to } = {}) {
  if (typeof company !== 'string' || !company.trim() || company === 'all' || company.includes(',')) return null;
  if (!Number.isInteger(version) || version < 1) return null;
  if (typeof rateType !== 'string' || !EUR_RATE_TYPES.includes(rateType)) return null;
  const range = dated({ from, to });
  return `odata/v4/home-series/invoicedPair(company=${text(company)},expected_version=${version}${range},expected_rate_type=${text(rateType)})`;
}

const unavailable = (reason = 'The books-currency Invoiced column could not be loaded') => ({ kind: 'unavailable', reason });
const stale = () => ({ kind: 'stale', reason: 'Data was updated.' });

function refusal(error) {
  const code = error?.code;
  if (code === 'EurNotAvailable') return { kind: 'refused', reason: EUR_NOT_AVAILABLE };
  if (code === 'EurHeldBack') return { kind: 'refused', reason: EUR_HELD_BACK };
  if (code === 'SourceNotPublished') return { kind: 'refused', reason: 'Invoiced is not published yet' };
  if (code === 'BooksCurrencyUnavailable') {
    return { kind: 'refused', reason: 'The company currency is not available for this company' };
  }
  if (error?.status === 403 || code === 'AccessDenied' || code === 'Forbidden') {
    return { kind: 'refused', reason: 'Access denied' };
  }
  if (error?.status === 409 || code === 'VersionChanged' || code === 'RateTypeChanged') return stale();
  return unavailable();
}

// Map one answer of `invoicedPair` to what the month table may show. `expected` is the shown Invoiced figure:
// { company, version, rateType }. A mismatch is never shown as the same month series.
export function pairView(state, expected = {}) {
  if (!expected.company || !Number.isInteger(expected.version) || !expected.rateType) return { kind: 'none' };
  if (!state || state.loading) return { kind: 'loading' };
  if (state.error) return refusal(state.error);
  const { data } = state;
  if (!data || typeof data !== 'object') return unavailable('The books-currency Invoiced column is unavailable');
  if (data.company_code !== expected.company) return unavailable('The books-currency Invoiced column is unavailable');
  if (data.version !== expected.version || data.rate_type !== expected.rateType) return stale();
  if (data.books_currency === 'EUR' || data.distinct_books_column === false) return { kind: 'same' };
  const label = booksColumnLabel(data.books_currency);
  if (!label || data.distinct_books_column !== true) {
    return unavailable('The books-currency Invoiced column is unavailable');
  }
  if (!Array.isArray(data.months)) return unavailable('The books-currency Invoiced column is unavailable');
  const months = {};
  for (const row of data.months) {
    if (!row || typeof row.month !== 'string' || !MONTH.test(row.month)) {
      return unavailable('The books-currency Invoiced column is unavailable');
    }
    if (row.books !== null && row.books !== undefined && typeof row.books !== 'string') {
      return unavailable('The books-currency Invoiced column is unavailable');
    }
    months[row.month] = row.books ?? null;
  }
  const empty = !Object.keys(months).length || data.readiness === 'wrong-period' || data.readiness === 'no-data';
  return {
    kind: 'books',
    label,
    booksCurrency: data.books_currency,
    readiness: data.readiness ?? null,
    months,
    // The server answers no books-currency total, and the browser never adds the months to invent one.
    total: null,
    emptyReason: empty ? `No books-currency Invoiced amounts in this period` : null,
  };
}
