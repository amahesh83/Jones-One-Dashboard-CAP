// The first admins and the super admins' company reach (decision 29, issue 116). A fresh environment has an empty
// access table; the start-up bootstrap makes the ids of `jod.admins` the first admins, once and audited. The ids of
// `jod.super_admins`, while they are enabled admins, hold every company in the live data, with no rows to keep up.
// Every id below is a made-up test id: real ids live only in the git-ignored deploy/*.mtaext.
import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { spawn } from 'node:child_process';
import { clearTimeout, setTimeout } from 'node:timers';
import test, { after } from 'node:test';
import cds from '@sap/cds';
import { heldCompanies, isNamedAdmin, isSuperAdmin, liveCompanies, namedAdmins, normalizeId, superAdmins } from '../srv/access.ts';
import { BOOTSTRAP_ACTOR, bootstrapAdmins } from '../srv/bootstrap.ts';
import { chosenCompanies } from '../srv/scope.ts';
import { addUser, grant, publishSynthetic, startServer } from './server.js';

const claim = { roles: ['DASH_Viewer', 'DASH_Admin'] }; // claims that must count for nothing
const KELVIN = '\u212Aate@example.test'; // looks like "kate@example.test"; Unicode lower-casing turns the first letter into "k"
const NBSP = '\u00A0kate@example.test'; // a no-break space in front; trim() would drop it
const users = {
  'Boss@Example.test': claim, 'ops@example.test': claim, plain: claim, viewer: claim, limited: claim, stranger: claim,
  'kate@example.test': claim, 'Kate@Example.test': claim, [KELVIN]: claim, [NBSP]: claim,
};
const { db, call, stop } = await startServer(users, { access: 'table' });
after(stop);
const { SELECT, UPDATE, DELETE, INSERT } = cds.ql;

const post = (user, action, body) => call(user, `access-admin/${action}`, {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
});
const rows = () => db.run(SELECT.from('jod.access.AppUsers').orderBy('user_id'));
const audit = () => db.run(SELECT.from('jod.audit.Events').where({ action: 'access' }).orderBy('at', 'ID'));
const codes = (response) => response.body.value.map((company) => company.code);
const settings = (admins, supers = []) => { cds.env.jod.admins = admins; cds.env.jod.super_admins = supers; };

async function reset() {
  for (const table of ['AppUsers', 'UserCompanies']) await db.run(DELETE.from(`jod.access.${table}`));
  await db.run(DELETE.from('jod.audit.Events'));
  settings([]);
}

// Companies S001 and S002 go live with the synthetic invoiced data.
await publishSynthetic(db);

test('names are matched ignoring case, blanks and repeats are dropped, and non-text is ignored', () => {
  assert.equal(normalizeId('Boss@Example.TEST'), 'boss@example.test');
  assert.equal(normalizeId(' Boss@Example.TEST'), ' boss@example.test', 'a sign-in id is never trimmed');
  // Blanks around an id in a deployment list are typing slips and go; the list holds the folded form.
  const env = { jod: { admins: ['Boss@Example.test', ' boss@example.TEST ', '', '  ', 7, null, 'ops@example.test'] } };
  assert.deepEqual(namedAdmins(env), ['boss@example.test', 'ops@example.test']);
  assert.equal(isNamedAdmin('BOSS@example.test', env), true);
  assert.equal(isNamedAdmin('toString', env), false);
  assert.equal(isNamedAdmin(undefined, env), false);
  assert.deepEqual(namedAdmins({}), []);
  assert.deepEqual(superAdmins({ jod: { super_admins: 'Solo@Example.test' } }), ['solo@example.test'], 'one id, not a list');
});

test('an empty access table and a named list: the bootstrap makes the named people the first admins, audited', async () => {
  await reset();
  settings(['Boss@Example.test', 'ops@example.test']);
  assert.deepEqual(await bootstrapAdmins(db), ['boss@example.test', 'ops@example.test']);
  assert.deepEqual((await rows()).map((r) => [r.user_id, r.role, !!r.enabled]),
    [['boss@example.test', 'admin', true], ['ops@example.test', 'admin', true]]);
  const trail = await audit();
  assert.equal(trail.length, 2);
  assert.ok(trail.every((row) => row.user_id === BOOTSTRAP_ACTOR && row.action === 'access'));
  assert.deepEqual(trail.map((row) => row.subject).sort(), ['boss@example.test', 'ops@example.test']);
  assert.match(trail[0].filter, /"before":null/);
  assert.match(trail[0].filter, /"via":"bootstrap"/);
});

test('the first admin signs in and works, though the sign-in id differs in case and the token claims nothing', async () => {
  await reset();
  settings(['boss@example.test']);
  await bootstrapAdmins(db);
  assert.equal((await call('Boss@Example.test', 'access-admin/Users')).status, 200);
  assert.equal((await call('plain', 'access-admin/Users')).status, 403, 'a claimed admin with no row is still refused');
  assert.equal((await post('Boss@Example.test', 'setUser', { user_id: 'Viewer', role: 'viewer', enabled: true })).status, 204);
  assert.ok((await rows()).some((r) => r.user_id === 'viewer'), 'ids are stored in lower case');
  const mention = (await audit()).find((row) => row.user_id === 'boss@example.test');
  assert.equal(mention?.subject, 'viewer', 'the audit trail holds the same lower-case id');
});

test('the bootstrap runs once: a second run changes nothing and adds no audit row', async () => {
  await reset();
  settings(['boss@example.test', 'ops@example.test']);
  await bootstrapAdmins(db);
  const [before, trail] = [JSON.stringify(await rows()), (await audit()).length];
  assert.deepEqual(await bootstrapAdmins(db), []);
  assert.deepEqual(await Promise.all([bootstrapAdmins(db), bootstrapAdmins(db)]), [[], []]);
  assert.equal(JSON.stringify(await rows()), before);
  assert.equal((await audit()).length, trail);
});

test('a person an admin removed or turned off is never added back while an admin exists', async () => {
  await reset();
  settings(['boss@example.test', 'ops@example.test']);
  await bootstrapAdmins(db);
  assert.equal((await post('Boss@Example.test', 'setUser', { user_id: 'ops@example.test', role: 'admin', enabled: false })).status, 204);
  const trail = (await audit()).length;
  assert.deepEqual(await bootstrapAdmins(db), []);
  assert.equal((await rows()).find((r) => r.user_id === 'ops@example.test').enabled, false);
  assert.equal((await audit()).length, trail);
  assert.equal((await post('Boss@Example.test', 'setUser', { user_id: 'ops@example.test', role: 'viewer', enabled: true })).status, 204);
  assert.deepEqual(await bootstrapAdmins(db), []);
  assert.equal((await rows()).find((r) => r.user_id === 'ops@example.test').role, 'viewer');
});

test('an empty list creates nobody, and nobody on the list means nobody else is made an admin', async () => {
  await reset();
  settings([]);
  assert.deepEqual(await bootstrapAdmins(db), []);
  assert.equal((await rows()).length, 0);
  assert.equal((await audit()).length, 0);
  settings(['', '  ', 42]);
  assert.deepEqual(await bootstrapAdmins(db), []);
  assert.equal((await rows()).length, 0);
});

test('with no enabled admin at all, the named people are put back, and that is audited with what was there', async () => {
  await reset();
  settings(['boss@example.test']);
  await addUser(db, 'boss@example.test', 'viewer', false); // an admin who lost the role and the access, with nobody left
  await addUser(db, 'plain', 'viewer'); // not on the list: untouched
  assert.deepEqual(await bootstrapAdmins(db), ['boss@example.test']);
  const all = await rows();
  assert.deepEqual(all.map((r) => [r.user_id, r.role, !!r.enabled]), [['boss@example.test', 'admin', true], ['plain', 'viewer', true]]);
  assert.match((await audit())[0].filter, /"before":\{"enabled":false,"role":"viewer"\}/);
});

test('a person who is on no list is never made an admin by the bootstrap, and a viewer stays one', async () => {
  await reset();
  settings(['boss@example.test']);
  await addUser(db, 'viewer', 'viewer');
  await bootstrapAdmins(db);
  assert.equal((await rows()).find((r) => r.user_id === 'viewer').role, 'viewer');
  assert.equal((await post('viewer', 'setUser', { user_id: 'viewer', role: 'admin', enabled: true })).status, 403);
});

test('a super admin holds every company in the live data with no company rows, and a company from a later load too', async () => {
  await reset();
  settings(['boss@example.test'], ['Boss@Example.test']);
  await bootstrapAdmins(db);
  assert.equal((await db.run(SELECT.from('jod.access.UserCompanies'))).length, 0, 'no company rows at all');
  assert.deepEqual(codes(await call('Boss@Example.test', 'companies/myCompanies()')), ['S001', 'S002']);
  assert.deepEqual(await chosenCompanies(db, 'boss@example.test', 'all'), ['S001', 'S002']);
  assert.deepEqual(await chosenCompanies(db, 'BOSS@example.test', 'S002'), ['S002']);
  // A later load brings in a company: it is covered as soon as it is live, with no change to the admin.
  await db.run(INSERT.into('jod.mart.Versions').entries({ measure: 'committed', version: 1, load_id: 'later', status: 'checked', problem: '', staged_at: new Date().toISOString() }));
  await db.run(INSERT.into('jod.mart.ControlTotals').entries({ measure: 'committed', version: 1, company_code: 'S777', period: '2026-02', basis: 'DOCUMENT', currency: 'JPY', lines: 1, total: '1' }));
  // Older than the synthetic invoiced publish, so the company names still come from that load.
  await db.run(INSERT.into('jod.mart.Active').entries({ measure: 'committed', version: 1, changed_at: '2000-01-01T00:00:00Z' }));
  assert.deepEqual(await liveCompanies(db), ['S001', 'S002', 'S777']);
  assert.deepEqual(codes(await call('Boss@Example.test', 'companies/myCompanies()')), ['S001', 'S002', 'S777']);
  // A version that is not live adds nothing.
  await db.run(INSERT.into('jod.mart.ControlTotals').entries({ measure: 'committed', version: 2, company_code: 'S888', period: '2026-02', basis: 'DOCUMENT', currency: 'JPY', lines: 1, total: '1' }));
  assert.deepEqual(await liveCompanies(db), ['S001', 'S002', 'S777']);
  await db.run(DELETE.from('jod.mart.ControlTotals').where({ measure: 'committed' }));
  await db.run(DELETE.from('jod.mart.Active').where({ measure: 'committed' }));
  await db.run(DELETE.from('jod.mart.Versions').where({ measure: 'committed' }));
});

test('a code that is not in the live data is refused, even for a super admin', async () => {
  await reset();
  settings(['boss@example.test'], ['boss@example.test']);
  await bootstrapAdmins(db);
  await assert.rejects(chosenCompanies(db, 'boss@example.test', 'S001,Q999'), { status: 403 });
  await assert.rejects(chosenCompanies(db, 'boss@example.test', ''), { status: 400 });
});

test('everyone else keeps their own rows: a viewer, an admin who is not a super admin, and a named admin who is not one', async () => {
  await reset();
  settings(['boss@example.test', 'ops@example.test'], ['boss@example.test']);
  await bootstrapAdmins(db);
  await addUser(db, 'viewer', 'viewer');
  await grant(db, 'viewer', 'S001');
  await addUser(db, 'limited', 'admin'); // an admin row for an id that is on no list
  await grant(db, 'limited', 'S002');
  assert.deepEqual(codes(await call('viewer', 'companies/myCompanies()')), ['S001']);
  assert.deepEqual(codes(await call('limited', 'companies/myCompanies()')), ['S002']);
  assert.equal((await call('ops@example.test', 'companies/myCompanies()')).status, 403, 'named but not super, no rows');
  assert.equal(await isSuperAdmin(db, 'ops@example.test'), false);
  assert.equal(await isSuperAdmin(db, 'limited'), false);
  assert.equal(await isSuperAdmin(db, 'boss@example.test'), true);
  assert.deepEqual(await heldCompanies(db, 'viewer'), ['S001']);
  assert.equal((await call('stranger', 'companies/myCompanies()')).status, 403, 'no row at all');
});

test('being on the super list is not enough: the row must be an enabled admin, and it counts on the next request', async () => {
  await reset();
  settings(['boss@example.test'], ['boss@example.test']);
  assert.equal((await call('Boss@Example.test', 'companies/myCompanies()')).status, 403, 'on the list, but no row yet');
  await bootstrapAdmins(db);
  assert.equal((await call('Boss@Example.test', 'companies/myCompanies()')).status, 200);
  for (const change of [{ enabled: false }, { role: 'viewer' }, { role: 'analyst' }, { role: 'technical' }]) {
    await db.run(UPDATE('jod.access.AppUsers').set({ role: 'admin', enabled: true }));
    assert.equal((await call('Boss@Example.test', 'companies/myCompanies()')).status, 200);
    await db.run(UPDATE('jod.access.AppUsers').set(change).where({ user_id: 'boss@example.test' }));
    assert.equal((await call('Boss@Example.test', 'companies/myCompanies()')).status, 403, JSON.stringify(change));
  }
  await db.run(UPDATE('jod.access.AppUsers').set({ role: 'admin', enabled: true }));
  settings(['boss@example.test'], []); // taken off the super list
  assert.equal((await call('Boss@Example.test', 'companies/myCompanies()')).status, 403, 'an admin with no company rows');
});

test('a super admin hands out any live company, to others and to themselves, and an ordinary admin still cannot', async () => {
  await reset();
  settings(['boss@example.test'], ['boss@example.test']);
  await bootstrapAdmins(db);
  await addUser(db, 'viewer', 'viewer');
  await addUser(db, 'limited', 'admin');
  assert.equal((await post('Boss@Example.test', 'setCompanies', { user_id: 'viewer', companies: ['S001', 'S002'] })).status, 204);
  assert.deepEqual(codes(await call('viewer', 'companies/myCompanies()')), ['S001', 'S002']);
  assert.equal((await post('Boss@Example.test', 'setCompanies', { user_id: 'limited', companies: ['S002'] })).status, 204);
  assert.equal((await post('Boss@Example.test', 'setCompanies', { user_id: 'viewer', companies: ['Q999'] })).status, 403, 'a code no load has');
  assert.equal((await post('Boss@Example.test', 'setCompanies', { user_id: 'viewer', companies: ['bad'] })).status, 400);
  // An ordinary admin grants only what they hold.
  assert.equal((await post('limited', 'setCompanies', { user_id: 'viewer', companies: ['S001'] })).status, 403);
  assert.equal((await post('limited', 'setCompanies', { user_id: 'viewer', companies: ['S002'] })).status, 204);
  assert.deepEqual(codes(await call('viewer', 'companies/myCompanies()')), ['S001', 'S002']);
  // The ordinary admin can take away the one they hold; the one they do not hold stays.
  assert.equal((await post('limited', 'setCompanies', { user_id: 'viewer', companies: [] })).status, 204);
  assert.deepEqual(codes(await call('viewer', 'companies/myCompanies()')), ['S001'], 'the one the ordinary admin could not touch stays');
});

test('a super admin can remove a company a person holds that is no longer in the live data, and raise a role at once', async () => {
  await reset();
  settings(['boss@example.test'], ['boss@example.test']);
  await bootstrapAdmins(db);
  await addUser(db, 'viewer', 'viewer');
  await grant(db, 'viewer', 'S001', 'Z999'); // Z999 is in no live data
  assert.equal((await post('Boss@Example.test', 'setCompanies', { user_id: 'viewer', companies: ['S001'] })).status, 204);
  assert.deepEqual((await db.run(SELECT.from('jod.access.UserCompanies').where({ user_id: 'viewer' }))).map((r) => r.company_code), ['S001']);
  await grant(db, 'viewer', 'Y888');
  assert.equal((await post('Boss@Example.test', 'setUser', { user_id: 'viewer', role: 'analyst', enabled: true })).status, 204, 'holds everything the person holds');
});

test('the company directory: a super admin reads every row, an ordinary admin only companies they hold', async () => {
  await reset();
  settings(['boss@example.test'], ['boss@example.test']);
  await bootstrapAdmins(db);
  await addUser(db, 'viewer', 'viewer');
  await grant(db, 'viewer', 'S001', 'Z999');
  await addUser(db, 'limited', 'admin');
  await grant(db, 'limited', 'S001');
  const seen = async (user) => (await call(user, 'access-admin/Companies')).body.value.map((r) => `${r.user_id}:${r.company_code}`).sort();
  assert.deepEqual(await seen('Boss@Example.test'), ['limited:S001', 'viewer:S001', 'viewer:Z999']);
  assert.deepEqual(await seen('limited'), ['limited:S001', 'viewer:S001']);
});

test('the audit trail is for the named list, whatever the case of the sign-in id', async () => {
  await reset();
  settings(['Boss@Example.test']);
  await bootstrapAdmins(db);
  await addUser(db, 'limited', 'admin');
  assert.equal((await call('Boss@Example.test', 'audit/Events')).status, 200);
  assert.equal((await call('limited', 'audit/Events')).status, 403, 'an admin who is not on the list');
});

test('the audit trail is the same for a super admin: it shows who changed what, and the bootstrap rows', async () => {
  await reset();
  settings(['boss@example.test'], ['boss@example.test']);
  await bootstrapAdmins(db);
  await post('Boss@Example.test', 'setUser', { user_id: 'viewer', role: 'viewer', enabled: true });
  await post('Boss@Example.test', 'setCompanies', { user_id: 'viewer', companies: ['S001'] });
  const trail = (await call('Boss@Example.test', 'audit/Events')).body.value.filter((row) => row.action === 'access');
  assert.deepEqual(trail.map((row) => row.user_id).sort(), ['boss@example.test', 'boss@example.test', BOOTSTRAP_ACTOR]);
});

// The only test that starts the app the way production does: the bootstrap must be hooked into `cds-serve`, with
// an EMPTY access table, and finish before the first request is answered.
test('started through cds-serve with an empty table, the named admins can use the app on the first request', async () => {
  const child = spawn(process.execPath, ['test/boot-first-admin-child.js'], { stdio: ['ignore', 'pipe', 'pipe'] });
  try {
    let out = '';
    const url = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`the app did not start: ${out}`)), 60000);
      const fail = (error) => { clearTimeout(timer); reject(error); };
      child.stdout.on('data', (chunk) => {
        out += chunk;
        const match = /^READY (\S+)/m.exec(out);
        if (match) { clearTimeout(timer); resolve(match[1]); }
      });
      child.stderr.on('data', (chunk) => { out += chunk; });
      child.on('error', fail);
      child.on('exit', (code) => fail(new Error(`the app stopped (${code}): ${out.slice(-1500)}`)));
    });
    const get = async (user, path) => {
      const response = await globalThis.fetch(`${url}/odata/v4/${path}`, {
        headers: { authorization: `Basic ${Buffer.from(`${user}:`).toString('base64')}` },
        signal: globalThis.AbortSignal.timeout(15000),
      });
      return { status: response.status, body: response.status === 200 ? await response.json() : null };
    };
    assert.equal((await get('First.Admin@Example.test', 'access-admin/Users')).status, 200, `the app said: ${out.slice(-1500)}`);
    assert.equal((await get('ghost', 'access-admin/Users')).status, 403, 'claims admin, no row');
    const users = (await get('First.Admin@Example.test', 'access-admin/Users')).body.value;
    assert.deepEqual(users.map((u) => [u.user_id, u.role, u.enabled]).sort(),
      [['first.admin@example.test', 'admin', true], ['second.admin@example.test', 'admin', true]]);
    const trail = (await get('First.Admin@Example.test', 'audit/Events')).body.value.filter((row) => row.action === 'access');
    assert.equal(trail.length, 2);
    assert.ok(trail.every((row) => row.user_id === BOOTSTRAP_ACTOR));
  } finally {
    child.removeAllListeners('exit');
    child.kill();
  }
});

// Review R1: a different person's sign-in id must never turn into a named admin's id. Only A to Z are folded and
// the sign-in id is not trimmed, so these two lookalikes stay what they are and find nothing.
test('lookalike sign-in ids (Kelvin sign, leading no-break space) never become a named admin', async () => {
  await reset();
  settings(['kate@example.test'], ['kate@example.test']);
  await bootstrapAdmins(db);
  assert.equal(normalizeId(KELVIN), KELVIN);
  assert.equal(normalizeId(NBSP), NBSP);
  assert.equal(normalizeId(KELVIN.toLowerCase()), 'kate@example.test', 'the very lower-casing that must not be used');
  for (const lookalike of [KELVIN, NBSP]) {
    assert.equal(isNamedAdmin(lookalike), false);
    assert.equal(await isSuperAdmin(db, lookalike), false);
    assert.equal(await heldCompanies(db, lookalike).then((held) => held.length), 0);
  }
  // The real id, in any ASCII case, is the named admin; the lookalikes are refused everywhere.
  for (const real of ['kate@example.test', 'Kate@Example.test']) {
    assert.equal((await call(real, 'audit/Events')).status, 200, real);
    assert.equal((await call(real, 'access-admin/Users')).status, 200, real);
  }
  for (const lookalike of [KELVIN, NBSP]) {
    assert.equal((await call(lookalike, 'audit/Events')).status, 403, JSON.stringify(lookalike));
    assert.equal((await call(lookalike, 'access-admin/Users')).status, 403, JSON.stringify(lookalike));
    assert.equal((await call(lookalike, 'companies/myCompanies()')).status, 403, JSON.stringify(lookalike));
  }
  // No user row was created for a lookalike either.
  assert.deepEqual((await rows()).map((r) => r.user_id), ['kate@example.test']);
});

test('an admin cannot add a lookalike id as a second copy of a named admin', async () => {
  await reset();
  settings(['kate@example.test', 'ops@example.test']);
  await bootstrapAdmins(db);
  assert.equal((await post('kate@example.test', 'setUser', { user_id: KELVIN, role: 'admin', enabled: true })).status, 403, 'not a named admin');
  assert.equal((await post('kate@example.test', 'setUser', { user_id: NBSP, role: 'viewer', enabled: true })).status, 400, 'surrounding blank');
});
