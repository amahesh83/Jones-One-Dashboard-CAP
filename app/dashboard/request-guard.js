// Shared request guard for same-origin OData calls.
//
// The App Router answers an expired XSUAA session with a 200 text/html login
// redirect page instead of JSON. Pages that call fetch() directly then fail
// with a raw JSON SyntaxError ("Unexpected token '<'") or blank panels. This
// module classifies responses and failures without reading business data into
// errors:
//   - 401 or a confirmed 2xx HTML login/SSO redirect page -> unauthenticated
//     (requires sign-in; retry will not help until the session is renewed)
//   - other 2xx HTML -> invalid-response (retryable, no sign-in prompt)
//   - malformed JSON -> invalid-json (retryable, no sign-in prompt)
//   - 403 -> access-denied (no sign-in prompt)
//   - 5xx -> service-error (retryable)
//   - timeout -> timeout (retryable; caller aborts stay AbortError)
// It never stores response bodies, and only same-origin /odata/ or relative
// odata/ requests are intercepted, so downloads and other fetches are intact.
//
// Pure helpers plus a fetch wrapper; Node tests import this file directly.

import { EXPORT_BUSY_TEXT, isExportBusy } from './export-limits.js';
import { followExport, isExportCall } from './export-watch.js';

export const API_ERROR_MESSAGES = Object.freeze({
  sessionExpired: 'Your session has expired. Sign in again to reload this data.',
  webPage: 'The service returned a web page instead of data. Try again.',
  invalidJson: 'The service returned invalid data. Try again.',
  accessDenied: 'You do not have permission to view this data.',
  serviceError: 'The service is temporarily unavailable. Try again.',
  timeout: 'The service took too long to respond. Try again.',
  network: 'The service could not be reached. Check your connection and try again.',
  missingCsrf: 'The service did not return a CSRF token. No setting change was sent.',
});

export const API_ERROR_KINDS = Object.freeze({
  UNAUTHENTICATED: 'unauthenticated',
  INVALID_RESPONSE: 'invalid-response',
  INVALID_JSON: 'invalid-json',
  ACCESS_DENIED: 'access-denied',
  SERVICE_ERROR: 'service-error',
  TIMEOUT: 'timeout',
  NETWORK: 'network',
  REQUEST_FAILED: 'request-failed',
});

const LOGIN_HTML_MARKERS = [
  /fragmentAfterLogin/i,
  /locationAfterLogin/i,
  /\/oauth\/authorize/i,
  /\bauthentication\./i,
  /\b(?:xsuaa|uaa)[./-](?:login|auth)/i,
  /location(?:\.href|\.assign|\.replace)?\s*(?:=|\(|\s)\s*['"][^'"]*(?:login|oauth|authorize)[^'"]*['"]/i,
  /<meta[^>]+http-equiv\s*=\s*["']?refresh[^>]+(?:login|oauth|authorize)/i,
];

export function looksLikeHtml(text) {
  if (typeof text !== 'string' || text.trim() === '') return false;
  const start = text.slice(0, 2048).trimStart().toLowerCase();
  return start.startsWith('<!doctype html')
    || start.startsWith('<html')
    || start.startsWith('<head')
    || start.startsWith('<body')
    || start.startsWith('<script')
    || /<html[\s>]/.test(start)
    || /<!doctype\s+html/.test(start);
}

// Confirmed login/SSO redirect markers inside an HTML body. A plain proxy or
// error page without these markers is not treated as expired authentication.
export function isLoginHtml(text) {
  if (!looksLikeHtml(text)) return false;
  return LOGIN_HTML_MARKERS.some((pattern) => pattern.test(text));
}

const ABSOLUTE_URL = /^https?:\/\//i;

// Only same-origin OData paths are guarded: `/odata/...` or relative
// `odata/...`. Static assets, other API calls and cross-origin URLs pass
// through untouched.
export function isODataRequest(input, locationLike = globalThis.location) {
  let raw = '';
  if (typeof input === 'string') raw = input;
  else if (input && typeof input === 'object' && typeof input.url === 'string') raw = input.url;
  else if (input !== undefined && input !== null) raw = String(input);
  if (raw === '') return false;
  if (raw.startsWith('odata/')) return true;
  if (raw.startsWith('/odata/')) return true;
  if (!ABSOLUTE_URL.test(raw)) return false;
  if (!locationLike || typeof locationLike.origin !== 'string') return false;
  try {
    const url = new URL(raw, locationLike.href ?? locationLike.origin);
    return url.origin === locationLike.origin && url.pathname.startsWith('/odata/');
  } catch {
    return false;
  }
}

function headerValue(headers, name) {
  if (!headers) return null;
  if (typeof headers.get === 'function') {
    try {
      const value = headers.get(name);
      return typeof value === 'string' && value.trim() !== '' ? value.trim() : null;
    } catch {
      return null;
    }
  }
  if (typeof headers === 'object') {
    for (const key of Object.keys(headers)) {
      if (key.toLowerCase() === name) {
        const value = headers[key];
        return typeof value === 'string' && value.trim() !== '' ? value.trim() : null;
      }
    }
  }
  return null;
}

// Safe diagnostics only: status, content type and correlation ID. Never body.
export function metadataFromResponse(response) {
  const headers = response?.headers;
  const contentType = headerValue(headers, 'content-type');
  const correlationId = headerValue(headers, 'x-correlation-id')
    ?? headerValue(headers, 'x-request-id')
    ?? headerValue(headers, 'x-ms-correlation-id')
    ?? headerValue(headers, 'sap-correlation-id');
  return {
    status: typeof response?.status === 'number' ? response.status : undefined,
    contentType: contentType ?? null,
    correlationId: correlationId ?? null,
  };
}

export function createApiError(message, meta = {}) {
  const error = new Error(message);
  error.name = 'ApiError';
  error.kind = meta.kind ?? API_ERROR_KINDS.REQUEST_FAILED;
  if (meta.status !== undefined) error.status = meta.status;
  if (meta.code !== undefined) error.code = meta.code;
  // AUD-18: the chosen companies a "not published" refusal proves to have no invoices.
  if (meta.noActivity !== undefined) error.noActivity = meta.noActivity;
  error.retryable = Boolean(meta.retryable);
  error.requiresSignIn = Boolean(meta.requiresSignIn);
  error.correlationId = meta.correlationId ?? null;
  error.contentType = meta.contentType ?? null;
  return error;
}

const authListeners = new Set();

export function subscribeAuthRequired(listener) {
  if (typeof listener !== 'function') return () => {};
  authListeners.add(listener);
  return () => authListeners.delete(listener);
}

export function notifyAuthRequired(detail = {}) {
  const event = Object.freeze({
    kind: API_ERROR_KINDS.UNAUTHENTICATED,
    status: typeof detail.status === 'number' ? detail.status : null,
    correlationId: detail.correlationId ?? null,
  });
  for (const listener of [...authListeners]) {
    try {
      listener(event);
    } catch {
      // A shell listener must never break the request that reported the expiry.
    }
  }
}

const authNotifiedResponses = new WeakSet();

function markAuthNotified(response) {
  if (response && typeof response === 'object') authNotifiedResponses.add(response);
}

function wasAuthNotified(response) {
  return Boolean(response && typeof response === 'object' && authNotifiedResponses.has(response));
}

function unauthenticatedError(meta = {}, notify = true) {
  if (notify) notifyAuthRequired({ status: meta.status, correlationId: meta.correlationId });
  return createApiError(API_ERROR_MESSAGES.sessionExpired, {
    ...meta,
    kind: API_ERROR_KINDS.UNAUTHENTICATED,
    code: 'UNAUTHENTICATED',
    retryable: false,
    requiresSignIn: true,
  });
}

function webPageError(meta = {}) {
  return createApiError(API_ERROR_MESSAGES.webPage, {
    ...meta,
    kind: API_ERROR_KINDS.INVALID_RESPONSE,
    code: 'HTML_RESPONSE',
    retryable: true,
    requiresSignIn: false,
  });
}

// An HTML body: confirmed login/SSO markers mean expired session, anything
// else is a non-authentication invalid response.
export function errorForHtmlText(text, meta = {}) {
  return isLoginHtml(text) ? unauthenticatedError(meta) : webPageError(meta);
}

export function parseJsonText(text, meta = {}) {
  if (looksLikeHtml(text)) throw errorForHtmlText(text, meta);
  try {
    return JSON.parse(text);
  } catch {
    throw createApiError(API_ERROR_MESSAGES.invalidJson, {
      ...meta,
      kind: API_ERROR_KINDS.INVALID_JSON,
      code: 'INVALID_JSON',
      retryable: true,
      requiresSignIn: false,
    });
  }
}

async function readTextQuietly(response) {
  try {
    if (response && typeof response.text === 'function') return await response.text();
  } catch {
    // Body unreadable (already consumed or aborted); safe diagnostics only.
  }
  return '';
}

async function readJsonQuietly(response) {
  const text = await readTextQuietly(response);
  if (text.trim() === '') return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

// Classify a non-OK OData response. Structured OData error messages are kept
// only for non-auth, non-5xx statuses where existing screens depend on them
// (for example VersionChanged / SourceNotPublished); auth, 403 and 5xx use
// fixed concise wording and never echo a response body.
export async function errorFromResponse(response) {
  const meta = metadataFromResponse(response);
  const status = meta.status;

  if (status === 401) {
    return unauthenticatedError(meta, !wasAuthNotified(response));
  }
  if (status === 403) {
    const body = await readJsonQuietly(response);
    const serverCode = typeof body?.error?.code === 'string' && body.error.code.trim() !== ''
      ? body.error.code.trim() : undefined;
    return createApiError(API_ERROR_MESSAGES.accessDenied, {
      ...meta,
      kind: API_ERROR_KINDS.ACCESS_DENIED,
      code: serverCode ?? 'ACCESS_DENIED',
      retryable: false,
      requiresSignIn: false,
    });
  }
  if (typeof status === 'number' && status >= 500) {
    return createApiError(API_ERROR_MESSAGES.serviceError, {
      ...meta,
      kind: API_ERROR_KINDS.SERVICE_ERROR,
      code: 'SERVICE_ERROR',
      retryable: true,
      requiresSignIn: false,
    });
  }

  const text = await readTextQuietly(response);
  if (looksLikeHtml(text)) {
    return errorForHtmlText(text, meta);
  }
  let body = null;
  if (text) {
    try {
      body = JSON.parse(text);
    } catch {
      body = null;
    }
  }
  const serverMessage = typeof body?.error?.message === 'string' ? body.error.message.trim() : '';
  const serverCode = typeof body?.error?.code === 'string' && body.error.code.trim() !== ''
    ? body.error.code.trim() : undefined;
  return createApiError(serverMessage || `Request failed (${status})`, {
    ...meta,
    noActivity: body?.error?.['@jod.no_activity'],
    kind: API_ERROR_KINDS.REQUEST_FAILED,
    code: serverCode,
    retryable: status === 408 || status === 429,
    requiresSignIn: false,
  });
}

// Keep direct fetch callers safe on decoded JSON: malformed JSON and an HTML
// body served under a JSON content type become typed errors instead of raw
// "Unexpected token '<'" SyntaxErrors when a caller awaits response.json().
function wrapResponseJson(response, meta) {
  if (!response || typeof response.text !== 'function') return response;
  try {
    Object.defineProperty(response, 'json', {
      configurable: true,
      value: async function guardedJson() {
        const text = await response.text();
        return parseJsonText(text, meta);
      },
    });
  } catch {
    // Some response implementations may not allow overriding json; callers
    // still get the shared classification through request/json.
  }
  return response;
}

function networkError(meta = {}) {
  return createApiError(API_ERROR_MESSAGES.network, {
    ...meta,
    kind: API_ERROR_KINDS.NETWORK,
    code: 'NETWORK',
    retryable: true,
    requiresSignIn: false,
  });
}

function timeoutError(meta = {}) {
  return createApiError(API_ERROR_MESSAGES.timeout, {
    ...meta,
    kind: API_ERROR_KINDS.TIMEOUT,
    code: 'TIMEOUT',
    retryable: true,
    requiresSignIn: false,
  });
}

const readListeners = new Set();

// Tells a listener about every JSON answer read through the guard, so a line that
// describes the figures on screen can follow them. The listener gets the address
// and a promise of the body; the caller still reads its own response.
export function subscribeODataReads(listener) {
  readListeners.add(listener);
  return () => { readListeners.delete(listener); };
}

function notifyRead(input, response) {
  if (!readListeners.size || typeof response.clone !== 'function') return;
  const url = typeof input === 'string' ? input : String(input?.url ?? input);
  const body = response.clone().json().catch(() => null);
  for (const listener of [...readListeners]) {
    try {
      listener(url, body);
    } catch {
      // A listener must never break the report's own request.
    }
  }
}

// AUD-75: the App Router starts a sign-in for any request without a session, and each start replaces the
// sign-in cookie, so a data read made while a sign-in page was open made that sign-in fail. This header
// marks a read as a background request: the router answers 401 and starts nothing.
function asBackground(headers) {
  if (!headers || Object.getPrototypeOf(headers) === Object.prototype) return { ...headers, 'X-Requested-With': 'XMLHttpRequest' };
  const copy = new globalThis.Headers(headers);
  copy.set('X-Requested-With', 'XMLHttpRequest');
  return copy;
}

// Guard one same-origin OData fetch. Non-OData requests are passed to the base
// fetch untouched (options, signal, streaming response). Caller AbortSignal
// cancellations are rethrown as AbortError; only an optional numeric `timeout`
// option produces a timeout classification.
// AUD-74: an export is followed from its request to the last byte of its file, so that a failure is not lost
// with the report that asked for it.
async function watchedExport(input, send) {
  const following = followExport();
  const failed = async (error) => {
    // A cancelled export says nothing, and an expired session has its own banner.
    if (error?.name === 'AbortError' || error?.requiresSignIn) following.stop();
    else following.failed(isExportBusy(error) ? EXPORT_BUSY_TEXT : error?.message || API_ERROR_MESSAGES.network);
  };
  let response;
  try {
    response = await send();
  } catch (error) {
    await failed(error);
    throw error;
  }
  // A refusal is read from a copy, so the report can still read its own.
  if (response.status === 401 || (!response.ok && typeof response.clone !== 'function')) following.stop();
  else if (!response.ok) void errorFromResponse(response.clone()).then(failed);
  else if (typeof response.blob === 'function') {
    const blob = response.blob.bind(response);
    Object.defineProperty(response, 'blob', {
      configurable: true,
      value: () => blob().then((file) => { following.stop(); return file; }, async (error) => { await failed(error); throw error; }),
    });
  }
  return response;
}

export async function odataFetch(input, init, baseFetch = globalThis.fetch, locationLike = globalThis.location) {
  if (typeof baseFetch !== 'function') throw new TypeError('fetch is not available');
  if (!isODataRequest(input, locationLike)) return baseFetch(input, init);
  const url = typeof input === 'string' ? input : String(input?.url ?? input);
  if (!isExportCall(url)) return guardedFetch(input, init, baseFetch);
  return watchedExport(input, () => guardedFetch(input, init, baseFetch));
}

async function guardedFetch(input, init, baseFetch) {

  const timeoutSupported = init && typeof init === 'object' && Object.hasOwn(init, 'timeout');
  let timeout = 0;
  let fetchInit = init;
  if (timeoutSupported) {
    const { timeout: rawTimeout, ...rest } = init;
    fetchInit = rest;
    const number = Number(rawTimeout);
    if (Number.isFinite(number) && number > 0) timeout = number;
  }
  fetchInit = { ...fetchInit, headers: asBackground(fetchInit?.headers ?? input?.headers) };
  const callerSignal = fetchInit?.signal
    ?? (typeof globalThis.Request !== 'undefined' && input instanceof globalThis.Request ? input.signal : undefined);

  let response;
  if (timeout > 0) {
    const controller = new globalThis.AbortController();
    let timedOut = false;
    const timeoutFailure = timeoutError();
    let rejectTimeout;
    const timeoutPromise = new Promise((_resolve, reject) => { rejectTimeout = reject; });
    const timer = globalThis.setTimeout(() => {
      timedOut = true;
      controller.abort();
      rejectTimeout(timeoutFailure);
    }, timeout);
    const onCallerAbort = () => controller.abort(callerSignal.reason);
    if (callerSignal) {
      if (callerSignal.aborted) controller.abort(callerSignal.reason);
      else callerSignal.addEventListener('abort', onCallerAbort, { once: true });
    }
    try {
      response = await Promise.race([baseFetch(input, { ...fetchInit, signal: controller.signal }), timeoutPromise]);
    } catch (failure) {
      if (timedOut) throw timeoutFailure;
      if (callerSignal?.aborted || failure?.name === 'AbortError') throw failure;
      if (failure instanceof TypeError) throw networkError();
      throw failure;
    } finally {
      globalThis.clearTimeout(timer);
      callerSignal?.removeEventListener?.('abort', onCallerAbort);
    }
  } else {
    try {
      response = await baseFetch(input, fetchInit);
    } catch (failure) {
      if (callerSignal?.aborted || failure?.name === 'AbortError') throw failure;
      if (failure instanceof TypeError) throw networkError();
      throw failure;
    }
  }

  const meta = metadataFromResponse(response);
  if (response.status === 401) {
    notifyAuthRequired({ status: 401, correlationId: meta.correlationId });
    markAuthNotified(response);
    return response;
  }
  const contentType = (meta.contentType ?? '').toLowerCase();
  if (response.ok && contentType.includes('html')) {
    const text = await readTextQuietly(response);
    throw errorForHtmlText(text, meta);
  }
  if (response.ok) {
    if (contentType.includes('json')) notifyRead(input, response);
    wrapResponseJson(response, meta);
  }
  return response;
}

const GUARD_MARK = Symbol.for('jod.requestGuard.installed');
const GUARD_UNGUARDED = Symbol.for('jod.requestGuard.base');
const GUARD_RESTORE = Symbol.for('jod.requestGuard.restore');

export function baseFetchFor(target = globalThis) {
  const current = target?.fetch;
  if (typeof current === 'function' && current[GUARD_MARK] && typeof current[GUARD_UNGUARDED] === 'function') {
    return current[GUARD_UNGUARDED];
  }
  return typeof current === 'function' ? current.bind(target) : current;
}

// Install the guard on the page's global fetch so direct fetch() callers in
// pages are protected too. Idempotent; returns a restore function.
export function installFetchGuard(target = globalThis) {
  if (!target || typeof target.fetch !== 'function') return () => {};
  if (target.fetch[GUARD_MARK]) return target.fetch[GUARD_RESTORE] ?? (() => {});
  const originalFetch = target.fetch;
  const baseFetch = originalFetch.bind(target);
  const guarded = (input, init) => odataFetch(input, init, baseFetch, target.location);
  guarded[GUARD_MARK] = true;
  guarded[GUARD_UNGUARDED] = baseFetch;
  const restore = () => {
    if (target.fetch === guarded) target.fetch = originalFetch;
  };
  guarded[GUARD_RESTORE] = restore;
  target.fetch = guarded;
  return restore;
}
