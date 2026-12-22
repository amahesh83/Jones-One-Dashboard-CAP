// Safe session-scoped persistence for the chosen dashboard scope.
//
// Only the harmless scope view is stored under `jod-scope-v1` in
// sessionStorage: selected company codes (or the explicit "all" choice),
// posting date bounds and the currency view. No company names, rows, amounts,
// tokens or other business data are stored. On startup the saved view is a
// draft only: it is applied after the freshly loaded authorised companies and
// access have been validated, and it never falls back to All companies.
//
// Pure helpers only (storage and data are passed in) so Node tests can import
// this file directly.

import { canonicalCompanyCodes, validIsoDate } from './contracts.js';

export const SCOPE_STORAGE_KEY = 'jod-scope-v1';

const COMPANY_CODE = /^[A-Z0-9]{1,4}$/;

function normalizedCodes(raw) {
  if (typeof raw !== 'string') return null;
  const text = raw.trim();
  if (text === '') return null;
  if (text.toLowerCase() === 'all') return 'all';
  const tokens = text.split(',').map((token) => token.trim().toUpperCase()).filter(Boolean);
  if (tokens.length === 0) return null;
  if (tokens.some((token) => token === 'ALL' || !COMPANY_CODE.test(token))) return null;
  const codes = [...new Set(tokens)].sort();
  return codes.join(',');
}

// Validate and canonicalize a view to the four approved keys. Returns null
// when the shape is not a valid scope view (half date range, invalid dates,
// invalid currency/company codes or no company choice).
export function normalizeScopeView(view) {
  if (!view || typeof view !== 'object' || Array.isArray(view)) return null;
  const companies = normalizedCodes(view.companies);
  if (!companies) return null;
  const from = typeof view.from === 'string' ? view.from.trim() : '';
  const to = typeof view.to === 'string' ? view.to.trim() : '';
  if ((from && !to) || (!from && to)) return null;
  if (from && to) {
    if (!validIsoDate(from) || !validIsoDate(to) || from > to) return null;
  }
  const currency = view.currency === 'document' ? 'document' : 'company';
  return { companies, from, to, currency };
}

// Distinguish "nothing saved" from "a saved value exists but is invalid".
// The shell uses this to clear malformed stored state and show its recovery
// notice instead of silently ignoring a corrupt entry.
export function inspectStoredScope(storage) {
  let raw;
  try {
    if (!storage || typeof storage.getItem !== 'function') return { present: false, view: null };
    raw = storage.getItem(SCOPE_STORAGE_KEY);
  } catch {
    return { present: false, view: null };
  }
  if (raw === null || raw === undefined) return { present: false, view: null };
  if (typeof raw !== 'string' || raw.trim() === '') return { present: true, view: null };
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { present: true, view: null };
    }
    // Read only the approved keys; any extra stored fields are ignored.
    return {
      present: true,
      view: normalizeScopeView({
        companies: parsed.companies,
        from: parsed.from,
        to: parsed.to,
        currency: parsed.currency,
      }),
    };
  } catch {
    return { present: true, view: null };
  }
}

export function readStoredScope(storage) {
  return inspectStoredScope(storage).view;
}

export function writeStoredScope(storage, view) {
  const normalized = normalizeScopeView(view);
  if (!normalized) return false;
  try {
    if (!storage || typeof storage.setItem !== 'function') return false;
    // Rebuild the object so only the approved harmless keys are ever written.
    storage.setItem(SCOPE_STORAGE_KEY, JSON.stringify({
      companies: normalized.companies,
      from: normalized.from,
      to: normalized.to,
      currency: normalized.currency,
    }));
    return true;
  } catch {
    return false;
  }
}

export function clearStoredScope(storage) {
  try {
    if (storage && typeof storage.removeItem === 'function') {
      storage.removeItem(SCOPE_STORAGE_KEY);
      return true;
    }
  } catch {
    // Storage may be blocked; the caller still withholds the stale scope.
  }
  return false;
}

// Revalidate an already-applied view against the currently authorised company
// list (for example after access changes or a retry). Returns '' while the
// view still fits access, or the same reason codes as validateStoredScope.
// An explicit saved/restored selection never becomes "all" here.
export function scopeAccessError(view, { authorizedCodes = [] } = {}) {
  const normalized = normalizeScopeView(view);
  if (!normalized) return 'invalid';
  const available = new Set(canonicalCompanyCodes(authorizedCodes));
  if (normalized.companies === 'all') {
    return available.size === 0 ? 'no-companies' : '';
  }
  return normalized.companies.split(',').some((code) => !available.has(code)) ? 'revoked' : '';
}

// Validate a saved scope against freshly loaded authorised companies and
// access. A saved "all" choice is restored only when it was explicitly saved
// and access is confirmed; an explicit selection with a revoked/unavailable
// code fails and is never rewritten to All companies.
export function validateStoredScope(saved, { authorizedCodes = [], roles } = {}) {
  const view = normalizeScopeView(saved);
  if (!view) return { ok: false, reason: 'invalid', view: null };
  if (!Array.isArray(roles) || roles.length === 0) {
    return { ok: false, reason: 'access', view: null };
  }
  const available = new Set(canonicalCompanyCodes(authorizedCodes));
  if (view.companies === 'all') {
    if (available.size === 0) return { ok: false, reason: 'no-companies', view: null };
    return { ok: true, view };
  }
  const wanted = view.companies.split(',');
  if (available.size === 0 || wanted.some((code) => !available.has(code))) {
    return { ok: false, reason: 'revoked', view: null };
  }
  return { ok: true, view };
}
