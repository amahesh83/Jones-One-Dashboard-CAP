// Users and access admin rules (step 7.1): admins only, one enabled admin always, nobody changes their own entry,
// every change audited, and a change counts on the very next request. Roles come from the access table.
import assert from 'node:assert/strict';
import test, { after } from 'node:test';
import cds from '@sap/cds';
import { setCompanies as setCompaniesRule, setUser as setUserRule } from '../srv/access-admin.ts';
import { addUser, grant, startServer } from './server.js';

const claim = { roles: ['DASH_Viewer', 'DASH_Admin'] }; // claims that must count for nothing
const { db, call, stop } = await startServer(
  { root: claim, boss: claim, viewer: claim, newbie: claim }, { access: 'table' });
after(stop);
cds.env.jod.admins = ['root', 'boss', 'other']; // the named admins (decision 26)
await addUser(db, 'root', 'admin');
await addUser(db, 'viewer', 'viewer');
await grant(db, 'viewer', 'S001');
await grant(db, 'root', 'S001', 'S002');

const post = (user, action, body) => call(user, `access-admin/${action}`, {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
});
const setUser = (user, body) => post(user, 'setUser', body);
const rows = () => db.run(cds.ql.SELECT.from('jod.access.AppUsers').orderBy('user_id'));
const audit = () => db.run(cds.ql.SELECT.from('jod.audit.Events').where({ action: 'access' }).orderBy('at'));

test('only an admin may use it; a viewer, a person with no row and no sign-in may not', async () => {
  const body = { user_id: 'x', role: 'viewer', enabled: true };
  assert.equal((await setUser('viewer', body)).status, 403);
  assert.equal((await setUser('newbie', body)).status, 403);
  assert.equal((await setUser(null, body)).status, 401);
  assert.equal((await call('viewer', 'access-admin/Users')).status, 403);
  assert.deepEqual((await rows()).map((r) => r.user_id), ['root', 'viewer']);
});

test('an admin adds a person, who can then use the app at once', async () => {
  assert.equal((await call('newbie', 'companies/myCompanies()')).status, 403);
  assert.equal((await setUser('root', { user_id: 'newbie', role: 'viewer', enabled: true })).status, 204);
  assert.equal((await post('root', 'setCompanies', { user_id: 'newbie', companies: ['S002', 'S002'] })).status, 204);
  const mine = await call('newbie', 'companies/myCompanies()');
  assert.deepEqual(mine.body.value.map((c) => c.code), ['S002']);
  assert.equal((await call('newbie', 'audit/Events')).status, 403, 'a viewer is not an admin');
});

test('turning a person off, or removing a company, counts on the next request', async () => {
  assert.equal((await setUser('root', { user_id: 'newbie', role: 'viewer', enabled: false })).status, 204);
  assert.equal((await call('newbie', 'companies/myCompanies()')).status, 403);
  assert.equal((await setUser('root', { user_id: 'newbie', role: 'viewer', enabled: true })).status, 204);
  assert.equal((await call('newbie', 'companies/myCompanies()')).status, 200, 'back, with the company');
  assert.equal((await post('root', 'setCompanies', { user_id: 'newbie', companies: [] })).status, 204);
  assert.equal((await call('newbie', 'companies/myCompanies()')).status, 403, 'no company, no access');
});

test('bad input is refused and changes nothing', async () => {
  const before = JSON.stringify(await rows());
  for (const body of [
    { user_id: '', role: 'viewer' }, { user_id: '  ', role: 'viewer' }, { role: 'viewer' },
    { user_id: 'x', role: 'root' }, { user_id: 'x', role: 'Admin' }, { user_id: 'x' },
    { user_id: 'x', role: 'viewer', enabled: 'yes' }, { user_id: 'x'.repeat(256), role: 'viewer' },
  ]) assert.equal((await setUser('root', body)).status, 400, JSON.stringify(body).slice(0, 60));
  for (const companies of [['TOOLONG'], ['S 1'], ["S1'"], ['']]) {
    assert.equal((await post('root', 'setCompanies', { user_id: 'newbie', companies })).status, 400, companies.join());
  }
  assert.equal((await post('root', 'setCompanies', { user_id: 'nobody-here', companies: ['S001'] })).status, 404);
  assert.equal(JSON.stringify(await rows()), before);
});

test('nobody changes their own entry', async () => {
  for (const body of [{ role: 'viewer', enabled: true }, { role: 'admin', enabled: false }, { role: 'admin', enabled: true }]) {
    assert.equal((await setUser('root', { user_id: 'root', ...body })).status, 403);
  }
  assert.deepEqual((await rows()).find((r) => r.user_id === 'root'), { user_id: 'root', role: 'admin', enabled: true });
});

const reset = async () => {
  await db.run(cds.ql.DELETE.from('jod.access.AppUsers'));
  await db.run(cds.ql.DELETE.from('jod.access.UserCompanies'));
  await grant(db, 'root', 'S001', 'S002');
  await grant(db, 'viewer', 'S001');
  await addUser(db, 'root', 'admin');
  await addUser(db, 'boss', 'admin');
};

test('with two enabled admins one may be demoted or turned off by the other, not by themselves', async () => {
  await reset();
  assert.equal((await setUser('boss', { user_id: 'boss', role: 'viewer', enabled: true })).status, 403);
  assert.equal((await setUser('boss', { user_id: 'root', role: 'viewer', enabled: true })).status, 204);
  assert.equal((await setUser('root', { user_id: 'boss', role: 'viewer', enabled: true })).status, 403, 'root is a viewer now');
  await reset();
  assert.equal((await setUser('boss', { user_id: 'root', role: 'admin', enabled: false })).status, 204);
  assert.equal((await call('root', 'audit/Events')).status, 403, 'a turned-off admin is out at once');
});

test('the last enabled admin cannot be demoted or turned off, by the rule itself', async () => {
  // Through the service an admin cannot reach their own entry, so the rule is tested directly, as a later
  // sign-in that skips the table (or two requests at once) could reach it.
  await reset();
  await db.run(cds.ql.UPDATE('jod.access.AppUsers').set({ enabled: false }).where({ user_id: 'boss' }));
  cds.env.jod.access = 'token'; // in table mode a caller without an admin row is refused before this rule
  after(() => { cds.env.jod.access = 'table'; });
  await assert.rejects(setUserRule(db, 'someone-else', { user_id: 'root', role: 'viewer', enabled: true }), { status: 409 });
  await assert.rejects(setUserRule(db, 'someone-else', { user_id: 'root', role: 'admin', enabled: false }), { status: 409 });
  await setUserRule(db, 'someone-else', { user_id: 'root', role: 'admin', enabled: true }); // unchanged is fine
  await setUserRule(db, 'someone-else', { user_id: 'boss', role: 'admin', enabled: true }); // a second admin
  await setUserRule(db, 'someone-else', { user_id: 'root', role: 'viewer', enabled: true }); // now one may go
  assert.equal((await rows()).find((r) => r.user_id === 'root').role, 'viewer');
  cds.env.jod.access = 'table';
});

// SQLite takes one change at a time, so HANA's row lock is stood in for: a locking read waits until the change
// that holds the lock has ended. Without the lock both calls pass their checks and no admin is left.
test('two admins demoting each other at once leave one admin', async () => {
  await reset();
  let free = Promise.resolve();
  const change = async (actor, target) => {
    let release;
    const locking = {
      run: async (query) => {
        if (query.SELECT?.forUpdate && !release) {
          const earlier = free;
          free = new Promise((done) => { release = done; });
          await earlier;
        }
        return db.run(query);
      },
    };
    try {
      await setUserRule(locking, actor, { user_id: target, role: 'viewer', enabled: true });
    } finally {
      release?.();
    }
  };
  const [one, two] = await Promise.allSettled([change('root', 'boss'), change('boss', 'root')]);
  assert.deepEqual([one.status, two.status].sort(), ['fulfilled', 'rejected']);
  assert.equal((one.reason ?? two.reason).status, 403, 'the second caller is no longer an admin');
  assert.equal((await rows()).filter((r) => r.role === 'admin' && r.enabled).length, 1);
});

test('an admin grants only companies they have themselves, to others and to themselves', async () => {
  await reset();
  await setUser('root', { user_id: 'away', role: 'viewer', enabled: true });
  const companies = () => db.run(cds.ql.SELECT.from('jod.access.UserCompanies').orderBy('user_id', 'company_code'));
  const before = JSON.stringify(await companies());
  const count = (await audit()).length;
  assert.equal((await post('root', 'setCompanies', { user_id: 'away', companies: ['S001', 'S009'] })).status, 403);
  assert.equal((await post('root', 'setCompanies', { user_id: 'root', companies: ['S001', 'S009'] })).status, 403);
  assert.equal((await post('boss', 'setCompanies', { user_id: 'away', companies: ['S001'] })).status, 403, 'boss has none');
  assert.equal(JSON.stringify(await companies()), before);
  assert.equal((await audit()).length, count);
  assert.equal((await post('root', 'setCompanies', { user_id: 'away', companies: ['S001'] })).status, 204);
});

test('a caller who is no longer an admin changes no company list, even mid-request', async () => {
  await reset();
  await db.run(cds.ql.UPDATE('jod.access.AppUsers').set({ role: 'viewer' }).where({ user_id: 'root' }));
  await assert.rejects(setCompaniesRule(db, 'root', 'boss', ['S001']), { status: 403 });
});

test('a long company list is recorded in full over several rows, and one company can still be removed', async () => {
  await reset();
  const many = Array.from({ length: 250 }, (_, i) => String(1000 + i));
  await grant(db, 'root', ...many);
  const count = (await audit()).length;
  assert.equal((await post('root', 'setCompanies', { user_id: 'boss', companies: many })).status, 204);
  const recorded = (await audit()).slice(count).map((e) => JSON.parse(e.filter));
  assert.equal(recorded.length, 3);
  assert.deepEqual(recorded.flatMap((r) => r.added).sort(), many);
  assert.equal((await post('root', 'setCompanies', { user_id: 'boss', companies: many.slice(1) })).status, 204);
  const last = (await audit()).map((e) => JSON.parse(e.filter)).filter((f) => f.removed?.length);
  assert.deepEqual(last.at(-1), { added: [], removed: ['1000'], user: 'boss' });
  const soFar = (await audit()).length;
  assert.equal((await post('root', 'setCompanies', { user_id: 'boss', companies: [] })).status, 204);
  const emptied = (await audit()).slice(soFar).flatMap((e) => JSON.parse(e.filter).removed);
  assert.deepEqual(emptied.sort(), many.slice(1), 'every removed code is recorded once');
});

test('raising a role needs every company the person holds; lowering it does not', async () => {
  await reset();
  await setUser('root', { user_id: 'other', role: 'viewer', enabled: true });
  await grant(db, 'other', 'S009');
  assert.equal((await setUser('root', { user_id: 'other', role: 'admin', enabled: true })).status, 403);
  assert.equal((await setUser('root', { user_id: 'other', role: 'analyst', enabled: true })).status, 403);
  assert.equal((await rows()).find((r) => r.user_id === 'other').role, 'viewer');
  await db.run(cds.ql.UPDATE('jod.access.AppUsers').set({ role: 'technical' }).where({ user_id: 'other' }));
  assert.equal((await setUser('root', { user_id: 'other', role: 'viewer', enabled: true })).status, 204);
});

test('if the audit row cannot be written, the change does not happen', async () => {
  await reset();
  const before = JSON.stringify(await rows());
  const count = (await audit()).length;
  let broken = true;
  db.before('CREATE', 'jod.audit.Events', () => { if (broken) throw new Error('audit is down'); });
  try {
    assert.equal((await setUser('root', { user_id: 'late', role: 'viewer', enabled: true })).status, 500);
  } finally {
    broken = false;
  }
  assert.equal(JSON.stringify(await rows()), before);
  assert.equal((await audit()).length, count);
});

test('turning someone on again needs every company they hold', async () => {
  await reset();
  await setUser('root', { user_id: 'gone', role: 'viewer', enabled: false });
  await grant(db, 'gone', 'S009');
  const count = (await audit()).length;
  assert.equal((await setUser('root', { user_id: 'gone', role: 'viewer', enabled: true })).status, 403);
  assert.equal((await rows()).find((r) => r.user_id === 'gone').enabled, false);
  assert.equal((await audit()).length, count);
  const held = async () => (await db.run(cds.ql.SELECT.from('jod.access.UserCompanies').where({ user_id: 'gone' }))).map((r) => r.company_code).sort();
  assert.equal((await post('root', 'setCompanies', { user_id: 'gone', companies: ['S001'] })).status, 204);
  assert.deepEqual(await held(), ['S001', 'S009'], 'a company the admin does not hold stays');
  assert.equal((await setUser('root', { user_id: 'gone', role: 'viewer', enabled: true })).status, 403);
  await grant(db, 'root', 'S009');
  assert.equal((await post('root', 'setCompanies', { user_id: 'gone', companies: ['S001'] })).status, 204);
  assert.deepEqual(await held(), ['S001']);
  assert.equal((await setUser('root', { user_id: 'gone', role: 'viewer', enabled: true })).status, 204);
});

test('an admin reads only rows of companies they hold, counts included', async () => {
  await reset();
  await setUser('root', { user_id: 'peer', role: 'viewer', enabled: true });
  await grant(db, 'peer', 'S001', 'Z999');
  const { body: seen } = await call('root', 'access-admin/Companies?$count=true');
  assert.ok(seen.value.some((r) => r.user_id === 'peer'));
  assert.ok(seen.value.every((r) => r.company_code !== 'Z999'));
  assert.equal(seen['@odata.count'], seen.value.length);
  assert.equal((await call('root', "access-admin/Companies(user_id='peer',company_code='Z999')")).status, 404);
  assert.deepEqual((await call('boss', 'access-admin/Companies')).body.value, [], 'boss holds none');
});

test('the two lists can only be read: a direct write changes nothing', async () => {
  await reset();
  const before = JSON.stringify(await rows());
  const json = { 'content-type': 'application/json' };
  for (const [method, path, body] of [
    ['POST', 'access-admin/Users', { user_id: 'x', role: 'admin' }],
    ['PATCH', "access-admin/Users('root')", { role: 'viewer' }],
    ['DELETE', "access-admin/Users('boss')"],
    ['POST', 'access-admin/Companies', { user_id: 'root', company_code: 'S009' }],
    ['DELETE', "access-admin/Companies(user_id='root',company_code='S001')"],
  ]) {
    const reply = await call('root', path, { method, headers: json, body: body && JSON.stringify(body) });
    assert.equal(reply.status, 405, `${method} ${path}`);
  }
  assert.equal(JSON.stringify(await rows()), before);
});

test('left out, enabled stays as it was; a name with spaces and a lower-case company code are refused', async () => {
  await reset();
  await setUser('root', { user_id: 'away', role: 'viewer', enabled: false });
  assert.equal((await setUser('root', { user_id: 'away', role: 'analyst' })).status, 204);
  assert.deepEqual((await rows()).find((r) => r.user_id === 'away'), { user_id: 'away', role: 'analyst', enabled: false });
  assert.equal((await setUser('root', { user_id: ' boss', role: 'viewer' })).status, 400);
  assert.equal((await post('root', 'setCompanies', { user_id: 'away', companies: ['s003'] })).status, 400);
});
test('every change is audited with who, whom, before and after, and nothing else', async () => {
  await reset();
  const events = await audit();
  assert.ok(events.length >= 6);
  for (const event of events) {
    assert.ok(event.at && event.user_id && event.subject);
    assert.deepEqual([event.row_count, event.filter_hash, event.version], [null, null, null]);
  }
  const added = events.find((e) => e.subject === 'newbie' && JSON.parse(e.filter).after?.role === 'viewer');
  assert.equal(added.user_id, 'root');
  assert.deepEqual(JSON.parse(added.filter), { after: { enabled: true, role: 'viewer' }, before: null, user: 'newbie' });
  const companies = events.find((e) => e.filter.includes('"added"'));
  assert.deepEqual(JSON.parse(companies.filter), { added: ['S002'], removed: [], user: 'newbie' });
  const named = events.flatMap((e) => { const f = JSON.parse(e.filter); return [...(f.added ?? []), ...(f.removed ?? [])]; });
  const missing = [...new Set(named)].filter((code) => !['S001', 'S002'].includes(code));
  if (missing.length) await grant(db, 'root', ...missing); // the trail opens only to someone with every company in it
  assert.equal((await call('root', 'audit/Events?$filter=action eq \'access\'')).body.value.length, events.length);
});

test('a refused change leaves no audit row', async () => {
  const count = (await audit()).length;
  await setUser('root', { user_id: 'root', role: 'viewer', enabled: true });
  await setUser('root', { user_id: 'x', role: 'root', enabled: true });
  assert.equal((await audit()).length, count);
});

test('the admin role goes only to a named admin', async () => {
  await reset();
  const make = (user_id, enabled = true) => setUser('root', { user_id, role: 'admin', enabled });
  assert.equal((await make('stranger')).status, 403);
  assert.equal((await make('stranger', false)).status, 403);
  assert.equal((await make('other')).status, 204);
  const named = cds.env.jod.admins;
  try {
    cds.env.jod.admins = undefined;
    assert.equal((await make('late')).status, 403, 'no list, no new admin');
    assert.equal((await make('boss', false)).status, 204, 'an admin can still be turned off');
    assert.equal((await make('boss')).status, 403, 'and not on again without the list');
  } finally {
    cds.env.jod.admins = named;
  }
  assert.ok(!(await rows()).some((r) => r.user_id === 'stranger' || r.user_id === 'late'));
});

test('the audit trail opens only to an admin who has every company in use', async () => {
  await reset();
  await db.run(cds.ql.DELETE.from('jod.audit.Events')); // what earlier tests recorded
  await db.run(cds.ql.DELETE.from('jod.access.UserCompanies'));
  await grant(db, 'root', 'S001', 'S009');
  await grant(db, 'boss', 'S001');
  assert.equal((await call('root', 'audit/Events')).status, 200);
  for (const path of ['audit/Events', 'audit/Events/$count', "audit/Events?$filter=contains(filter,'S009')"]) {
    assert.equal((await call('boss', path)).status, 403, path);
  }
  const batch = await call('boss', 'audit/$batch', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ requests: [{ id: '1', method: 'GET', url: 'Events' }] }),
  });
  assert.equal(batch.body.responses[0].status, 403);
});
test('a company only in loaded data, or only in an old access change, still closes the audit trail', async () => {
  await reset();
  await db.run(cds.ql.DELETE.from('jod.audit.Events'));
  await grant(db, 'boss', 'S001', 'S002');
  const open = async (user) => (await call(user, 'audit/Events')).status;
  assert.equal(await open('boss'), 200);

  await db.run(cds.ql.INSERT.into('jod.mart.ControlTotals').entries({ measure: 'invoiced', version: 99,
    company_code: 'S777', period: '2026-01', basis: 'LOCAL', currency: 'JPY', lines: 1, total: '1' }));
  assert.equal(await open('boss'), 403, 'in loaded data');
  await grant(db, 'boss', 'S777');
  assert.equal(await open('boss'), 200);

  await grant(db, 'root', 'S888');
  await addUser(db, 'viewer', 'viewer');
  assert.equal((await post('root', 'setCompanies', { user_id: 'viewer', companies: ['S888'] })).status, 204);
  assert.equal((await post('root', 'setCompanies', { user_id: 'viewer', companies: [] })).status, 204);
  await db.run(cds.ql.DELETE.from('jod.access.UserCompanies').where({ company_code: 'S888' }));
  assert.equal(await open('boss'), 403, 'retired, but still named in the trail');
  await grant(db, 'boss', 'S888');
  assert.equal(await open('boss'), 200);
});