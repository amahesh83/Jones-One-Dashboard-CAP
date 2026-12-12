// The four roles (step 2.5, A69), checked on the server: one test per role and route, and a guard so that a
// service added later cannot be left open. Roles come from the app access table (step 2.4); the claims on the
// mocked users are deliberately all-powerful and must count for nothing.
import assert from 'node:assert/strict';
import test, { after } from 'node:test';
import cds from '@sap/cds';
import { ROLES, rolesFor } from '../srv/access.ts';
import { addUser, grant, publishSynthetic, startServer } from './server.js';

const claim = { roles: ['DASH_Viewer', 'DASH_Analyst', 'DASH_Technical', 'DASH_Admin'] };
const { db, call, stop } = await startServer(
  { viewer: claim, analyst: claim, technical: claim, admin: claim, stranger: claim }, { access: 'table' });
after(stop);
await publishSynthetic(db);
for (const role of ROLES) {
  await addUser(db, role, role);
  await grant(db, role, 'S001');
}
await grant(db, 'stranger', 'S001'); // companies but no row in the access table
await grant(db, 'admin', 'S002'); // the audit trail needs every company in use

// Each route: the lowest role that may use it. Add a row here for every route a later step adds.
const ROUTES = [
  ['read the lines', 'invoiced/Lines?companies=all', 'viewer'],
  ['the summary', "invoiced/summary(companies='S001')", 'viewer'],
  ['export', "invoiced/exportLines(companies='S001',format='csv',expected_version=1)", 'viewer'],
  ['the company picker', 'companies/myCompanies()', 'viewer'],
  ['the audit trail', 'audit/Events', 'admin'],
  ['the list of users', 'access-admin/Users', 'admin'], // the two actions are tried in access-admin.test.js
  ['the list of company access', 'access-admin/Companies', 'admin'],
];
const rank = (role) => ROLES.indexOf(role);

for (const [name, path, lowest] of ROUTES) {
  for (const role of ROLES) {
    const allowed = rank(role) >= rank(lowest);
    test(`${name}: ${role} ${allowed ? 'may' : 'may not'}`, async () => {
      const { status } = await call(role, path);
      if (allowed) assert.equal(status, 200, `${role} ${path}`);
      else assert.equal(status, 403, `${role} ${path}`);
    });
  }
  test(`${name}: a person with no row in the access table may not, and nor may someone not signed in`, async () => {
    assert.equal((await call('stranger', path)).status, 403);
    assert.equal((await call(null, path)).status, 401);
  });
}

test('each role includes the roles below it, and only those', () => {
  for (const role of ROLES) {
    const got = rolesFor(role);
    ROLES.forEach((other, index) => {
      const name = `DASH_${other[0].toUpperCase()}${other.slice(1)}`;
      assert.equal(got.includes(name), index <= rank(role), `${role} ${name}`);
    });
  }
});

test('every service the app offers needs one of the four roles', () => {
  const ours = new Set(ROLES.map((role) => `DASH_${role[0].toUpperCase()}${role.slice(1)}`));
  const services = Object.entries(cds.model.definitions).filter(([name, def]) =>
    def.kind === 'service' && !name.startsWith('cds.') && !name.startsWith('sap.'));
  assert.ok(services.length >= 3, 'the app has its services');
  for (const [name, def] of services) {
    const required = [].concat(def['@requires'] ?? []);
    assert.ok(required.length > 0 && required.every((role) => ours.has(role)),
      `${name} needs @requires with one of ${[...ours].join(', ')}, has ${JSON.stringify(def['@requires'])}`);
  }
});
