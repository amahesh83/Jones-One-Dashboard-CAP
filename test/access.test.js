// App access (step 2.4): who may use the app and as what comes from the access table, read on every request.
// The mocked users below deliberately CLAIM roles; in table mode those claims must count for nothing.
import assert from 'node:assert/strict';
import test, { after } from 'node:test';
import cds from '@sap/cds';
import { roleOf, rolesFor } from '../srv/access.ts';
import { addUser, grant, startServer } from './server.js';

const claimsAdmin = { roles: ['DASH_Viewer', 'DASH_Admin'] };
const { db, call, stop } = await startServer({
  alice: claimsAdmin, bob: claimsAdmin, carol: claimsAdmin, dave: claimsAdmin, erin: claimsAdmin, nobody: claimsAdmin,
}, { access: 'table' });
after(stop);

await addUser(db, 'alice', 'viewer');
await addUser(db, 'bob', 'admin');
await addUser(db, 'carol', 'viewer', false); // disabled
await addUser(db, 'dave', 'viewer');         // has a role but no company
await addUser(db, 'erin', 'viewer');
await grant(db, 'alice', 'S001');
await grant(db, 'bob', 'S001', 'S002');
await grant(db, 'carol', 'S001');
await grant(db, 'erin', 'S002');
// 'nobody' has companies but no row in the access table
await grant(db, 'nobody', 'S001');

const mine = async (user) => call(user, 'companies/myCompanies()');
const codes = (response) => response.body.value.map((company) => company.code);

test('two people see different companies, from the table', async () => {
  assert.deepEqual(codes(await mine('alice')), ['S001']);
  assert.deepEqual(codes(await mine('bob')), ['S001', 'S002']);
  assert.deepEqual(codes(await mine('erin')), ['S002']);
});

test('no row in the access table means no access, whatever roles the sign-in claims', async () => {
  assert.equal((await mine('nobody')).status, 403);
  assert.equal((await call('nobody', 'audit/Events')).status, 403);
});

test('a disabled person has no access, though their companies are still listed', async () => {
  assert.equal((await mine('carol')).status, 403);
});

test('a person with a role but no company gets no company', async () => {
  assert.equal((await mine('dave')).status, 403);
});

test('the role comes from the table, not from the claim: a viewer is not an admin', async () => {
  assert.equal((await call('alice', 'audit/Events')).status, 403);
  assert.equal((await call('bob', 'audit/Events')).status, 200);
});

test('removing or disabling access takes effect on the very next request', async () => {
  assert.deepEqual(codes(await mine('alice')), ['S001']);
  await db.run(cds.ql.UPDATE('jod.access.AppUsers').set({ enabled: false }).where({ user_id: 'alice' }));
  assert.equal((await mine('alice')).status, 403);
  await db.run(cds.ql.UPDATE('jod.access.AppUsers').set({ enabled: true }).where({ user_id: 'alice' }));
  assert.deepEqual(codes(await mine('alice')), ['S001']);
  await db.run(cds.ql.DELETE.from('jod.access.AppUsers').where({ user_id: 'alice' }));
  assert.equal((await mine('alice')).status, 403);
  await db.run(cds.ql.DELETE.from('jod.access.UserCompanies').where({ user_id: 'bob', company_code: 'S002' }));
  assert.deepEqual(codes(await mine('bob')), ['S001']);
});

test('a person who is not signed in is still refused', async () => {
  assert.equal((await call(null, 'companies/myCompanies()')).status, 401);
});

test('table roles map to the server roles, and an unknown or missing role maps to nothing', async () => {
  assert.deepEqual(rolesFor('viewer'), ['DASH_Viewer']);
  assert.ok(rolesFor('admin').includes('DASH_Admin') && rolesFor('admin').includes('DASH_Viewer'));
  assert.ok(!rolesFor('analyst').includes('DASH_Admin'));
  assert.deepEqual(rolesFor(null), []);
  assert.deepEqual(rolesFor('root'), []);
  assert.equal(await roleOf(db, 'nobody'), null);
  assert.equal(await roleOf(db, 'carol'), null);
  assert.equal(await roleOf(db, 'bob'), 'admin');
});
