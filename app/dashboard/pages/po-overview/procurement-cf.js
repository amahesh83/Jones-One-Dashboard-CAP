// Company First helpers shared by the seven Procurement report pages.
// Owned inside the Procurement report folders (no shared shell or other lane
// files are edited). Pure functions only: no React, DOM or fetch, so Node
// tests can import this file directly.
//
// Rules applied here:
//  - Money and counts go through report-values.js (which uses number-format's
//    BigInt/string formatter). Nothing in this file uses Number/parseFloat on
//    money, and IDs stay verbatim text.
//  - Failure wording maps the existing service-state vocabulary onto the
//    shared ReportStatePanel states (unpublished, denied, version changed,
//    error) while keeping the existing page wording where tests and users
//    already rely on it.
//  - Ageing buckets are ordered (0-30, 31-60, 61-90, 91+, then any unknown /
//    other bucket last), never dropped and never renamed.
//  - Received events are labelled from their signed amount: a negative amount
//    is a reversal/credit movement, positive is a receipt movement and both
//    zero is a zero event. It is never called a payment.
import { resolveReportValue } from '../../report-values.js';
import {
  classifyServiceFailure,
  failureMessageFor,
  isUnpublishedFailure,
  isVersionChangedFailure,
  unpublishedEvidence,
} from '../../service-state.js';

export const UNPUBLISHED_HEADING = 'Not published for this selection';
export const UNPUBLISHED_REASON = 'Missing publication is not an empty result and does not mean zero.';

// Ordered ageing buckets. Known buckets keep their published label verbatim;
// anything else (including an explicit unknown bucket) sorts last.
const KNOWN_BUCKETS = ['0-30', '31-60', '61-90', '91+'];

export function bucketRank(bucket) {
  const text = typeof bucket === 'string' ? bucket.trim() : String(bucket ?? '');
  const known = KNOWN_BUCKETS.indexOf(text);
  if (known >= 0) return known;
  const range = /^(\d{1,4})-(\d{1,4})$/.exec(text);
  if (range) return 10 + Number(range[1]) / 100000 + Number(range[2]) / 100000000;
  const open = /^(\d{1,4})\+$/.exec(text);
  if (open) return 20 + Number(open[1]) / 10000;
  return 1000;
}

export function isKnownBucket(bucket) {
  return typeof bucket === 'string' && KNOWN_BUCKETS.includes(bucket.trim());
}

// Stable, exported ordering helper for bucket labels independent of input order.
export function orderBuckets(buckets) {
  return [...new Set(buckets.filter((value) => typeof value === 'string' && value !== ''))]
    .sort((left, right) => bucketRank(left) - bucketRank(right) || (left < right ? -1 : left > right ? 1 : 0));
}

// Sort group rows by their published bucket order (stable on the other keys).
export function sortRowsByBucket(rows) {
  const keyFields = ['company_code', 'basis', 'currency', 'category'];
  return [...(Array.isArray(rows) ? rows : [])].sort((left, right) => {
    const bucket = bucketRank(left.bucket) - bucketRank(right.bucket);
    if (bucket !== 0) return bucket;
    for (const field of keyFields) {
      const a = String(left[field] ?? '');
      const b = String(right[field] ?? '');
      if (a < b) return -1;
      if (a > b) return 1;
    }
    return 0;
  });
}

// Exact sum of canonical signed decimal strings as a canonical string at the
// given scale (default 6, the published precision of the ageing/commitment
// services). Used for the same-snapshot tie-out check in tests; never used to
// display a cross-currency or cross-basis total.
export function sumDecimalStrings(values, scale = 6) {
  let total = 0n;
  let valid = true;
  for (const value of Array.isArray(values) ? values : []) {
    const parsed = parseScaled(value, scale);
    if (parsed === null) {
      valid = false;
      continue;
    }
    total += parsed;
  }
  if (!valid) return null;
  return canonicalFromScaled(total, scale);
}

function parseScaled(value, scale) {
  if (typeof value !== 'string' && typeof value !== 'number') return null;
  const text = String(value).trim();
  const match = /^(-?)(\d+)(?:\.(\d+))?$/.exec(text);
  if (!match) return null;
  const fraction = match[3] ?? '';
  if (fraction.length > scale) {
    // Only exact trailing zeros beyond the declared scale are accepted.
    if (/[^0]/.test(fraction.slice(scale))) return null;
  }
  const padded = (fraction + '0'.repeat(scale)).slice(0, scale);
  const magnitude = BigInt(match[2]) * 10n ** BigInt(scale) + BigInt(padded || '0');
  return match[1] === '-' ? -magnitude : magnitude;
}

function canonicalFromScaled(total, scale) {
  const negative = total < 0n;
  const magnitude = negative ? -total : total;
  const factor = 10n ** BigInt(scale);
  const whole = magnitude / factor;
  const fraction = magnitude % factor;
  if (fraction === 0n) return `${negative ? '-' : ''}${whole}.${'0'.repeat(scale)}`;
  return `${negative ? '-' : ''}${whole}.${fraction.toString().padStart(scale, '0')}`;
}

// Group exact bucket amounts by company + basis + currency. Each entry keeps
// the rows' bucket labels and the exact signed sum; this is the tie-out grain
// shared with Open Commitment (never across currencies or bases).
export function ageingTotalsByScope(rows, scale = 6) {
  const groups = new Map();
  for (const row of Array.isArray(rows) ? rows : []) {
    if (!row || typeof row !== 'object') continue;
    const key = `${row.company_code ?? ''}|${row.basis ?? ''}|${row.currency ?? ''}`;
    const entry = groups.get(key) ?? {
      company_code: row.company_code ?? null,
      basis: row.basis ?? null,
      currency: row.currency ?? null,
      buckets: [],
      values: [],
    };
    entry.buckets.push(row.bucket ?? null);
    entry.values.push(row.open_commitment);
    groups.set(key, entry);
  }
  return [...groups.values()].map((entry) => ({
    company_code: entry.company_code,
    basis: entry.basis,
    currency: entry.currency,
    buckets: entry.buckets,
    total: sumDecimalStrings(entry.values, scale),
  }));
}

// Received event label from the published signed amounts. A receipt movement
// adds value; a reversal/credit subtracts (SHKZG=H in the rule sheet). The
// source has no separate movement-type column, so this is derived from sign
// only and never relabels a receipt as a payment.
export function receivedEventKind(row) {
  const amounts = [row?.amount_document, row?.amount_local]
    .filter((value) => value !== null && value !== undefined && value !== '')
    .map((value) => String(value).trim());
  if (amounts.length === 0) return { key: 'unknown', label: 'Event type not available' };
  const negative = amounts.some((value) => value.startsWith('-') && !/^-0*(?:\.0+)?$/.test(value));
  const nonZero = amounts.some((value) => !/^-?0*(?:\.0+)?$/.test(value));
  if (negative) return { key: 'reversal', label: 'Reversal / credit' };
  if (!nonZero) return { key: 'zero', label: 'Zero event' };
  return { key: 'movement', label: 'Receipt movement' };
}

// Map an existing service failure onto ReportStatePanel props with the exact
// page wording already used by the Procurement reports. Returns null for no
// failure. Denied keeps no metadata; unpublished carries the safe evidence
// code (never company, ISO, dates or values).
export function panelStateForFailure(failure, options = {}) {
  if (!failure) return null;
  const {
    subject = 'This report',
    versionMessage = '',
    fallback = '',
    retryLabel = 'Retry report',
    includeEvidence = true,
  } = options;
  const kind = classifyServiceFailure(failure);
  if (kind === 'sign-in') return { state: 'sign-in', title: 'Sign-in required' };
  if (kind === 'access-denied') {
    return { state: 'denied', title: 'Access denied' };
  }
  if (isUnpublishedFailure(failure)) {
    const evidence = includeEvidence ? unpublishedEvidence(failure) : '';
    return {
      state: 'unpublished',
      title: UNPUBLISHED_HEADING,
      reason: `${UNPUBLISHED_REASON}${evidence ? ` ${evidence}` : ''}`,
    };
  }
  if (isVersionChangedFailure(failure)) {
    return {
      state: 'error',
      title: 'Version changed',
      reason: versionMessage || 'The data version changed while this report was loading or exporting. Previous values are withheld.',
      retryLabel,
    };
  }
  return {
    state: 'error',
    title: 'Could not load',
    reason: fallback || `${failureMessageFor(failure, subject)}`,
    retryLabel,
  };
}

// Exact typed value helpers. Nullish stays null so the shared renderer shows
// "No value" instead of a zero placeholder; declared strings pass through
// unchanged (never Number/parseFloat).
export function typedMoney(value, { iso, company, basis, effectiveDates, label, state, reason, preferences } = {}) {
  const input = value === null || value === undefined ? value : (typeof value === 'string' ? value : String(value));
  return resolveReportValue(input, {
    role: 'amount',
    iso,
    company,
    basis,
    effectiveDates,
    label,
    state,
    reason,
    preferences,
  });
}

export function typedCount(value, { company, state, label, preferences } = {}) {
  const input = value === null || value === undefined ? value : (typeof value === 'string' ? value : String(value));
  return resolveReportValue(input, { role: 'count', company, state, label, preferences });
}

export function typedIdentifier(value, { label, preferences } = {}) {
  const input = value === null || value === undefined ? value : String(value);
  return resolveReportValue(input, { role: 'identifier', label, preferences });
}

// Display text for a chart bar / inline figure. Returns null for withheld
// values so callers can render the shared state word instead of a fake zero.
export function exactDisplay(value, options = {}) {
  const role = options.role ?? 'amount';
  const resolved = resolveReportValue(
    value === null || value === undefined ? value : (typeof value === 'string' ? value : String(value)),
    { ...options, role },
  );
  return resolved.ok ? resolved : null;
}

// Display count text for non-table summaries (counts are integers, never
// grouped as identifiers). A missing count returns "Not available", a
// published zero returns "0".
// Convert a decimal string serialized in scientific notation (for example a
// published Decimal such as 1E-7 or 1E+50) to the equivalent plain canonical
// decimal string using string operations only. Canonical inputs are returned
// unchanged; exponents too large to expand safely remain unchanged so the
// shared renderer reports them as invalid instead of risking a huge string.
export function canonicalDecimalText(value) {
  if (typeof value !== 'string') return value;
  const text = value.trim();
  const match = /^(-?)(\d+)(?:\.(\d+))?[eE]([+-]?\d+)$/.exec(text);
  if (!match) return value;
  const exponent = Number(match[4]) - (match[3]?.length ?? 0);
  if (!Number.isInteger(exponent) || Math.abs(exponent) > 1000) return value;
  const digits = `${match[2]}${match[3] ?? ''}`;
  let plain;
  if (exponent >= 0) {
    plain = `${digits}${'0'.repeat(exponent)}`;
  } else {
    const point = digits.length + exponent;
    plain = point > 0
      ? `${digits.slice(0, point)}.${digits.slice(point)}`
      : `0.${'0'.repeat(-point)}${digits}`;
  }
  plain = plain.replace(/^0+(?=\d)/, '');
  if (plain.includes('.')) plain = plain.replace(/\.?0+$/, '');
  if (plain === '' || plain === '-') plain = '0';
  return `${match[1] === '-' ? '-' : ''}${plain}`;
}

export function countText(value) {
  if (value === null || value === undefined) return 'Not available';
  const resolved = resolveReportValue(typeof value === 'string' ? value : String(value), { role: 'count' });
  return resolved.ok ? resolved.display : resolved.stateWord;
}

export function moneyText(value, iso, extra = {}) {
  if (iso === null || iso === undefined || iso === '') return 'Not available';
  const resolved = typedMoney(value, { iso, ...extra });
  return resolved.ok ? resolved.display : resolved.stateWord;
}

// Validate a route `company=` slice against the applied company scope. An
// explicit scope only accepts a company already selected there (never widen or
// show a misleading chip for a stale/out-of-scope code); an all-authorised
// scope accepts the pattern-valid code and the service rechecks access.
export function scopedRouteCompany(company, companies) {
  if (typeof company !== 'string' || !/^[A-Z0-9]{1,4}$/.test(company)) return null;
  if (companies === 'all') return company;
  const selected = String(companies ?? '').split(',').map((value) => value.trim()).filter(Boolean);
  return selected.includes(company) ? company : null;
}
