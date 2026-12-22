// Pure presentation helpers for Fiscal Trend.
// Amounts are exact decimal strings resolved through the shared typed report
// value renderer with explicit company, ISO currency, basis and fiscal period.
import { resolveReportValue } from '../../report-values.js';

export const FISCAL_VARIANT_LABEL = 'K4 fiscal variant';

function clean(value) {
  return typeof value === 'string' ? value.trim() : '';
}

export function periodLabelOf(row) {
  const year = clean(row?.fiscal_year);
  const period = row?.fiscal_period;
  const periodText = period === null || period === undefined ? '' : String(period).padStart(2, '0');
  return year || periodText ? `${year} / ${periodText}` : '';
}

export function periodAmount(value, { iso, basis, company, fiscalYear, fiscalPeriod, label } = {}) {
  const currency = clean(iso);
  const period = fiscalPeriod === null || fiscalPeriod === undefined
    ? undefined
    : `FY ${clean(fiscalYear) || '—'} period ${fiscalPeriod}`;
  return resolveReportValue(value === undefined ? null : value, {
    role: 'amount',
    iso: currency || undefined,
    basis: basis === 'DOCUMENT' || basis === 'LOCAL' ? basis : undefined,
    company: clean(company) || undefined,
    effectiveDates: period,
    label: clean(label) || undefined,
    state: currency ? undefined : 'unsupported',
    reason: currency ? undefined : 'The currency is missing for this fiscal period row.',
  });
}

export function periodCount(value, { label } = {}) {
  const source = typeof value === 'number'
    ? (Number.isSafeInteger(value) ? String(value) : value)
    : (value === undefined ? null : value);
  return resolveReportValue(source, {
    role: 'count',
    label: clean(label) || undefined,
  });
}

/** Accessible line-count phrase; missing/invalid counts are never invented. */
export function periodLinesLabel(value) {
  const result = periodCount(value, { label: 'Lines' });
  return result.ok ? `${result.display} lines` : 'lines not available';
}

/** True when the fiscal period has an explicit special-period key (13–16). */
export function isSpecialPeriodNumber(value) {
  const number = Number(value);
  return Number.isInteger(number) && number >= 13;
}
