// Pure presentation helpers for the Down Payment Chain List.
// Amounts enter as exact decimal strings and resolve through the shared typed
// report value renderer (report-values.js -> number-format.js). Chain, company,
// currency, PO, item and vendor identifiers stay verbatim text.
import { resolveReportValue } from '../../report-values.js';

export const CHAIN_MEASURES = [
  ['certified_period', 'Certified this period'],
  ['certified_running_total', 'Certified running total'],
  ['awaiting_release', 'Awaiting release'],
  ['released', 'Released'],
  ['payable', 'Payable'],
  ['retention_held', 'Retention held'],
  ['paid', 'Paid'],
  ['still_to_pay', 'Still to pay'],
];

export const PERIOD_MEASURES = CHAIN_MEASURES.filter(([key]) => key !== 'certified_running_total');

function clean(value) {
  return typeof value === 'string' ? value.trim() : '';
}

export function chainAmount(value, { iso, company, label } = {}) {
  const currency = clean(iso);
  return resolveReportValue(value === undefined ? null : value, {
    role: 'amount',
    iso: currency || undefined,
    company: clean(company) || undefined,
    basis: 'DOCUMENT',
    label: clean(label) || undefined,
    state: currency ? undefined : 'unsupported',
    reason: currency ? undefined : 'The chain currency is missing; the amount cannot be shown as a currency amount.',
  });
}

export function chainCount(value, { label } = {}) {
  const source = typeof value === 'number'
    ? (Number.isSafeInteger(value) ? String(value) : value)
    : (value === undefined ? null : value);
  return resolveReportValue(source, {
    role: 'count',
    label: clean(label) || undefined,
  });
}

export function chainIdentifier(value) {
  return resolveReportValue(value === undefined ? null : value, { role: 'identifier' });
}
