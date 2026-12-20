// Shared OData request guard: 200 HTML login/SSO redirects, non-auth HTML,
// malformed JSON, 401, 403, 5xx, timeout, caller abort, downloads and direct
// fetch protection. Synthetic responses only; no business data.
import assert from 'node:assert/strict';
import test from 'node:test';
import { actionWithCsrf, json, request, save } from '../app/dashboard/api.js';
import {
  API_ERROR_MESSAGES,
  installFetchGuard,
  isODataRequest,
  isLoginHtml,
  looksLikeHtml,
  subscribeAuthRequired,
} from '../app/dashboard/request-guard.js';

const LOGIN_HTML = '<!DOCTYPE html><html><head><script>'
  + 'document.cookie="fragmentAfterLogin=%2Fhome";'
  + 'location="https://authentication.eu10.hana.ondemand.com/oauth/authorize?client_id=abc";'
  + '</script></head><body>Sign in to continue</body></html>';
const PROXY_HTML = '<html><body><h1>Proxy error</h1><p>The proxy could not reach the service.</p></body></html>';

function stubFetch(handler) {
  const original = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, options) => {
    calls.push({ url, options });
    return handler(url, options, calls.length);
  };
  return {
    calls,
    restore() { globalThis.fetch = original; },
  };
}

function authEvents() {
  const events = [];
  const unsubscribe = subscribeAuthRequired((event) => events.push(event));
  return { events, unsubscribe };
}

function htmlResponse(text, status = 200, headers = {}) {
  return new globalThis.Response(text, {
    status,
    headers: { 'content-type': 'text/html; charset=utf-8', ...headers },
  });
}

function jsonResponse(body, status = 200, headers = {}) {
  return new globalThis.Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', ...headers },
  });
}

test('classifies HTML only with confirmed login markers; normal text is not login', () => {
  assert.equal(looksLikeHtml(LOGIN_HTML), true);
  assert.equal(looksLikeHtml(PROXY_HTML), true);
  assert.equal(looksLikeHtml('{"value":[]}'), false);
  assert.equal(looksLikeHtml(''), false);
  assert.equal(isLoginHtml(LOGIN_HTML), true);
  assert.equal(isLoginHtml(PROXY_HTML), false);
  assert.equal(isLoginHtml('<html><body>location="https://auth.example/login"</body></html>'), true);
  assert.equal(isLoginHtml('<html><body>authentication.eu10.hana.ondemand.com</body></html>'), true);
  assert.equal(isLoginHtml('<html><body>Plain maintenance page</body></html>'), false);
});

test('intercepts only same-origin /odata/ and relative odata/ requests', () => {
  const locationLike = { origin: 'https://app.example', href: 'https://app.example/dashboard/' };
  assert.equal(isODataRequest('odata/v4/companies/myCompanies()', locationLike), true);
  assert.equal(isODataRequest('/odata/v4/companies/myCompanies()', locationLike), true);
  assert.equal(isODataRequest('https://app.example/odata/v4/invoiced/summary()', locationLike), true);
  assert.equal(isODataRequest('https://other.example/odata/v4/invoiced/summary()', locationLike), false);
  assert.equal(isODataRequest('/index.html', locationLike), false);
  assert.equal(isODataRequest('/api/other', locationLike), false);
  assert.equal(isODataRequest('https://app.example/assets/main.js', locationLike), false);
  assert.equal(isODataRequest(new globalThis.Request('https://app.example/odata/v4/x', {
    headers: { authorization: 'Basic synthetic' },
  }), locationLike), true);
});

test('valid JSON, explicit zero and empty payloads return unchanged', async () => {
  const { events, unsubscribe } = authEvents();
  const payload = { value: [], count: 0, total: '0', nested: { ok: true } };
  const stub = stubFetch(async () => jsonResponse(payload));
  try {
    assert.deepEqual(await json('odata/v4/invoiced/summary(companies=\'S001\')'), payload);
    assert.equal(events.length, 0);
  } finally {
    stub.restore();
    unsubscribe();
  }
});

test('200 HTML login/SSO redirect is unauthenticated with concise safe diagnostics', async () => {
  const { events, unsubscribe } = authEvents();
  const stub = stubFetch(async () => htmlResponse(LOGIN_HTML, 200, {
    'x-correlation-id': 'corr-html-1',
  }));
  try {
    await assert.rejects(json('odata/v4/invoiced/summary(companies=\'S001\')'), (error) => {
      assert.equal(error.kind, 'unauthenticated');
      assert.equal(error.requiresSignIn, true);
      assert.equal(error.retryable, false);
      assert.equal(error.status, 200);
      assert.match(error.contentType, /text\/html/);
      assert.equal(error.correlationId, 'corr-html-1');
      assert.equal(error.message, API_ERROR_MESSAGES.sessionExpired);
      assert.doesNotMatch(error.message, /<html|fragmentAfterLogin|Sign in to continue/i);
      assert.equal(Object.hasOwn(error, 'body'), false);
      return true;
    });
    assert.equal(events.length, 1);
    assert.equal(events[0].correlationId, 'corr-html-1');
    await assert.rejects(request('odata/v4/invoiced/summary(companies=\'S001\')'), (error) => {
      assert.equal(error.kind, 'unauthenticated');
      assert.equal(error.requiresSignIn, true);
      return true;
    });
    assert.equal(events.length, 2);
  } finally {
    stub.restore();
    unsubscribe();
  }
});

test('non-login 2xx HTML is invalid-response, retryable and never prompts sign-in', async () => {
  const { events, unsubscribe } = authEvents();
  const stub = stubFetch(async () => htmlResponse(PROXY_HTML, 200, {
    'x-correlation-id': 'corr-proxy-1',
  }));
  try {
    for (const call of [json, request]) {
      await assert.rejects(call('odata/v4/paid/summary(companies=\'S001\')'), (error) => {
        assert.equal(error.kind, 'invalid-response');
        assert.equal(error.requiresSignIn, false);
        assert.equal(error.retryable, true);
        assert.equal(error.status, 200);
        assert.equal(error.correlationId, 'corr-proxy-1');
        assert.match(error.contentType, /text\/html/);
        assert.equal(error.message, API_ERROR_MESSAGES.webPage);
        assert.doesNotMatch(error.message, /<html|Proxy error/i);
        return true;
      });
    }
    assert.equal(events.length, 0);
  } finally {
    stub.restore();
    unsubscribe();
  }
});

test('HTML mislabeled with a JSON content type is classified, not returned as data', async () => {
  const { events, unsubscribe } = authEvents();
  const stub = stubFetch(async () => htmlResponse(LOGIN_HTML, 200, {
    'content-type': 'application/json; charset=utf-8',
  }));
  try {
    for (const call of [json, request]) {
      await assert.rejects(call('odata/v4/paid/summary(companies=\'S001\')'), (error) => {
        assert.equal(error.kind, 'unauthenticated');
        assert.equal(error.requiresSignIn, true);
        return true;
      });
    }
    assert.equal(events.length, 2);
  } finally {
    stub.restore();
    unsubscribe();
  }
});

test('malformed JSON is invalid-json and never exposes the raw SyntaxError', async () => {
  const { events, unsubscribe } = authEvents();
  const stub = stubFetch(async () => new globalThis.Response('{"value": [', {
    status: 200,
    headers: { 'content-type': 'application/json', 'x-correlation-id': 'corr-json-1' },
  }));
  try {
    for (const call of [json, request]) {
      await assert.rejects(call('odata/v4/fiscal-periods/Periods'), (error) => {
        assert.equal(error.kind, 'invalid-json');
        assert.equal(error.requiresSignIn, false);
        assert.equal(error.retryable, true);
        assert.equal(error.status, 200);
        assert.equal(error.contentType, 'application/json');
        assert.equal(error.correlationId, 'corr-json-1');
        assert.equal(error.message, API_ERROR_MESSAGES.invalidJson);
        assert.doesNotMatch(error.message, /Unexpected token|JSON\.parse|Unexpected end/i);
        return true;
      });
    }
    assert.equal(events.length, 0);
  } finally {
    stub.restore();
    unsubscribe();
  }
});

test('401 is unauthenticated and notifies sign-in without echoing the server message', async () => {
  const { events, unsubscribe } = authEvents();
  const stub = stubFetch(async () => jsonResponse({
    error: { code: 'Unauthorized', message: 'Restricted company Secret Client Ltd detail-secret-id' },
  }, 401, { 'x-correlation-id': 'corr-401' }));
  try {
    for (const call of [json, request]) {
      await assert.rejects(call('odata/v4/companies/myCompanies()'), (error) => {
        assert.equal(error.kind, 'unauthenticated');
        assert.equal(error.requiresSignIn, true);
        assert.equal(error.retryable, false);
        assert.equal(error.status, 401);
        assert.equal(error.correlationId, 'corr-401');
        assert.equal(error.message, API_ERROR_MESSAGES.sessionExpired);
        assert.doesNotMatch(error.message, /Secret Client|detail-secret-id/i);
        return true;
      });
    }
    assert.equal(events.length, 2);
    assert.equal(events[0].status, 401);
  } finally {
    stub.restore();
    unsubscribe();
  }
});

test('403 is access-denied, distinct from sign-in, and keeps the safe code', async () => {
  const { events, unsubscribe } = authEvents();
  const stub = stubFetch(async () => jsonResponse({
    error: { code: 'Forbidden', message: 'Restricted company Secret Client Ltd detail-secret-id' },
  }, 403, { 'x-correlation-id': 'corr-403' }));
  try {
    for (const call of [json, request]) {
      await assert.rejects(call('odata/v4/invoiced/summary(companies=\'S001\')'), (error) => {
        assert.equal(error.kind, 'access-denied');
        assert.equal(error.requiresSignIn, false);
        assert.equal(error.retryable, false);
        assert.equal(error.status, 403);
        assert.equal(error.code, 'Forbidden');
        assert.equal(error.correlationId, 'corr-403');
        assert.equal(error.message, API_ERROR_MESSAGES.accessDenied);
        assert.doesNotMatch(error.message, /Secret Client|detail-secret-id/i);
        return true;
      });
    }
    assert.equal(events.length, 0);
  } finally {
    stub.restore();
    unsubscribe();
  }
});

test('5xx is service-error, retryable, concise and does not echo body HTML or secrets', async () => {
  const { events, unsubscribe } = authEvents();
  for (const status of [500, 503]) {
    for (const response of [
      jsonResponse({ error: { code: 'Boom', message: 'Secret stack detail <html>' } }, status),
      htmlResponse('<html><body>Proxy failure Secret Client</body></html>', status),
    ]) {
      const stub = stubFetch(async () => response);
      try {
        for (const call of [json, request]) {
          await assert.rejects(call('odata/v4/paid/summary(companies=\'S001\')'), (error) => {
            assert.equal(error.kind, 'service-error');
            assert.equal(error.requiresSignIn, false);
            assert.equal(error.retryable, true);
            assert.equal(error.status, status);
            assert.equal(error.code, 'SERVICE_ERROR');
            assert.equal(error.message, API_ERROR_MESSAGES.serviceError);
            assert.doesNotMatch(error.message, /Secret|stack|<html>|Boom/i);
            return true;
          });
        }
      } finally {
        stub.restore();
      }
    }
  }
  assert.equal(events.length, 0);
  unsubscribe();
});

test('structured non-auth OData errors keep their code and message', async () => {
  const { events, unsubscribe } = authEvents();
  const stub = stubFetch(async () => jsonResponse({
    error: { code: 'VersionChanged', message: 'The published version changed' },
  }, 409));
  try {
    await assert.rejects(json('odata/v4/invoiced/summary(companies=\'S001\')'), (error) => {
      assert.equal(error.status, 409);
      assert.equal(error.code, 'VersionChanged');
      assert.equal(error.message, 'The published version changed');
      assert.equal(error.requiresSignIn, false);
      assert.equal(error.kind, 'request-failed');
      return true;
    });
    assert.equal(events.length, 0);
  } finally {
    stub.restore();
    unsubscribe();
  }
});

test('timeout is a distinct typed error while caller abort stays an AbortError', async () => {
  const { events, unsubscribe } = authEvents();
  const pending = stubFetch(() => new Promise(() => {}));
  try {
    await assert.rejects(request('odata/v4/slow/read()', { timeout: 25 }), (error) => {
      assert.equal(error.kind, 'timeout');
      assert.equal(error.code, 'TIMEOUT');
      assert.equal(error.retryable, true);
      assert.equal(error.requiresSignIn, false);
      assert.equal(error.message, API_ERROR_MESSAGES.timeout);
      return true;
    });
  } finally {
    pending.restore();
  }

  const aborting = stubFetch((_url, options) => new Promise((_resolve, reject) => {
    options.signal.addEventListener('abort', () => {
      const failure = typeof globalThis.DOMException === 'function'
        ? new globalThis.DOMException('Aborted', 'AbortError')
        : Object.assign(new Error('Aborted'), { name: 'AbortError' });
      reject(failure);
    });
  }));
  try {
    for (const withTimeout of [true, false]) {
      const controller = new globalThis.AbortController();
      const call = request('odata/v4/slow/read()', withTimeout
        ? { signal: controller.signal, timeout: 500 }
        : { signal: controller.signal });
      globalThis.setTimeout(() => controller.abort(), 10);
      await assert.rejects(call, (error) => {
        assert.equal(error.name, 'AbortError');
        assert.equal(error.kind, undefined);
        return true;
      });
    }
  } finally {
    aborting.restore();
    unsubscribe();
  }
  assert.equal(events.length, 0);
});

test('downloads keep CSV/XLSX responses and reject HTML before a file is saved', async () => {
  const csv = stubFetch(async () => new globalThis.Response('company_code,total\nS001,0\n', {
    status: 200,
    headers: { 'content-type': 'text/csv; charset=utf-8' },
  }));
  try {
    const response = await request('odata/v4/invoiced/exportLines(companies=\'S001\',format=\'csv\',expected_version=1)');
    assert.equal(response.ok, true);
    assert.equal(response.headers.get('content-type'), 'text/csv; charset=utf-8');
    assert.equal(await response.text(), 'company_code,total\nS001,0\n');
  } finally {
    csv.restore();
  }

  const xlsxBytes = new Uint8Array([0x50, 0x4b, 0x03, 0x04]);
  const xlsx = stubFetch(async () => new globalThis.Response(xlsxBytes, {
    status: 200,
    headers: { 'content-type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' },
  }));
  try {
    const response = await request('odata/v4/invoiced/exportLines(companies=\'S001\',format=\'xlsx\',expected_version=1)');
    assert.equal(response.ok, true);
    assert.deepEqual([...new Uint8Array(await response.arrayBuffer())], [...xlsxBytes]);
  } finally {
    xlsx.restore();
  }

  const { events, unsubscribe } = authEvents();
  const loginDownload = stubFetch(async () => htmlResponse(LOGIN_HTML));
  try {
    await assert.rejects(request('odata/v4/invoiced/exportLines(companies=\'S001\',format=\'csv\',expected_version=1)'), (error) => {
      assert.equal(error.kind, 'unauthenticated');
      assert.equal(error.requiresSignIn, true);
      return true;
    });
    assert.equal(events.length, 1);
    await assert.rejects(save(htmlResponse(PROXY_HTML), 'jod_export.csv'), (error) => {
      assert.equal(error.kind, 'invalid-response');
      assert.equal(error.message, API_ERROR_MESSAGES.webPage);
      return true;
    });
    await assert.rejects(save(htmlResponse(LOGIN_HTML), 'jod_export.csv'), (error) => {
      assert.equal(error.kind, 'unauthenticated');
      return true;
    });
  } finally {
    loginDownload.restore();
    unsubscribe();
  }
});

test('actionWithCsrf classifies token and action failures consistently', async () => {
  const { events, unsubscribe } = authEvents();

  const loginToken = stubFetch(async () => htmlResponse(LOGIN_HTML));
  try {
    await assert.rejects(actionWithCsrf('odata/v4/admin', 'odata/v4/admin/runNow', { a: 1 }), (error) => {
      assert.equal(error.kind, 'unauthenticated');
      assert.equal(error.requiresSignIn, true);
      return true;
    });
    assert.equal(loginToken.calls.length, 1, 'no POST is sent after an HTML login token response');
  } finally {
    loginToken.restore();
  }

  const deniedPost = stubFetch(async (url, options) => {
    if (options.method === 'GET') {
      return new globalThis.Response('', { status: 200, headers: { 'x-csrf-token': 'token-1' } });
    }
    assert.equal(url, 'odata/v4/admin/runNow');
    return jsonResponse({ error: { code: 'Forbidden', message: 'Secret detail' } }, 403);
  });
  try {
    await assert.rejects(actionWithCsrf('odata/v4/admin', 'odata/v4/admin/runNow', { a: 1 }), (error) => {
      assert.equal(error.kind, 'access-denied');
      assert.equal(error.requiresSignIn, false);
      assert.equal(error.message, API_ERROR_MESSAGES.accessDenied);
      assert.doesNotMatch(error.message, /Secret/i);
      return true;
    });
  } finally {
    deniedPost.restore();
  }

  const htmlPost = stubFetch(async (_url, options) => {
    if (options.method === 'GET') {
      return new globalThis.Response('', { status: 200, headers: { 'x-csrf-token': 'token-2' } });
    }
    return htmlResponse(LOGIN_HTML);
  });
  try {
    await assert.rejects(actionWithCsrf('odata/v4/admin', 'odata/v4/admin/runNow', { a: 1 }), (error) => {
      assert.equal(error.kind, 'unauthenticated');
      assert.equal(error.requiresSignIn, true);
      return true;
    });
  } finally {
    htmlPost.restore();
  }

  const unauthorizedToken = stubFetch(async () => jsonResponse({ error: { message: 'Secret' } }, 401));
  try {
    await assert.rejects(actionWithCsrf('odata/v4/admin', 'odata/v4/admin/runNow', { a: 1 }), (error) => {
      assert.equal(error.kind, 'unauthenticated');
      assert.equal(error.status, 401);
      return true;
    });
  } finally {
    unauthorizedToken.restore();
  }

  const malformedToken = stubFetch(async () => new globalThis.Response('{broken', {
    status: 200, headers: { 'content-type': 'application/json' },
  }));
  try {
    await assert.rejects(actionWithCsrf('odata/v4/admin', 'odata/v4/admin/runNow', { a: 1 }), (error) => {
      assert.equal(error.kind, 'invalid-json');
      assert.equal(error.requiresSignIn, false);
      return true;
    });
  } finally {
    malformedToken.restore();
  }

  assert.equal(events.length, 3);
  unsubscribe();
});

test('global fetch guard protects direct OData fetch only and leaves other URLs untouched', async () => {
  const { events, unsubscribe } = authEvents();
  const baseCalls = [];
  let mode = 'html-login';
  const baseFetch = async (url, options) => {
    baseCalls.push({ url, options });
    if (String(url).includes('/static')) {
      return new globalThis.Response('<html><body>App shell</body></html>', {
        status: 200, headers: { 'content-type': 'text/html' },
      });
    }
    if (mode === 'html-login') return htmlResponse(LOGIN_HTML, 200, { 'x-correlation-id': 'direct-1' });
    if (mode === 'malformed') {
      return new globalThis.Response('{broken', { status: 200, headers: { 'content-type': 'application/json' } });
    }
    if (mode === '401') return jsonResponse({ error: { message: 'Secret detail' } }, 401);
    return jsonResponse({ value: [] });
  };
  const target = {
    location: { origin: 'https://app.example', href: 'https://app.example/' },
    fetch: baseFetch,
  };
  const restore = installFetchGuard(target);
  try {
    // Non-OData and cross-origin requests are passed through untouched.
    const shell = await target.fetch('/static/main.js');
    assert.equal(shell.status, 200);
    assert.equal(await shell.text(), '<html><body>App shell</body></html>');
    const crossOrigin = await target.fetch('https://other.example/odata/v4/x');
    assert.equal(crossOrigin.status, 200);
    assert.match(crossOrigin.headers.get('content-type'), /text\/html/);
    assert.equal(baseCalls.length, 2);

    // Direct OData fetch gets a typed unauthenticated error for a 200 login page.
    await assert.rejects(target.fetch('odata/v4/companies/myCompanies()'), (error) => {
      assert.equal(error.kind, 'unauthenticated');
      assert.equal(error.requiresSignIn, true);
      assert.equal(error.correlationId, 'direct-1');
      return true;
    });
    assert.equal(events.length, 1);

    // Direct OData fetch with malformed JSON fails in response.json() with a typed error.
    mode = 'malformed';
    const broken = await target.fetch('https://app.example/odata/v4/paid/summary()');
    await assert.rejects(broken.json(), (error) => {
      assert.equal(error.kind, 'invalid-json');
      assert.equal(error.requiresSignIn, false);
      assert.doesNotMatch(error.message, /Unexpected token/i);
      return true;
    });

    // Direct 401 returns the response (so admin panels can hide) while notifying shell sign-in.
    mode = '401';
    const unauthorized = await target.fetch('odata/v4/companies/myAccess()');
    assert.equal(unauthorized.status, 401);
    assert.equal(events.length, 2);
    assert.equal(events[1].status, 401);

    // Guard install is idempotent and normal JSON still works.
    mode = 'ok';
    const secondRestore = installFetchGuard(target);
    assert.equal(secondRestore, restore, 'guard install is idempotent');
    const ok = await target.fetch('odata/v4/paid/summary()');
    assert.deepEqual(await ok.json(), { value: [] });
  } finally {
    restore();
    unsubscribe();
  }
  assert.equal(target.fetch, baseFetch, 'restore puts the original fetch back');
});
