// Calls to the service, shared by the screen's pages.
// Reads stay relative to the same origin; nothing here holds credentials or
// retries a protected write. Pass { signal } to cancel superseded reads and
// optionally { timeout } (milliseconds) to bound a slow read.
//
// Every request goes through the shared OData guard so an HTML login page,
// malformed JSON, 401, 403, 5xx or timeout is reported as a typed, concise
// error rather than a raw SyntaxError or a blank panel. Successful JSON and
// downloads (CSV/XLSX) are returned unchanged.
import { isSafeServiceMessage } from './service-state.js';
import {
  API_ERROR_KINDS,
  API_ERROR_MESSAGES,
  baseFetchFor,
  createApiError,
  errorForHtmlText,
  errorFromResponse,
  looksLikeHtml,
  metadataFromResponse,
  odataFetch,
  parseJsonText,
} from './request-guard.js';

async function readTextQuietly(response) {
  try {
    if (response && typeof response.text === 'function') return await response.text();
  } catch {
    // Body unreadable; safe diagnostics only.
  }
  return '';
}

function rebuildResponse(response, text, meta) {
  const ResponseCtor = globalThis.Response;
  if (typeof ResponseCtor !== 'function') return response;
  try {
    const headers = typeof globalThis.Headers === 'function'
      ? new globalThis.Headers(response.headers)
      : response.headers;
    const body = meta.status === 204 || meta.status === 205 || meta.status === 304 ? null : text;
    return new ResponseCtor(body, {
      status: meta.status,
      statusText: response.statusText ?? '',
      headers,
    });
  } catch {
    return response;
  }
}

// Validate a successful OData response before returning it. JSON is checked so
// malformed JSON and mislabeled HTML login pages are classified; HTML pages
// fail before any download can be saved; CSV/XLSX/binary bodies stream through
// untouched.
async function inspectOkResponse(response) {
  const meta = metadataFromResponse(response);
  const contentType = (meta.contentType ?? '').toLowerCase();
  if (contentType.includes('html')) {
    const text = await readTextQuietly(response);
    throw errorForHtmlText(text, meta);
  }
  if (contentType.includes('json')) {
    const text = await readTextQuietly(response);
    parseJsonText(text, meta);
    return rebuildResponse(response, text, meta);
  }
  if (contentType === '' || contentType.startsWith('text/plain')) {
    const text = await readTextQuietly(response);
    if (looksLikeHtml(text)) throw errorForHtmlText(text, meta);
    const trimmed = text.trim();
    if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
      parseJsonText(trimmed, meta);
    }
    return rebuildResponse(response, text, meta);
  }
  return response;
}

export async function request(url, options = {}) {
  const response = await odataFetch(url, options, baseFetchFor(globalThis), globalThis.location);
  if (!response.ok) throw await errorFromResponse(response);
  return inspectOkResponse(response);
}

export async function json(url, options = {}) {
  const response = await odataFetch(url, options, baseFetchFor(globalThis), globalThis.location);
  if (!response.ok) throw await errorFromResponse(response);
  const meta = metadataFromResponse(response);
  const text = await readTextQuietly(response);
  return parseJsonText(text, meta);
}

function withOptionalTimeout(init, options) {
  if (!options || !Object.hasOwn(options, 'timeout')) return init;
  return { ...init, timeout: options.timeout };
}

async function refusalReason(response) {
  try {
    const message = (await response.json())?.error?.message;
    return isSafeServiceMessage(message) ? message.trim() : '';
  } catch {
    return '';
  }
}

// Fetch a same-origin CSRF token before calling a protected OData action.
export async function actionWithCsrf(serviceUrl, actionUrl, payload, options = {}) {
  const baseFetch = baseFetchFor(globalThis);
  const tokenResponse = await odataFetch(serviceUrl, withOptionalTimeout({
    method: 'GET',
    credentials: 'same-origin',
    headers: { 'X-CSRF-Token': 'Fetch' },
    signal: options.signal,
  }, options), baseFetch, globalThis.location);
  if (!tokenResponse.ok) throw await errorFromResponse(tokenResponse);
  const token = tokenResponse.headers.get('x-csrf-token');
  if (!token) {
    const meta = metadataFromResponse(tokenResponse);
    const contentType = (meta.contentType ?? '').toLowerCase();
    if (contentType.includes('html') || contentType.includes('json')
      || contentType === '' || contentType.startsWith('text/')) {
      const bodyText = await readTextQuietly(tokenResponse);
      if (looksLikeHtml(bodyText)) throw errorForHtmlText(bodyText, meta);
      if (contentType.includes('json')) parseJsonText(bodyText, meta);
      else if (bodyText.trim().startsWith('{') || bodyText.trim().startsWith('[')) {
        parseJsonText(bodyText.trim(), meta);
      }
    }
    throw createApiError(API_ERROR_MESSAGES.missingCsrf, {
      ...meta,
      kind: API_ERROR_KINDS.REQUEST_FAILED,
      code: 'MISSING_CSRF_TOKEN',
      retryable: false,
      requiresSignIn: false,
    });
  }

  const response = await odataFetch(actionUrl, withOptionalTimeout({
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': token },
    body: JSON.stringify(payload),
    signal: options.signal,
  }, options), baseFetch, globalThis.location);
  if (!response.ok) {
    // Reads never show a refusal body. An action can ask for the rule that
    // stopped it (AUD-33); it travels beside the fixed access message.
    const reason = options.keepRefusalReason && response.status >= 400 && response.status < 500
      ? await refusalReason(response.clone()) : '';
    throw Object.assign(await errorFromResponse(response), reason ? { refusalReason: reason } : {});
  }
  return response;
}

// An OData string literal, safe inside a URL.
export const text = (value) => `'${encodeURIComponent(String(value).replaceAll("'", "''"))}'`;

// The date range as function parameters; none when no range was chosen.
// Both bounds or neither: a half range is never sent.
export const dated = (view, { dateFrom = 'date_from', dateTo = 'date_to' } = {}) =>
  (view?.from && view?.to ? `,${dateFrom}=${encodeURIComponent(view.from)},${dateTo}=${encodeURIComponent(view.to)}` : '');

// The version pin parameter for dependent reads and exports; empty when unpinned.
export const versioned = (version) => (version === undefined || version === null || version === ''
  ? '' : `expected_version=${encodeURIComponent(String(version))}`);

// One request gate per view/panel: starting a new read aborts the previous one
// and returns a monotonically increasing token, so a slow old response can be
// discarded (isCurrent) even if the browser could not abort it.
export function createRequestGate() {
  let current = 0;
  let controller = null;
  return {
    begin() {
      controller?.abort();
      controller = new globalThis.AbortController();
      current += 1;
      return { token: current, signal: controller.signal };
    },
    isCurrent(token) {
      return token === current;
    },
    cancel() {
      controller?.abort();
      controller = null;
      current += 1;
    },
    current() {
      return current;
    },
  };
}

// Saves a response as a file. An HTML response (such as a login redirect page)
// surfaces a typed error instead of being saved as a CSV/XLSX file.
export async function save(response, filename) {
  if (!response || response.ok === false) {
    if (response && typeof response.status === 'number' && response.status !== 0) {
      throw await errorFromResponse(response);
    }
    throw createApiError(API_ERROR_MESSAGES.serviceError, {
      kind: API_ERROR_KINDS.SERVICE_ERROR,
      code: 'SERVICE_ERROR',
      retryable: true,
      requiresSignIn: false,
    });
  }
  const meta = metadataFromResponse(response);
  const contentType = (meta.contentType ?? '').toLowerCase();
  if (contentType.includes('html')) {
    const text = await readTextQuietly(response);
    throw errorForHtmlText(text, meta);
  }
  const link = document.createElement('a');
  link.href = URL.createObjectURL(await response.blob());
  link.download = filename;
  link.click();
  URL.revokeObjectURL(link.href);
}
