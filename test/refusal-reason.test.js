// AUD-33: an admin action keeps the rule that refused it; reads never do.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { actionWithCsrf } from '../app/dashboard/api.js';
import { API_ERROR_MESSAGES } from '../app/dashboard/request-guard.js';

const refuse = (message) => async (url, init) => (init.method === 'GET'
  ? new globalThis.Response('{}', { status: 200, headers: { 'x-csrf-token': 'synthetic', 'content-type': 'application/json' } })
  : new globalThis.Response(JSON.stringify({ error: { message } }), { status: 403, headers: { 'content-type': 'application/json' } }));

async function failureOf(message, options) {
  const original = globalThis.fetch;
  globalThis.fetch = refuse(message);
  try {
    await actionWithCsrf('odata/v4/access-admin/', 'odata/v4/access-admin/setUser', {}, options);
  } catch (error) {
    return error;
  } finally {
    globalThis.fetch = original;
  }
  return assert.fail('the action was not refused');
}

test('a refused action carries the server reason only when asked', async () => {
  const kept = await failureOf('An admin can grant only companies they have themselves', { keepRefusalReason: true });
  assert.equal(kept.refusalReason, 'An admin can grant only companies they have themselves');
  assert.equal(kept.message, API_ERROR_MESSAGES.accessDenied);
  assert.equal((await failureOf('Secret detail')).refusalReason, undefined);
});

test('markup in a refusal body is not shown', async () => {
  const failure = await failureOf('<html><body>denied</body></html>', { keepRefusalReason: true });
  assert.equal(failure.refusalReason, undefined);
});
