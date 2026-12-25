// Pure presentation helpers for the Paid report page. Presentation only:
// exact decimal strings are formatted by the shared report-values module and
// nothing is parsed, summed or inferred here.

import { isSignInFailure } from '../../service-state.js';
import { datedText } from '../../date-format.js';
import { noStop } from '../../sentence.js';

export function basisLabel(basis) {
  if (basis === 'LOCAL') return 'Local';
  if (basis === 'DOCUMENT') return 'Document';
  return String(basis ?? '');
}

// Paid groups payment events by event month: the dashboard date range applies
// at month granularity to every month it touches. A partial month cannot be
// represented; callers state that explicitly.
export function monthScope(view) {
  if (!view?.from && !view?.to) return null;
  if (!view?.from || !view?.to || view.from > view.to) return { invalid: true };
  return { from: view.from.slice(0, 7), to: view.to.slice(0, 7) };
}

function daysInMonth(year, month) {
  if (month === 2) {
    const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
    return leap ? 29 : 28;
  }
  return [4, 6, 9, 11].includes(month) ? 30 : 31;
}

export function isWholeMonthRange(view) {
  if (!view?.from || !view?.to) return true;
  const fromMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(view.from);
  const toMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(view.to);
  if (!fromMatch || !toMatch) return false;
  const fromWhole = fromMatch[3] === '01';
  const lastDay = daysInMonth(Number(toMatch[1]), Number(toMatch[2]));
  const toWhole = Number(toMatch[3]) === lastDay;
  return fromWhole && toWhole;
}

export function partialMonthNotice(view, period) {
  if (!period || period.invalid || isWholeMonthRange(view)) return null;
  return `Payment events are grouped by event month; a partial month cannot be represented. `
    + `The selected dates ${datedText(view.from)} to ${datedText(view.to)} are applied to whole months ${datedText(period.from)} through ${datedText(period.to)}.`;
}

// Typed Lines columns: exact canonical decimal strings with explicit currency,
// basis, company and event month. IDs and years stay verbatim text.
export function paidLineColumns() {
  return [
    { key: 'company_code', label: 'Company' },
    { key: 'month', label: 'Month' },
    { key: 'entry_class', label: 'Entry class' },
    { key: 'basis', label: 'Basis' },
    { key: 'currency', label: 'Currency' },
    { key: 'source_year', label: 'Source year' },
    { key: 'payment_key', label: 'Payment key' },
    { key: 'line_key', label: 'Line key' },
    { key: 'event_key', label: 'Event key' },
    {
      key: 'amount',
      label: 'Amount',
      amount: true,
      typed: {
        role: 'amount',
        valueField: 'amount',
        isoField: 'currency',
        basisField: 'basis',
        companyField: 'company_code',
        datesField: 'month',
        state: 'ready',
      },
    },
  ];
}

export const PAID_LINES_ORDER = [
  'company_code', 'month', 'basis', 'currency', 'entry_class', 'source_year',
  'payment_key', 'line_key', 'event_key',
];

// Distinct shared states for Paid failures. Version changes withhold rows and
// are stale; unpublished, denied and error stay separate; an invalid date
// range is an actionable error.
export function paidFailureInfo(error) {
  if (!error) return null;
  const status = error.status ?? error.statusCode ?? null;
  const code = error.code ?? error.error?.code ?? null;
  if (code === 'SourceNotPublished' || status === 424) {
    return {
      state: 'unpublished',
      title: 'Not published for this selection',
      hint: 'Choose a different company scope or posting dates, then choose Show again.',
    };
  }
  if (code === 'VersionChanged' || status === 409) {
    return {
      state: 'stale',
      title: 'Stale data',
      reason: 'The data version changed while this report was loading, paging or exporting. Previous rows are withheld pending refresh.',
      hint: 'Refresh to load the latest version.',
    };
  }
  if (isSignInFailure(error)) return { state: 'sign-in', title: 'Sign-in required' };
  if (status === 403 || code === 'Forbidden' || code === 'AccessDenied') {
    return { state: 'denied', title: 'Access denied' };
  }
  return {
    state: 'error',
    title: 'Could not load',
    reason: error.message ? `Paid rows could not be loaded: ${noStop(error.message)}. Change the scope and choose Show again, or refresh the page.` : 'Paid rows could not be loaded. Change the scope and choose Show again, or refresh the page.',
    hint: 'Change the scope and choose Show again, or refresh the page.',
  };
}

export const PAID_EXPORT_DISCLOSURE = 'Exports cover the company scope and event months shown above, pinned to the shown data version. '
  + 'Amounts are exported as exact source values (not display-rounded) in their own currency and basis; '
  + 'the server limit is 500,000 rows for CSV and 5,000 for Excel, and a larger scope is refused rather than truncated. A Rows slice does not narrow the export.';
