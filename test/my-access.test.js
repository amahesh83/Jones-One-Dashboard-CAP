// myAccess (B4): the caller's dashboard roles, for the UI admin gate. Roles come from the app access
// table (step 2.4); the claims on the mocked users are deliberately all-powerful and must count for
// nothing, exactly as for myCompanies.
import assert from 'node:assert/strict';
import test, { after } from 'node:test';
import { ROLES } from '../srv/access.ts';
import { addUser, grant, startServer } from './server.js';

const claim = { roles: ['DASH_Viewer', 'DASH_Analyst', 'DASH_Technical', 'DASH_Admin'] };
const { db, call, stop } = await startServer(
  { viewer: claim, analyst: claim, technical: claim, admin: claim, stranger: claim, off: claim },
  { access: 'table' });
after(stop);
for (const role of ROLES) {
  await addUser(db, role, role);
  await grant(db, role, 'S001');
}
await grant(db, 'stranger', 'S001'); // companies but no row in the access table
await addUser(db, 'off', 'viewer', false); // a disabled row is no row
await grant(db, 'off', 'S001');

const EXPECTED = {
  viewer: ['DASH_Viewer'],
  analyst: ['DASH_Viewer', 'DASH_Analyst'],
  technical: ['DASH_Viewer', 'DASH_Analyst', 'DASH_Technical'],
  admin: ['DASH_Viewer', 'DASH_Analyst', 'DASH_Technical', 'DASH_Admin'],
};

for (const role of ROLES) {
  test(`${role} gets exactly its hierarchical role set, whatever the sign-in claims`, async () => {
    const { status, body } = await call(role, 'companies/myAccess()');
    assert.equal(status, 200, `${role} companies/myAccess()`);
    assert.deepEqual(body.roles, EXPECTED[role]);
  });
}

test('a person with no access-table row is refused the same way myCompanies refuses them', async () => {
  assert.equal((await call('stranger', 'companies/myAccess()')).status, 403);
  assert.equal((await call('stranger', 'companies/myCompanies()')).status, 403);
});

test('a disabled person is refused the same way myCompanies refuses them', async () => {
  assert.equal((await call('off', 'companies/myAccess()')).status, 403);
  assert.equal((await call('off', 'companies/myCompanies()')).status, 403);
});

test('someone not signed in is refused', async () => {
  assert.equal((await call(null, 'companies/myAccess()')).status, 401);
});

test('myCompanies is unchanged', async () => {
  const codes = async (user) => (await call(user, 'companies/myCompanies()')).body.value.map((c) => c.code);
  assert.deepEqual(await codes('viewer'), ['S001']);
  assert.deepEqual(await codes('admin'), ['S001']);
});
