// Pure presentation helpers for the Invoiced report page. No React, DOM,
// fetch or money arithmetic: values stay exact canonical decimal strings and
// are formatted only through the shared report-values/number-format modules.

import { isSignInFailure } from '../../service-state.js';
import { datedText } from '../../date-format.js';
import { EUR_RATE_TYPES } from '../../eur-view.js';

// The extra fields a Home Group EUR month drill adds to the slice: the rate type and version the month came from.
// They are not part of the general slice vocabulary; this page reads them only to hold the drill to that view.
export function eurSliceExpectation(routeSlice) {
  if (typeof routeSlice !== 'string' || routeSlice === '') return null;
  const values = new Map();
  for (const pair of routeSlice.split(';')) {
    const at = pair.indexOf('=');
    if (at <= 0) continue;
    values.set(pair.slice(0, at), pair.slice(at + 1));
  }
  const rateType = values.get('rateType');
  const versionText = values.get('version');
  const version = /^[1-9]\d*$/.test(versionText ?? '') ? Number(versionText) : null;
  const expectedRateType = EUR_RATE_TYPES.includes(rateType) ? rateType : null;
  if (!expectedRateType && version === null) return null;
  return {
    ...(expectedRateType ? { rateType: expectedRateType } : {}),
    ...(version !== null ? { version } : {}),
  };
}

export const MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

export function monthLabel(month) {
  const match = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(month ?? '');
  if (!match) return month ?? '';
  return `${MONTH_NAMES[Number(match[2]) - 1]} ${match[1]}`;
}

export function basisLabel(basis) {
  if (basis === 'LOCAL') return 'Local';
  if (basis === 'DOCUMENT') return 'Document';
  return String(basis ?? 'Document');
}

export function isKnownOrigin(origin) {
  return origin === 'PO' || origin === 'NON_PO';
}

// An origin outside the server allow-list is never relabelled as PO or No PO.
export function originLabel(origin) {
  if (origin === 'PO') return 'PO';
  if (origin === 'NON_PO') return 'No PO';
  return 'Unresolved origin';
}

export function unresolvedOrigins(totals) {
  return (Array.isArray(totals) ? totals : [])
    .filter((item) => item && typeof item === 'object' && !isKnownOrigin(item.origin));
}

// Typed Lines columns: exact canonical decimal strings, explicit ISO, basis,
// company and effective posting date. IDs stay ungrouped text.
export function lineColumnsForBasis(basis, rowState = 'ready') {
  const state = rowState === 'partial' ? 'partial' : 'ready';
  const columns = [
    { key: 'company_code', label: 'Company' },
    { key: 'posting_date', label: 'Posted' },
    { key: 'document_key', label: 'Document' },
    { key: 'line_key', label: 'Line' },
    {
      key: 'net_document',
      label: 'Amount',
      amount: true,
      typed: {
        role: 'amount',
        valueField: 'net_document',
        isoField: 'currency_document',
        basis: 'DOCUMENT',
        companyField: 'company_code',
        datesField: 'posting_date',
        state,
      },
    },
    { key: 'currency_document', label: 'Currency' },
    {
      key: 'net_local',
      label: 'Local amount',
      amount: true,
      typed: {
        role: 'amount',
        valueField: 'net_local',
        isoField: 'currency_local',
        basis: 'LOCAL',
        companyField: 'company_code',
        datesField: 'posting_date',
        state,
      },
    },
    { key: 'currency_local', label: 'Local' },
  ];
  if (basis === 'DOCUMENT') {
    return columns.filter(({ key }) => key !== 'net_local' && key !== 'currency_local');
  }
  if (basis === 'LOCAL') {
    return columns.filter(({ key }) => key !== 'net_document' && key !== 'currency_document');
  }
  return columns;
}

// Server-side sort allow-list: only Lines fields, with the stable key as tie-break.
export function linesSortFor(columns) {
  return {
    allowed: columns.map(({ key }) => key),
    tieBreakers: ['company_code', 'posting_date', 'document_key', 'line_key'],
    defaultField: 'posting_date',
    defaultDirection: 'desc',
    fieldTypes: {
      posting_date: 'date',
      net_document: 'amount',
      net_local: 'amount',
      document_key: 'text',
      line_key: 'text',
    },
    labels: Object.fromEntries(columns.map(({ key, label }) => [key, label])),
  };
}

// One shared value state for the summary and its rows: partial coverage or
// any unpublished selected company keeps exact values and marks them partial.
export function cardValueState(card) {
  if (!card) return 'ready';
  const missing = Array.isArray(card.not_published) ? card.not_published.length : 0;
  return card.readiness === 'partial' || missing > 0 ? 'partial' : 'ready';
}

export function cardEffectiveDates(card, view) {
  if (view?.from && view?.to) return `${datedText(view.from)} to ${datedText(view.to)}`;
  if (card?.covered_from && card?.covered_to) return `${datedText(card.covered_from)} to ${datedText(card.covered_to)}`;
  if (card?.covered_from) return `from ${card.covered_from}`;
  if (card?.covered_to) return `to ${card.covered_to}`;
  return undefined;
}

// Readiness notice mapped onto the shared ReportStatePanel states. Partial
// keeps the published values visible; empty/no-activity never become zero.
export function readinessInfo(card, view) {
  if (!card) return null;
  const missing = [...new Set((Array.isArray(card.not_published) ? card.not_published : []).filter(Boolean))];
  const covered = card.covered_from && card.covered_to
    ? `${datedText(card.covered_from)} to ${datedText(card.covered_to)}`
    : null;
  const partial = card.readiness === 'partial' || missing.length > 0;
  if (partial) {
    const reasons = [];
    if (card.readiness === 'partial') {
      const asked = view?.from && view?.to ? `, and you asked for ${datedText(view.from)} to ${datedText(view.to)}` : '';
      reasons.push(`Data covers ${covered ?? 'the covered dates'}${asked}.`);
    }
    if (missing.length > 0) reasons.push(`Not published: ${missing.join(', ')}.`);
    reasons.push('The published totals cover the available companies and dates only.');
    return {
      state: 'partial',
      title: 'Partial data',
      reason: reasons.join(' '),
      effectiveDates: covered ?? undefined,
    };
  }
  if (card.readiness === 'wrong-period') {
    return {
      state: 'empty',
      title: 'No matching data',
      reason: `No data for these dates. The data covers ${covered ?? 'different dates'}.`,
    };
  }
  if (card.readiness === 'no-data') {
    return {
      state: 'no-activity',
      title: 'No activity recorded',
      reason: 'No invoices in this selection.',
    };
  }
  return null;
}

// Service failure mapped onto distinct shared states: unpublished, stale
// (version changed, values withheld), denied (no values/metadata), or error.
export function summaryErrorInfo(error) {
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
      reason: 'The data has changed since this view was loaded. Previous values are withheld pending refresh.',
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
    reason: error.message ? `Invoiced summary could not be loaded: ${error.message}` : 'Invoiced summary could not be loaded from the service.',
    hint: 'Change the scope and choose Show again, or retry.',
  };
}
