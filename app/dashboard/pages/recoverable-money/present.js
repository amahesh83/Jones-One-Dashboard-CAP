// Pure presentation helpers for the Recoverable money report page. Presentation only:
// never sums, converts or combines currencies, and never presents a possible item as fact.
import { resolveReportValue } from '../../report-values.js';
import { datedText } from '../../date-format.js';
import { isSignInFailure } from '../../service-state.js';

export const POSSIBLE_LABEL = 'Possible — Finance must check';
export const POSSIBLE_NOTE = 'These are possible matches and open items only, not confirmed duplicates, credits, advances or savings. Finance must check each item in SAP before acting.';
export const CURRENCY_NOTE = 'Amounts are in document currency; currencies are never added together.';
export const NO_EUR_NOTE = 'Group EUR is not built for this report: no conversion or combined currency total is shown.';

export const CATEGORY_LABELS = Object.freeze({
  DUPLICATE: 'Possible duplicate supplier invoices',
  CREDIT: 'Possible unused supplier credits',
  ADVANCE: 'Possible unused supplier advances',
});

export function categoryLabel(category) {
  return CATEGORY_LABELS[category] ?? String(category ?? 'Not available');
}

// What each server total's item_count actually counts: one listed row per duplicate candidate group, or per
// credit/advance item. Naming the counted row keeps the totals table label unambiguous.
export const COUNT_LABELS = Object.freeze({
  DUPLICATE: 'Duplicate groups',
  CREDIT: 'Credit items',
  ADVANCE: 'Advance items',
});

export function countLabel(category) {
  return COUNT_LABELS[category] ?? 'Rows counted';
}

export function valueText(value) {
  return value === null || value === undefined || value === '' ? 'Not available' : String(value);
}

export function asOfText(value) {
  return value ? datedText(value) : 'Not available';
}

// The top as-of line comes from the published Coverage rows and is never guessed. One date for every row is
// shown once; differing dates (or a row with no date) are listed per company. With no returned date the page
// says "As of date not available" plainly. `frame` is the value the shell reads from data-as-of.
export function coverageAsOf(rows) {
  const list = Array.isArray(rows) ? rows : [];
  const dated = list.map((row) => ({
    company: clean(row?.company_code),
    date: clean(row?.as_of),
  }));
  const dates = [...new Set(dated.map((row) => row.date).filter(Boolean))];
  if (dates.length === 0) {
    return { available: false, display: 'As of date not available', frame: 'date not available', meta: 'date not available' };
  }
  if (dates.length === 1 && dated.every((row) => row.date === dates[0])) {
    const text = asOfText(dates[0]);
    return { available: true, display: `As of ${text}`, frame: text, meta: text };
  }
  const perCompany = dated
    .map((row) => `${row.company || 'Company'} ${row.date ? asOfText(row.date) : 'date not available'}`)
    .join('; ');
  const text = `per company: ${perCompany}`;
  return { available: true, display: `As of ${text}`, frame: text, meta: text };
}

export function postingRange(first, last) {
  const from = asOfText(first);
  const to = asOfText(last);
  if (from === 'Not available' && to === 'Not available') return 'Not available';
  if (from === to) return from;
  return `${from} to ${to}`;
}

export function documentsText(row) {
  const text = valueText(row?.documents);
  return row?.documents_truncated ? `${text} … (list truncated)` : text;
}

function clean(value) {
  return typeof value === 'string' ? value.trim() : '';
}

/** A possible amount in its document currency; missing currency is unsupported, never a bare number. */
export function recoverableAmount(value, { currency, company, asOf, label } = {}) {
  const iso = clean(currency);
  const missingCurrency = !iso;
  return resolveReportValue(value === undefined ? null : value, {
    role: 'amount',
    iso: iso || undefined,
    basis: 'DOCUMENT',
    company: clean(company) || undefined,
    effectiveDates: asOf ? `as of ${asOf}` : undefined,
    label: clean(label) || 'Possible amount',
    state: missingCurrency ? 'unsupported' : undefined,
    reason: missingCurrency
      ? 'The document currency is missing; the amount cannot be shown as a currency amount.'
      : undefined,
  });
}

export function recoverableCount(value, { company, asOf, label } = {}) {
  return resolveReportValue(value === null || value === undefined ? null : String(value), {
    role: 'count',
    company: clean(company) || undefined,
    effectiveDates: asOf ? `as of ${asOf}` : undefined,
    label: clean(label) || 'Count',
  });
}

export function failureInfo(error, safeMessage) {
  if (!error) return null;
  const status = error.status ?? error.statusCode ?? null;
  const code = error.code ?? error.error?.code ?? null;
  if (status === 424 || code === 'SourceNotPublished') {
    return {
      state: 'unpublished',
      title: 'Not published for this selection',
      reason: 'Missing publication is not an empty result and does not mean zero.',
    };
  }
  if (status === 409 || code === 'VersionChanged') {
    return {
      state: 'stale',
      title: 'Stale data',
      reason: 'The publication version changed while this report was loading. Previous values are withheld pending refresh.',
      hint: 'Refresh the report to load the latest publication version.',
    };
  }
  if (status === 403 || code === 'Forbidden' || code === 'AccessDenied') {
    return { state: 'denied', title: 'Access denied' };
  }
  if (isSignInFailure(error)) return { state: 'sign-in', title: 'Sign-in required' };
  return {
    state: 'error',
    title: 'Could not load',
    reason: safeMessage || 'Recoverable money could not be loaded from the service.',
    hint: 'Retry once the service recovers, or change the scope and choose Show again.',
  };
}
