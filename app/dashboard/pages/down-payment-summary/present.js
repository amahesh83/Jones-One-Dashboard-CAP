// Pure presentation helpers for the Down Payment Chains summary page.
// Amounts enter as exact decimal strings and are resolved through the shared
// typed report value renderer (report-values.js -> number-format.js). No
// Number/parseFloat arithmetic is used for money. Null and blank stay missing
// rather than becoming zero; a published zero renders through the formatter.
import { resolveReportValue } from '../../report-values.js';

export const DPC_ACTIVITY_LABEL = 'FY2025 DPC activity (1 January to 31 December 2025)';
export const DPC_NOT_CLOSING = 'not a balance at 31 December 2025';

// The seven period measures plus the separately labelled running total. The
// running total is never added to the period measures.
export const PERIOD_MEASURES = [
  ['certified_period', 'Certified this period'],
  ['awaiting_release', 'Awaiting release'],
  ['released', 'Released'],
  ['payable', 'Payable'],
  ['retention_held', 'Retention held'],
  ['paid', 'Paid'],
  ['still_to_pay', 'Still to pay'],
];

export const RUNNING_TOTAL_MEASURE = ['certified_running_total', 'Certified running total'];

export const MEASURES = [
  PERIOD_MEASURES[0],
  RUNNING_TOTAL_MEASURE,
  ...PERIOD_MEASURES.slice(1),
];

export const DIAGNOSTIC_AMOUNTS = [
  ['awaiting_ledger', 'Awaiting ledger'],
  ['awaiting_control', 'Awaiting control'],
  ['awaiting_difference', 'Awaiting difference'],
  ['retention_ledger', 'Retention ledger'],
  ['retention_control', 'Retention control'],
  ['retention_difference', 'Retention difference'],
];

export const COVERAGE_COUNTS = [
  ['chain_rows', 'Chains'],
  ['document_rows', 'Documents'],
  ['segment_rows', 'Segments'],
];

function clean(value) {
  return typeof value === 'string' ? value.trim() : '';
}

/**
 * Resolve one amount cell with explicit company, ISO currency, document basis
 * and effective dates from the coverage row. Missing values stay in the null
 * state; a returned zero is a published zero.
 */
export function dpcAmount(value, { iso, company, effectiveDates, label } = {}) {
  const currency = clean(iso);
  const reason = currency ? undefined : 'The currency is missing for this row; the amount cannot be shown as a currency amount.';
  return resolveReportValue(value === undefined ? null : value, {
    role: 'amount',
    iso: currency || undefined,
    company: clean(company) || undefined,
    basis: 'DOCUMENT',
    effectiveDates: effectiveDates || undefined,
    label: clean(label) || undefined,
    state: currency ? undefined : 'unsupported',
    reason,
  });
}

/** Resolve one count cell. Counts are whole integers and never grouped as ids. */
export function dpcCount(value, { label } = {}) {
  // Service counts may arrive as JSON safe integers; convert exactly to text
  // (no arithmetic, no binary rounding) before the exact formatter validates it.
  const source = typeof value === 'number'
    ? (Number.isSafeInteger(value) ? String(value) : value)
    : (value === undefined ? null : value);
  return resolveReportValue(source, {
    role: 'count',
    label: clean(label) || undefined,
  });
}

/** Resolve one identifier cell verbatim (leading zeros and hyphens kept). */
export function dpcIdentifier(value) {
  return resolveReportValue(value === undefined ? null : value, { role: 'identifier' });
}

/** Effective dates for one company from its Coverage row, if returned. */
export function coverageDatesFor(coverageRows, companyCode) {
  const row = (Array.isArray(coverageRows) ? coverageRows : [])
    .find((item) => item && item.company_code === companyCode);
  if (!row) return undefined;
  const from = clean(row.period_from);
  const to = clean(row.period_through);
  return from && to ? `${from} to ${to}` : undefined;
}
