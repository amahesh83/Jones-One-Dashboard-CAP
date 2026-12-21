// Shared, defensive classification of service failures for the touched
// reports and Overview/Compare states. Pure JS (no React or DOM), so Node
// tests can import it directly.
//
// The request layer may attach `status`/`statusCode`, `code`, `kind` or
// `requiresSignIn`. These helpers read those properties defensively, never
// treat a malformed/HTML response as an empty result or zero, and never echo
// raw parser/HTML/network text into the screen.
const UNPUBLISHED_KINDS = new Set([
  'unpublished', 'not-published', 'not_published', 'source-not-published', 'sourcenotpublished',
]);
const VERSION_KINDS = new Set([
  'version-changed', 'versionchanged', 'version', 'stale', 'conflict',
]);
const SIGN_IN_KINDS = new Set([
  'sign-in', 'signin', 'sign-in-required', 'requires-sign-in', 'auth', 'authentication',
  'unauthenticated', 'session-expired', 'expired-session',
]);
const ACCESS_DENIED_KINDS = new Set(['access-denied', 'forbidden', 'denied', 'unauthorised', 'unauthorized']);
const TIMEOUT_KINDS = new Set(['timeout', 'timed-out', 'timedout', 'aborted']);
const MALFORMED_KINDS = new Set([
  'malformed', 'html', 'invalid-json', 'invalid-response', 'parse', 'unexpected-response', 'bad-response',
]);
const NETWORK_KINDS = new Set(['network', 'offline', 'connection']);
const SERVER_KINDS = new Set(['server', 'http', 'failed', 'error']);
const NOT_FOUND_KINDS = new Set(['not-found', 'missing']);

function statusOf(error) {
  if (Number.isInteger(error?.status)) return error.status;
  if (Number.isInteger(error?.statusCode)) return error.statusCode;
  return null;
}

function codeOf(error) {
  if (typeof error?.code === 'string' && error.code) return error.code;
  if (typeof error?.error?.code === 'string' && error.error.code) return error.error.code;
  return null;
}

function kindOf(error) {
  return typeof error?.kind === 'string' ? error.kind.trim().toLowerCase() : '';
}

function messageOf(error) {
  if (typeof error?.message === 'string') return error.message.trim();
  if (typeof error?.error?.message === 'string') return error.error.message.trim();
  return '';
}

export function isUnpublishedFailure(error) {
  if (!error) return false;
  const status = statusOf(error);
  const code = codeOf(error);
  return status === 424 || code === 'SourceNotPublished' || UNPUBLISHED_KINDS.has(kindOf(error));
}

export function isVersionChangedFailure(error) {
  if (!error) return false;
  const status = statusOf(error);
  const code = codeOf(error);
  return status === 409 || code === 'VersionChanged' || VERSION_KINDS.has(kindOf(error));
}

export function isSignInFailure(error) {
  if (!error) return false;
  if (error.requiresSignIn === true) return true;
  const status = statusOf(error);
  const code = codeOf(error);
  if (status === 401 || code === 'Unauthorized' || code === 'Unauthenticated') return true;
  return SIGN_IN_KINDS.has(kindOf(error));
}

export function isAccessDeniedFailure(error) {
  if (!error) return false;
  const status = statusOf(error);
  const code = codeOf(error);
  return status === 403 || code === 'Forbidden' || code === 'AccessDenied' || ACCESS_DENIED_KINDS.has(kindOf(error));
}

function looksMalformed(error) {
  if (error?.name === 'SyntaxError') return true;
  if (MALFORMED_KINDS.has(kindOf(error))) return true;
  const message = messageOf(error);
  return /Unexpected token|Unexpected end of JSON|is not valid JSON|not valid JSON|JSON\.parse|Unexpected character|<!?doctype|<html/i.test(message);
}

export function classifyServiceFailure(error) {
  if (!error) return 'failed';
  if (isUnpublishedFailure(error)) return 'unpublished';
  if (isVersionChangedFailure(error)) return 'version-changed';
  if (isSignInFailure(error)) return 'sign-in';
  if (isAccessDeniedFailure(error)) return 'access-denied';
  const status = statusOf(error);
  const kind = kindOf(error);
  const name = typeof error?.name === 'string' ? error.name : '';
  if (TIMEOUT_KINDS.has(kind) || status === 408 || status === 504 || name === 'TimeoutError' || name === 'AbortError') {
    return 'timeout';
  }
  if (looksMalformed(error)) return 'malformed';
  if (status === 404 || NOT_FOUND_KINDS.has(kind)) return 'not-found';
  if (NETWORK_KINDS.has(kind) || /Failed to fetch|NetworkError|Load failed/i.test(messageOf(error))) return 'network';
  if ((status !== null && status >= 500) || SERVER_KINDS.has(kind)) return 'server';
  if (status !== null) return 'failed';
  return 'failed';
}

export function isSafeServiceMessage(message) {
  if (typeof message !== 'string') return false;
  const trimmed = message.trim();
  if (!trimmed || trimmed.length > 280) return false;
  for (let index = 0; index < trimmed.length; index += 1) {
    const code = trimmed.charCodeAt(index);
    if (code < 32 && code !== 9 && code !== 10 && code !== 13) return false;
  }
  if (/Unexpected token|Unexpected end of JSON|is not valid JSON|not valid JSON|JSON\.parse|Unexpected character|<!?doctype|<html|Failed to fetch|NetworkError|Load failed/i.test(trimmed)) return false;
  if (/<\/?[a-z][\s\S]*>/i.test(trimmed)) return false;
  return true;
}

// Safe, user-facing error phrase (no trailing full stop). Known server error
// text is kept only when it is plain text; parser/HTML/network internals are
// replaced with a concise explanation.
export function safeServiceMessage(error, fallback = 'The service could not be loaded') {
  const kind = classifyServiceFailure(error);
  const status = statusOf(error);
  const raw = messageOf(error);
  if (kind === 'malformed') return 'the service returned an unexpected response instead of JSON';
  if (kind === 'timeout') return 'the request timed out before the service replied';
  if (kind === 'sign-in') return 'sign-in is required';
  if (kind === 'access-denied') return 'access denied';
  if (kind === 'unpublished') return 'not published for this selection';
  if (kind === 'version-changed') return 'the publication version changed';
  if (kind === 'not-found') return 'the requested data was not found for this selection';
  if (kind === 'network') return 'the service could not be reached';
  if (raw && isSafeServiceMessage(raw)) return raw;
  if (kind === 'server') return `the service reported a server error${status ? ` (HTTP ${status})` : ''}`;
  return fallback;
}

// Safe error replacement preserving the properties other code/tests rely on.
export function sanitizeServiceError(error, fallback = 'The service could not be loaded') {
  if (!error || typeof error !== 'object') return error;
  const kind = classifyServiceFailure(error);
  const raw = messageOf(error);
  const unsafe = ['malformed', 'timeout', 'sign-in', 'access-denied', 'unpublished', 'not-found', 'network'].includes(kind)
    || !isSafeServiceMessage(raw);
  const needsSafeCopy = unsafe || (kind === 'server' && (!raw || !isSafeServiceMessage(raw)))
    || (kind === 'failed' && (!raw || !isSafeServiceMessage(raw)));
  if (!needsSafeCopy) return error;
  const next = new Error(safeServiceMessage(error, fallback));
  for (const key of ['status', 'statusCode', 'code', 'kind', 'requiresSignIn']) {
    if (error[key] !== undefined) next[key] = error[key];
  }
  if (kind === 'malformed' && next.kind === undefined) next.kind = 'malformed';
  return next;
}

export function unpublishedEvidence(error) {
  if (!error) return 'Service response: publication not available.';
  const status = statusOf(error);
  const code = codeOf(error);
  const parts = [];
  if (code) parts.push(code);
  else if (isUnpublishedFailure(error)) parts.push('SourceNotPublished');
  if (status) parts.push(`HTTP ${status}`);
  return parts.length > 0
    ? `Service response: ${parts.join(' · ')}.`
    : 'Service response: publication not available.';
}

// Complete safe sentence for page error panels. Pages keep their own wording
// for version changes, scope/export actions and unsupported contracts.
export function failureMessageFor(error, subject, fallback = 'The service could not be loaded') {
  const kind = classifyServiceFailure(error);
  const status = statusOf(error);
  const name = subject || 'The report';
  if (kind === 'sign-in') return `${name} requires sign-in. Sign in again, then retry.`;
  if (kind === 'access-denied') return `${name} cannot be shown: access denied. You do not have permission to view this data.`;
  if (kind === 'timeout') return `${name} timed out before the service replied. Retry once the connection recovers.`;
  if (kind === 'malformed') {
    return `${name} could not be loaded: the service returned an unexpected response instead of JSON${status ? ` (HTTP ${status})` : ''}. No values are shown from an unreadable response.`;
  }
  if (kind === 'not-found') return `${name} was not found for this selection (HTTP 404).`;
  if (kind === 'network') return `${name} could not be loaded: the service could not be reached. Check the connection and retry.`;
  if (kind === 'server') {
    const raw = messageOf(error);
    if (raw && isSafeServiceMessage(raw)) return `${name} could not be loaded: ${raw}.`;
    return `${name} could not be loaded: the service reported a server error${status ? ` (HTTP ${status})` : ''}.`;
  }
  return `${name} could not be loaded: ${safeServiceMessage(error, fallback)}.`;
}
