// Pure presentation helpers for the Invoice Timing report page. Counts are
// whole numbers, days stay signed exact values, and nothing is averaged or
// totalled across companies here.

import { isSignInFailure } from '../../service-state.js';
import { noStop } from '../../sentence.js';

export const TIMING_EXPORT_DISCLOSURE = 'Exports cover the company scope shown above and are pinned to the shown publication version; '
  + 'the dashboard date range is not applied. Coverage and Results are exported separately with exact values as published '
  + '(no display rounding). The server limit is 500,000 rows for CSV and 5,000 for Excel, and a larger scope is refused rather than truncated. A Rows slice does not narrow the export.';

export function timingFailureInfo(error) {
  if (!error) return null;
  const status = error.status ?? error.statusCode ?? null;
  const code = error.code ?? error.error?.code ?? null;
  if (code === 'SourceNotPublished' || status === 424) {
    return {
      state: 'unpublished',
      title: 'Not published for this selection',
      hint: 'Choose a different company scope, then choose Show again.',
    };
  }
  if (code === 'VersionChanged' || status === 409) {
    return {
      state: 'stale',
      title: 'Stale data',
      reason: 'The publication version changed while this report was loading, paging, or exporting. Previous values and export actions are withheld pending refresh.',
      hint: 'Refresh the report to load the latest snapshot.',
    };
  }
  if (isSignInFailure(error)) return { state: 'sign-in', title: 'Sign-in required' };
  if (status === 403 || code === 'Forbidden' || code === 'AccessDenied') {
    return { state: 'denied', title: 'Access denied' };
  }
  return {
    state: 'error',
    title: 'Could not load',
    reason: error.message
      ? `Invoice Timing could not be loaded or exported: ${noStop(error.message)}.`
      : 'Invoice Timing could not be loaded or exported.',
    hint: 'Change the scope and choose Show again, or retry.',
  };
}

// Typed value props for one timing cell. Days use the original published
// precision (signed); counts are whole integers. Missing values stay distinct
// from zero and say why when the row status is known.
export function timingValueProps(value, { kind = 'count', label, status, company, asOf } = {}) {
  const missing = value === null || value === undefined || value === '';
  if (missing) {
    const noData = status === 'no_data';
    if (kind === 'days') {
      return {
        value: null,
        role: 'quantity',
        state: noData ? 'no-activity' : 'null',
        reason: noData ? 'No measured date pairs; the median is not zero.' : 'No value was returned for this cell.',
        label,
        company,
        effectiveDates: asOf,
      };
    }
    return {
      value: null,
      role: 'count',
      state: noData ? 'no-activity' : 'null',
      reason: noData ? 'No value was published for this row; this is not zero.' : 'No value was returned for this cell.',
      label,
      company,
      effectiveDates: asOf,
    };
  }
  return {
    value: String(value),
    role: kind === 'days' ? 'quantity' : 'count',
    label,
    company,
    effectiveDates: asOf,
  };
}

// Day values keep their published scale (for example 0.0) unless the user
// explicitly asked for another quantity precision.
export function dayPreferences(preferences) {
  return { ...(preferences && typeof preferences === 'object' ? preferences : {}), decimalPlaces: 'original' };
}
