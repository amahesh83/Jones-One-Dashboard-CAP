// Pure presentation helpers for Spend by supplier class.
// Signed exact decimal amounts resolve through the shared typed report value
// renderer with explicit company, ISO currency, basis and posting dates.
import { resolveReportValue } from '../../report-values.js';
import { datedText } from '../../date-format.js';

export const SUPPLIER_CLASSES = [
  ['CREDITOR', 'Creditor'],
  ['SUBCONTRACTOR', 'Subcontractor'],
  ['INTERNAL_EMPLOYEE', 'Internal employee'],
  ['INTERCOMPANY', 'Intercompany'],
  ['PROVISIONAL_OTHER', 'Provisional other'],
  ['UNCLASSIFIED', 'Unclassified'],
];

export function classLabel(bucket) {
  const entry = SUPPLIER_CLASSES.find(([key]) => key === bucket);
  return entry ? entry[1] : String(bucket ?? '—');
}

function clean(value) {
  return typeof value === 'string' ? value.trim() : '';
}

/**
 * Resolve one signed class amount or group invoiced total.
 * Credits stay signed (accounting parentheses when negative); a returned zero
 * is a published zero; missing currency is explicitly unsupported, never a
 * silent bare number; null/blank stay missing.
 */
export function supplierAmount(value, { iso, basis, company, effectiveDates, label, state, reason } = {}) {
  const currency = clean(iso);
  const normalizedBasis = basis === 'LOCAL' || basis === 'DOCUMENT' ? basis : undefined;
  const missingCurrency = !currency;
  return resolveReportValue(value === undefined ? null : value, {
    role: 'amount',
    iso: currency || undefined,
    basis: normalizedBasis,
    company: clean(company) || undefined,
    effectiveDates: effectiveDates || undefined,
    label: clean(label) || undefined,
    state: state ?? (missingCurrency ? 'unsupported' : undefined),
    reason: reason ?? (missingCurrency
      ? 'The currency is missing for this group; the signed amount cannot be shown as a currency amount.'
      : undefined),
  });
}

export function supplierIdentifier(value) {
  return resolveReportValue(value === undefined ? null : value, { role: 'identifier' });
}

/**
 * Effective posting-date phrase for typed amount accessible text. Pass the
 * effective window (from/to, after any panel narrowing); the summary coverage
 * is used only when the window has no dates.
 */
export function postingDates(windowRange, summary) {
  if (windowRange?.from && windowRange?.to) return `${datedText(windowRange.from)} to ${datedText(windowRange.to)}`;
  if (summary?.covered_from && summary?.covered_to) return `${datedText(summary.covered_from)} to ${datedText(summary.covered_to)}`;
  return undefined;
}
