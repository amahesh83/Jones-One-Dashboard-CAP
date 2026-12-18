// Pure helpers for the Home invoice-trend month drill into Invoiced Rows.
//
// No React, no DOM and no browser globals, so unit tests can import this file
// in Node. No money is read, added or formatted here: the helper only maps a
// fiscal period key to a calendar month and builds the typed report slice.
//
// K4 calendar-month rule (srv/core-fiscal.ts): fiscal periods 1..12 map to
// calendar months 1..12 of the fiscal year; special periods 13..16 have no
// dates of their own, so they are not drillable.
import { parseSlice, serializeSlice, sliceMonthRange } from './report-slice.js';

const YEAR_PATTERN = /^\d{4}$/;
const MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

function normalisePeriod(fiscalPeriod) {
  if (typeof fiscalPeriod === 'number' && Number.isInteger(fiscalPeriod)) return fiscalPeriod;
  if (typeof fiscalPeriod === 'string' && /^\d+$/.test(fiscalPeriod)) return Number(fiscalPeriod);
  return null;
}

function normaliseYear(fiscalYear) {
  if (typeof fiscalYear === 'number' && Number.isInteger(fiscalYear)) {
    const text = String(fiscalYear);
    return YEAR_PATTERN.test(text) ? text : null;
  }
  if (typeof fiscalYear === 'string' && YEAR_PATTERN.test(fiscalYear)) return fiscalYear;
  return null;
}

export function isSpecialFiscalPeriod(fiscalPeriod) {
  const period = normalisePeriod(fiscalPeriod);
  return period !== null && period >= 13 && period <= 16;
}

// 'YYYY-MM' for calendar-month fiscal periods 1..12, else null (special
// periods 13..16 and anything malformed included).
export function fiscalPeriodMonth(fiscalYear, fiscalPeriod) {
  const year = normaliseYear(fiscalYear);
  if (!year) return null;
  const period = normalisePeriod(fiscalPeriod);
  if (period === null || period < 1 || period > 12) return null;
  return `${year}-${String(period).padStart(2, '0')}`;
}

export function monthLabel(month) {
  const match = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(typeof month === 'string' ? month : '');
  if (!match) return typeof month === 'string' ? month : '';
  return `${MONTH_NAMES[Number(match[2]) - 1]} ${match[1]}`;
}

// True when the whole-month range overlaps the applied posting-date bounds.
// A missing bound leaves that side open; an invalid month is never in range.
export function monthWithinRange(month, from, to) {
  const range = sliceMonthRange(month);
  if (!range) return false;
  const lower = typeof from === 'string' && from ? from : null;
  const upper = typeof to === 'string' && to ? to : null;
  if (lower && range.to < lower) return false;
  if (upper && range.from > upper) return false;
  return true;
}

// Build the Invoiced Rows drill for one fiscal-period row. `period` may be the
// row returned by FiscalPeriodService.Periods; `view` is { from, to } of the
// applied global posting-date range ('' or absent when no dates apply).
// Returns { ok: true, month, slice, serialized, hash } with the slice keys in
// the fixed order month, company, basis, currency, or { ok: false, reason }.
export function buildMonthDrill(period, view = {}) {
  const year = normaliseYear(period?.fiscal_year) ?? String(period?.fiscal_year ?? 'unknown');
  const periodNumber = normalisePeriod(period?.fiscal_period);
  if (isSpecialFiscalPeriod(period?.fiscal_period)) {
    return {
      ok: false,
      reason: `Fiscal period ${periodNumber} (${year}) is a special period with no calendar month, so Invoiced rows cannot be opened for it.`,
    };
  }
  const month = fiscalPeriodMonth(period?.fiscal_year, period?.fiscal_period);
  if (!month) {
    return {
      ok: false,
      reason: `Fiscal period ${period?.fiscal_period ?? '—'} (${year}) is not a calendar month, so Invoiced rows cannot be opened for it.`,
    };
  }
  const company = period?.company_code;
  const basis = period?.basis;
  const currency = period?.currency;
  const serialized = serializeSlice({ month, company, basis, currency });
  const slice = parseSlice(serialized);
  if (slice.month !== month || slice.company !== company || slice.basis !== basis || slice.currency !== currency) {
    return {
      ok: false,
      reason: 'This fiscal period row is missing a valid company, basis or currency, so Invoiced rows cannot be filtered to it.',
    };
  }
  const from = typeof view?.from === 'string' ? view.from : '';
  const to = typeof view?.to === 'string' ? view.to : '';
  if (!monthWithinRange(month, from, to)) {
    const rangeText = from && to ? `${from} to ${to}` : from ? `from ${from}` : `to ${to}`;
    return {
      ok: false,
      reason: `${monthLabel(month)} is outside the applied posting-date range ${rangeText}, so Invoiced rows are not opened.`,
    };
  }
  return {
    ok: true,
    month,
    slice,
    serialized,
    hash: `#/report/invoiced/rows?slice=${encodeURIComponent(serialized)}`,
  };
}
