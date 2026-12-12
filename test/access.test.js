// App access (step 2.4): who may use the app and as what comes from the access table, read on every request.
// The mocked users below deliberately CLAIM roles; in table mode those claims must count for nothing.
import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';
import { clearTimeout, setTimeout } from 'node:timers';
import test, { after } from 'node:test';
import cds from '@sap/cds';
import { accessMode, applyTable, roleOf, rolesFor, withTableRoles } from '../srv/access.ts';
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

test('two people with a role each see their own different companies', async () => {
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

test('a person with a role but no company is refused', async () => {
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
  for (const inherited of ['toString', 'constructor', '__proto__', 'hasOwnProperty', '']) assert.deepEqual(rolesFor(inherited), [], inherited);
  assert.equal(await roleOf(db, 'nobody'), null);
  assert.equal(await roleOf(db, 'carol'), null);
  assert.equal(await roleOf(db, 'bob'), 'admin');
});

test('production always uses the table: by profile, by flag, by NODE_ENV, whatever else is set', () => {
  assert.equal(accessMode({ profiles: ['production'], jod: { access: 'token' } }), 'table');
  assert.equal(accessMode({ production: true, jod: { access: 'token' } }), 'table');
  assert.equal(accessMode({ profiles: ['production'] }), 'table');
  const before = process.env.NODE_ENV;
  process.env.NODE_ENV = 'production';
  try { assert.equal(accessMode({ profiles: ['development'], jod: { access: 'token' } }), 'table'); }
  finally { if (before === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = before; }
});

test('outside production only the exact word token (or nothing set) gives the token mode; a typo fails closed', () => {
  assert.equal(accessMode({ profiles: ['development'] }), 'token');
  assert.equal(accessMode({ profiles: ['development'], jod: { access: 'token' } }), 'token');
  assert.equal(accessMode({ profiles: ['development'], jod: { access: 'table' } }), 'table');
  assert.equal(accessMode({ profiles: ['development'], jod: { access: 'Token' } }), 'table');
  assert.equal(accessMode({ profiles: ['development'], jod: { access: 'Table' } }), 'table');
  assert.equal(accessMode({ profiles: ['development'], jod: { access: '' } }), 'table');
});

test('the table roles replace the claimed roles but keep the id, attributes and sign-in details', () => {
  const claimed = new cds.User({ id: 'x', attr: { a: 1 }, authInfo: { token: 't' }, roles: ['DASH_Admin'] });
  const next = withTableRoles(claimed, 'viewer');
  assert.equal(next.id, 'x');
  assert.deepEqual(next.attr, { a: 1 });
  assert.deepEqual(next.authInfo, { token: 't' });
  assert.ok(next.is('DASH_Viewer') && !next.is('DASH_Admin'));
  assert.ok(!withTableRoles(claimed, null).is('DASH_Viewer'));
});

test('a signed-in account called anonymous goes through the table; the real anonymous user is left alone', async () => {
  const account = new cds.User({ id: 'anonymous', roles: ['DASH_Admin'] });
  assert.ok(!account._is_anonymous, 'a signed-in account called anonymous is not the anonymous user');
  const context = { user: account };
  await applyTable(context, db); // no AppUsers row for it
  assert.ok(!context.user.is('DASH_Admin') && !context.user.is('DASH_Viewer'));
  const real = { user: cds.User.anonymous };
  await applyTable(real, db);
  assert.equal(real.user, cds.User.anonymous);
  const system = { user: cds.User.privileged };
  await applyTable(system, db);
  assert.equal(system.user, cds.User.privileged);
});

// The one test that starts the app the way production does (`cds-serve`, which runs srv/server.ts). The other tests
// install the middleware themselves, so only this one notices if the bootstrap hook were removed.
test('started through cds-serve, a claimed admin without a row or with a disabled row is refused', async () => {
  const dbDir = mkdtempSync(join(tmpdir(), 'jod-boot-'));
  const child = spawn(process.execPath, ['test/boot-child.js'], {
    stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, BOOT_DB_DIR: dbDir },
  });
  try {
    let out = '';
    const output = () => out.slice(-1500);
    const url = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`the app did not start: ${out}`)), 60000);
      const fail = (error) => { clearTimeout(timer); reject(error); };
      const read = (chunk) => {
        out += chunk;
        const match = /^READY (\S+)/m.exec(out);
        if (match) { clearTimeout(timer); resolve(match[1]); }
      };
      child.stdout.on('data', read);
      child.stderr.on('data', (chunk) => { out += chunk; }); // kept for the error message
      child.on('error', fail);
      child.on('exit', (code) => fail(new Error(`the app stopped (${code}): ${out}`)));
    });
    const status = async (user) => (await globalThis.fetch(`${url}/odata/v4/audit/Events`, {
      headers: { authorization: `Basic ${Buffer.from(`${user}:`).toString('base64')}` },
      signal: globalThis.AbortSignal.timeout(15000), // a stuck app fails the test instead of hanging CI
    })).status;
    assert.equal(await status('rowed'), 200, `an admin in the table; the app said: ${output()}`);
    assert.equal(await status('ghost'), 403, 'claims admin, no row');
    assert.equal(await status('off'), 403, 'claims admin, row disabled');
    assert.equal(await status('anonymous'), 403, 'an account called anonymous, no row');
  } finally {
    child.removeAllListeners('exit');
    child.kill();
    if (child.exitCode === null && child.signalCode === null) { // the file is locked until the app has ended
      await new Promise((done) => child.once('exit', done).once('error', done));
    }
    rmSync(dbDir, { recursive: true, force: true, maxRetries: 5 });
  }
});
