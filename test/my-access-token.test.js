// myAccess in token mode (local development and the older tests): the mocked user's claimed roles are
// the roles, exactly as @requires and myCompanies see them. The four dashboard roles are reported in
// hierarchy order, without expansion: a claim list is not a hierarchy prefix, and expanding it would
// claim reaches (for example Technical) that the sign-in never gave and the server would refuse.
import assert from 'node:assert/strict';
import test, { after } from 'node:test';
import { startServer } from './server.js';

// No company grants: myAccess reports roles only; the service's @requires gate is the only guard,
// mirroring how myCompanies' role gate works before its company scope is read.
const { call, stop } = await startServer({
  viewer: { roles: ['DASH_Viewer'] },
  mixed: { roles: ['DASH_Admin', 'DASH_Viewer'] }, // reversed, and Analyst/Technical not claimed
  guest: { roles: [] },
});
after(stop);

test('a token-mode viewer gets the claimed viewer role', async () => {
  const { status, body } = await call('viewer', 'companies/myAccess()');
  assert.equal(status, 200);
  assert.deepEqual(body.roles, ['DASH_Viewer']);
});

test('claimed roles come back in hierarchy order and are not expanded', async () => {
  const { status, body } = await call('mixed', 'companies/myAccess()');
  assert.equal(status, 200);
  assert.deepEqual(body.roles, ['DASH_Viewer', 'DASH_Admin']);
});

test('no claimed role means no access, and neither does being signed out', async () => {
  assert.equal((await call('guest', 'companies/myAccess()')).status, 403);
  assert.equal((await call(null, 'companies/myAccess()')).status, 401);
});
