// Pure presentation helpers for Suppliers by PO count.
// Counts are whole integers from the service; they are converted exactly to
// text for the shared exact formatter and never grouped as identifiers.
import { resolveReportValue } from '../../report-values.js';
import { datedText } from '../../date-format.js';

export function poCount(value, { label, state } = {}) {
  const source = typeof value === 'number'
    ? (Number.isSafeInteger(value) ? String(value) : value)
    : (value === undefined ? null : value);
  return resolveReportValue(source, {
    role: 'count',
    label: typeof label === 'string' && label.trim() ? label.trim() : undefined,
    state,
  });
}

export function poIdentifier(value) {
  return resolveReportValue(value === undefined ? null : value, { role: 'identifier' });
}

/** Effective service publication coverage phrase, or null when unavailable. */
export function serviceCoverage(row) {
  return row?.date_from && row?.date_to ? `${datedText(row.date_from)} to ${datedText(row.date_to)}` : null;
}
