// Unit tests for the shared service failure and publication-state helpers.
// Every input is synthetic; no SAP or real business data is used.
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  classifyServiceFailure,
  failureMessageFor,
  isUnpublishedFailure,
  isVersionChangedFailure,
  safeServiceMessage,
  sanitizeServiceError,
  unpublishedEvidence,
} from '../app/dashboard/service-state.js';

test('failure classification distinguishes unpublished, version, auth, access, server, malformed and network states', () => {
  assert.equal(classifyServiceFailure({ status: 424, code: 'SourceNotPublished' }), 'unpublished');
  assert.equal(classifyServiceFailure({ kind: 'unpublished' }), 'unpublished');
  assert.equal(classifyServiceFailure({ status: 409, code: 'VersionChanged' }), 'version-changed');
  assert.equal(classifyServiceFailure({ kind: 'stale' }), 'version-changed');
  assert.equal(classifyServiceFailure({ status: 401 }), 'sign-in');
  assert.equal(classifyServiceFailure({ requiresSignIn: true, status: 503 }), 'sign-in');
  assert.equal(classifyServiceFailure({ status: 403, code: 'Forbidden' }), 'access-denied');
  assert.equal(classifyServiceFailure({ status: 503, message: 'Synthetic outage' }), 'server');
  assert.equal(classifyServiceFailure({ status: 500 }), 'server');
  assert.equal(classifyServiceFailure({ name: 'SyntaxError', message: "Unexpected token '<', \"<!doctype \"... is not valid JSON" }), 'malformed');
  assert.equal(classifyServiceFailure({ status: 200, kind: 'html' }), 'malformed');
  assert.equal(classifyServiceFailure({ name: 'TimeoutError', kind: 'timeout' }), 'timeout');
  assert.equal(classifyServiceFailure({ name: 'TypeError', message: 'Failed to fetch' }), 'network');
  assert.equal(isUnpublishedFailure({ statusCode: 424 }), true);
  assert.equal(isUnpublishedFailure({ error: { code: 'SourceNotPublished' } }), true);
  assert.equal(isVersionChangedFailure({ code: 'VersionChanged' }), true);
});

test('safe failure text never echoes raw parser, HTML or network internals', () => {
  const raw = "Unexpected token '<', \"<!doctype html><html><body>gateway</body></html>\" is not valid JSON";
  assert.doesNotMatch(safeServiceMessage({ name: 'SyntaxError', message: raw }), /Unexpected token|doctype|html/i);
  assert.match(safeServiceMessage({ name: 'SyntaxError', message: raw }), /unexpected response instead of JSON/i);
  assert.doesNotMatch(failureMessageFor({ name: 'SyntaxError', message: raw }, 'People'), /Unexpected token|doctype/i);
  assert.match(failureMessageFor({ status: 503, message: 'Synthetic outage' }, 'People'), /Synthetic outage/);
  assert.match(failureMessageFor({ status: 403, message: 'Secret Client Ltd' }, 'People'), /access denied/i);
  assert.doesNotMatch(failureMessageFor({ status: 403, message: 'Secret Client Ltd' }, 'People'), /Secret Client/);
  assert.match(failureMessageFor({ status: 500 }, 'People'), /server error.*HTTP 500/i);
  assert.match(failureMessageFor({ requiresSignIn: true }, 'People'), /sign-in/i);
  assert.doesNotMatch(failureMessageFor({ status: 200, message: 'Unexpected token <html>' }, 'People'), /Unexpected token|<html>/i);
});

test('sanitized errors keep status, code, kind and requiresSignIn while replacing unsafe text', () => {
  const original = Object.assign(new TypeError('Failed to fetch'), {
    status: 409, code: 'VersionChanged', kind: 'stale', requiresSignIn: false,
  });
  const safe = sanitizeServiceError(original, 'fallback');
  assert.equal(safe.status, 409);
  assert.equal(safe.code, 'VersionChanged');
  assert.equal(safe.kind, 'stale');
  assert.equal(safe.requiresSignIn, false);
  assert.doesNotMatch(safe.message, /Failed to fetch/);
  const published = sanitizeServiceError({ status: 424, code: 'SourceNotPublished', kind: 'unpublished' });
  assert.equal(published.status, 424);
  assert.equal(published.code, 'SourceNotPublished');
  // A known plain server message is preserved.
  const plain = sanitizeServiceError(Object.assign(new Error('Synthetic temporary outage'), { status: 503 }));
  assert.equal(plain.message, 'Synthetic temporary outage');
  assert.equal(plain.status, 503);
});

test('unpublished evidence names the service response code and status when present', () => {
  assert.equal(
    unpublishedEvidence({ status: 424, code: 'SourceNotPublished' }),
    'Service response: SourceNotPublished · HTTP 424.',
  );
  assert.match(unpublishedEvidence({ kind: 'unpublished' }), /SourceNotPublished/);
  assert.match(unpublishedEvidence(null), /publication not available/i);
});
