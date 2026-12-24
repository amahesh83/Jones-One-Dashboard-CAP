// Supplier-class panel local date narrowing, request URL and error shape
// helpers. Pure functions only (no React and no browser globals) so Node unit
// tests can import them.
//
// Local narrowing is presentation-level only: it narrows the supplierSpend
// request inside the panel/report and is always intersected with the shell's
// applied posting-date range. It never widens the request, never changes the
// dashboard scope and only sends the authorised supplierSpend parameters
// (companies, date_from, date_to, expected_version).
import { dated, text } from './api.js';
import { datedText } from './date-format.js';

const DATE_PATTERN = /^(\d{4})-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;

function isLeapYear(year) {
  return year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
}

// Strict calendar date in YYYY-MM-DD form; anything else is ignored rather than
// sent to the service.
export function validIsoDate(value) {
  if (typeof value !== 'string') return false;
  const match = DATE_PATTERN.exec(value);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const days = [31, isLeapYear(year) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  return day <= days[month - 1];
}

export function normalizeDate(value) {
  return validIsoDate(value) ? value : '';
}

// Resolve the dates the supplier-class breakdown may read. The shell's global
// range is applied only when it is a complete pair (the same rule as dated()).
// A local range is intersected with it, so the effective range can never be
// wider than the global filter. A disjoint local range is invalid.
export function supplierWindow(view, localRange) {
  const globalFrom = normalizeDate(view?.from);
  const globalTo = normalizeDate(view?.to);
  const globalActive = Boolean(globalFrom && globalTo);
  const baseFrom = globalActive ? globalFrom : '';
  const baseTo = globalActive ? globalTo : '';
  if (!localRange) {
    return { from: baseFrom, to: baseTo, narrowed: false, valid: true, globalActive, error: '' };
  }
  const localFrom = normalizeDate(localRange.from);
  const localTo = normalizeDate(localRange.to);
  if (!localFrom || !localTo) {
    return { from: baseFrom, to: baseTo, narrowed: false, valid: false, globalActive, error: 'missing' };
  }
  if (localFrom > localTo) {
    return { from: baseFrom, to: baseTo, narrowed: false, valid: false, globalActive, error: 'reversed' };
  }
  const from = globalActive && localFrom < globalFrom ? globalFrom : localFrom;
  const to = globalActive && localTo > globalTo ? globalTo : localTo;
  if (from > to) {
    return { from: baseFrom, to: baseTo, narrowed: false, valid: false, globalActive, error: 'outside-global' };
  }
  return { from, to, narrowed: true, valid: true, globalActive, error: '' };
}

export function supplierWindowError(code, view) {
  if (code === 'missing') return 'Choose both a supplier-class from date and a to date.';
  if (code === 'reversed') return 'The supplier-class from date must be on or before the to date.';
  if (code === 'outside-global') {
    const globalFrom = normalizeDate(view?.from);
    const globalTo = normalizeDate(view?.to);
    if (globalFrom && globalTo) {
      return `These supplier-class dates are outside the selected posting-date range ${datedText(globalFrom)} to ${datedText(globalTo)}. The dashboard date scope is not widened.`;
    }
  }
  return 'Choose a valid supplier-class date range within the selected posting dates.';
}

// The existing authorised supplierSpend read, pinned to the summary version.
export function supplierSpendUrl(companies, windowRange, version, service = 'odata/v4/invoiced/') {
  const range = windowRange && windowRange.from && windowRange.to
    ? { from: windowRange.from, to: windowRange.to }
    : {};
  return `${service}supplierSpend(companies=${text(companies)}${dated(range)},expected_version=${version})`;
}

// Defensive extraction across the current request-layer error shapes
// ({status, code}, {statusCode}, nested body/response errors) so the panel can
// tell TooManyRows, unpublished and version-changed apart without echoing raw
// server or parse text.
function numericStatus(value) {
  const number = Number(value);
  return Number.isInteger(number) && number >= 100 && number <= 599 ? number : null;
}

function errorStatus(failure) {
  return [
    failure?.status,
    failure?.statusCode,
    failure?.response?.status,
    failure?.response?.statusCode,
    failure?.body?.status,
  ].map(numericStatus).find((value) => value !== null) ?? null;
}

function errorCode(failure) {
  const candidates = [
    failure?.code,
    failure?.error?.code,
    failure?.body?.error?.code,
    failure?.data?.error?.code,
    failure?.response?.code,
  ];
  for (const candidate of candidates) {
    if (typeof candidate === 'string' && candidate.trim()) return candidate.trim();
    if (typeof candidate === 'number' && Number.isInteger(candidate)) return String(candidate);
  }
  return null;
}

function rawErrorMessage(failure) {
  if (typeof failure === 'string') return failure.trim();
  for (const source of [failure, failure?.error, failure?.body?.error, failure?.data?.error]) {
    if (typeof source === 'string' && source.trim()) return source.trim();
    if (source && typeof source.message === 'string' && source.message.trim()) return source.message.trim();
  }
  return '';
}

export function safeSupplierErrorMessage(failure) {
  const raw = rawErrorMessage(failure);
  if (!raw || raw.length > 200 || /^[{[]/.test(raw) || /<\/?[a-z][\s\S]*>/i.test(raw)) {
    return 'The service could not complete this request.';
  }
  return raw;
}

export function classifySupplierSpendError(failure) {
  const status = errorStatus(failure);
  const code = errorCode(failure);
  const message = safeSupplierErrorMessage(failure);
  if (code === 'VersionChanged' || status === 409) return { kind: 'version-changed', status, code, message };
  if (code === 'SourceNotPublished' || status === 424) return { kind: 'unpublished', status, code, message };
  if (code === 'TooManyRows' || status === 422) return { kind: 'too-many-rows', status, code, message };
  return { kind: 'error', status, code, message };
}
