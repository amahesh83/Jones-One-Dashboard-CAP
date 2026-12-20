// Shared browser API helpers: same-origin URLs, CSRF, paired dates, version pin
// and the latest-request gate that discards superseded responses.
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  actionWithCsrf,
  createRequestGate,
  dated,
  json,
  request,
  text,
  versioned,
} from '../app/dashboard/api.js';

test('text encodes an OData string literal safely', () => {
  assert.equal(text('S001'), "'S001'");
  assert.equal(text("O'Brien"), "'O''Brien'");
  assert.equal(text('A,B'), "'A%2CB'");
  assert.equal(text(''), "''");
});

test('dated emits both date parameters or neither', () => {
  assert.equal(dated({ from: '2026-02-01', to: '2026-02-28' }), ',date_from=2026-02-01,date_to=2026-02-28');
  assert.equal(dated({ from: '2026-02-01', to: '' }), '');
  assert.equal(dated({ from: '', to: '2026-02-28' }), '');
  assert.equal(dated(null), '');
  assert.equal(dated({ from: '2026-02-01', to: '2026-02-28' }, { dateFrom: 'from', dateTo: 'to' }),
    ',from=2026-02-01,to=2026-02-28');
});

test('versioned pins a dependent read or export and is empty when unpinned', () => {
  assert.equal(versioned(41), 'expected_version=41');
  assert.equal(versioned('0'), 'expected_version=0');
  assert.equal(versioned(null), '');
  assert.equal(versioned(undefined), '');
  assert.equal(versioned(''), '');
});

test('request passes options and surfaces the service status and code', async () => {
  const originalFetch = globalThis.fetch;
  const calls = [];
  const signal = new globalThis.AbortController().signal;
  globalThis.fetch = async (url, options) => {
    calls.push({ url, options });
    if (url === '/ok') return globalThis.Response.json({ value: 1 });
    return new globalThis.Response(JSON.stringify({ error: { code: 'SourceNotPublished', message: 'Not published' } }), {
      status: 424, headers: { 'content-type': 'application/json' },
    });
  };
  try {
    assert.deepEqual(await json('/ok', { signal }), { value: 1 });
    assert.equal(calls[0].options.signal, signal);
    await assert.rejects(request('/missing', { signal }), (error) => {
      assert.equal(error.status, 424);
      assert.equal(error.code, 'SourceNotPublished');
      assert.match(error.message, /Not published/);
      return true;
    });
    await assert.rejects(request('/missing-textless-check', { signal: undefined }), /Not published/);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('request classifies 503 as a concise retryable service error', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => new globalThis.Response('not json', { status: 503 });
  try {
    await assert.rejects(request('/down'), (error) => {
      assert.equal(error.status, 503);
      assert.equal(error.kind, 'service-error');
      assert.equal(error.retryable, true);
      assert.equal(error.requiresSignIn, false);
      assert.match(error.message, /temporarily unavailable/i);
      return true;
    });
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('actionWithCsrf fetches a token, refuses a missing token and posts same-origin', async () => {
  const originalFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, options) => {
    calls.push({ url, options });
    if (url === '/admin' && options.method === 'GET') {
      return new globalThis.Response('', { status: 200, headers: { 'x-csrf-token': calls.length === 1 ? 'token-1' : '' } });
    }
    return globalThis.Response.json({ ok: true });
  };
  try {
    const response = await actionWithCsrf('/admin', '/admin/set', { value: 1 });
    assert.deepEqual(await response.json(), { ok: true });
    assert.equal(calls[0].options.headers['X-CSRF-Token'], 'Fetch');
    assert.equal(calls[0].options.credentials, 'same-origin');
    assert.equal(calls[1].options.method, 'POST');
    assert.equal(calls[1].options.credentials, 'same-origin');
    assert.equal(calls[1].options.headers['X-CSRF-Token'], 'token-1');
    assert.equal(calls[1].options.body, JSON.stringify({ value: 1 }));

    await assert.rejects(actionWithCsrf('/admin', '/admin/set', { value: 2 }), /CSRF token/);
    assert.equal(calls.length, 3, 'no POST is sent without a token');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('request gate aborts the previous read and marks old tokens stale', () => {
  const gate = createRequestGate();
  const first = gate.begin();
  assert.equal(gate.isCurrent(first.token), true);
  assert.equal(first.signal.aborted, false);
  const second = gate.begin();
  assert.equal(first.signal.aborted, true);
  assert.equal(gate.isCurrent(first.token), false);
  assert.equal(gate.isCurrent(second.token), true);
  assert.equal(second.signal.aborted, false);
  gate.cancel();
  assert.equal(second.signal.aborted, true);
  assert.equal(gate.isCurrent(second.token), false);
  const third = gate.begin();
  assert.equal(gate.isCurrent(third.token), true);
  assert.equal(third.token > second.token, true);
});
