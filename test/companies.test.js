// The picker's company list: only the caller's own companies, and names only for a role that may see
// names and only from a published load.
import assert from 'node:assert/strict';
import test, { after } from 'node:test';
import { loadSynthetic } from '../load/synthetic.ts';
import { grant, publishSynthetic, startServer } from './server.js';

const { db, call, stop } = await startServer({
  viewer: { roles: ['DASH_Viewer'] },
  admin: { roles: ['DASH_Viewer', 'DASH_Admin'] },
  nobody: { roles: ['DASH_Viewer'] },
  guest: { roles: [] },
});
after(stop);
await grant(db, 'viewer', 'S001');
await grant(db, 'admin', 'S001', 'S002');

const listed = async (user) => (await call(user, 'companies/myCompanies()')).body.value;

test('with nothing published nobody gets names, not even an admin, though a load is in the database', async () => {
  await loadSynthetic(db, 'invoiced'); // loaded, not checked and not taken live
  assert.deepEqual(await listed('admin'), [
    { code: 'S001', name: null, currency: null }, { code: 'S002', name: null, currency: null },
  ]);
});

test('once published, an admin gets names and a viewer does not; both get the local ISO currency', async () => {
  await publishSynthetic(db);
  assert.deepEqual(await listed('admin'), [
    { code: 'S001', name: 'Synthetic Company 01', currency: 'JPY' },
    { code: 'S002', name: 'Synthetic Company 02', currency: 'BHD' },
  ]);
  assert.deepEqual(await listed('viewer'), [{ code: 'S001', name: null, currency: 'JPY' }]);
});

test('the list is the caller\'s own companies, and signing in without access or a role gets nothing', async () => {
  assert.deepEqual((await listed('admin')).map((c) => c.code), ['S001', 'S002']);
  assert.equal((await call('nobody', 'companies/myCompanies()')).status, 403);
  assert.equal((await call('guest', 'companies/myCompanies()')).status, 403);
  assert.equal((await call(null, 'companies/myCompanies()')).status, 401);
});