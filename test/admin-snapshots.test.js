// Snapshots and rollback (step 7.5, server part): admins only, one step back, atomic with its audit row, nothing deleted.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test, { after } from 'node:test';
import cds from '@sap/cds';
import { rollback } from '../srv/admin-snapshots.ts';
import { activeVersion, publishMeasure, rollbackMeasure, stageMeasure } from '../srv/publish.ts';
import { addUser, startServer } from './server.js';

const claim = { roles: ['DASH_Viewer', 'DASH_Admin'] }; // claims that must count for nothing
const { db, call, stop } = await startServer({ root: claim, viewer: claim, tech: claim, nobody: claim }, { access: 'table' });
after(stop);
await addUser(db, 'root', 'admin');
await addUser(db, 'viewer', 'viewer');
await addUser(db, 'tech', 'technical');

const { SELECT, INSERT } = cds.ql;
const json = { 'content-type': 'application/json' };
const rollbackCall = (user, measure) => call(user, 'snapshots/rollbackMeasure', { method: 'POST', headers: json, body: JSON.stringify({ measure }) });
const overview = async () => (await call('root', 'snapshots/overview()')).body.value;
const versions = async (measure) => (await call('root', `snapshots/versions(measure='${measure}')`)).body.value;
const audit = () => db.run(SELECT.from('jod.audit.Events').where({ action: 'config' }).orderBy('at'));
const active = (measure, on = db) => on.run(SELECT.from('jod.mart.Active').where({ measure }));

const group = (company, period = '2026-01') => ({ company_code: company, period, basis: 'LOCAL', currency: 'EUR', lines: 1, total: '1.00' });
// A staged version of a measure with the given groups, no CORE rows; wrong controls make it a failed one.
async function stage(on, measure, companies, controls = companies.map((c) => group(c))) {
  const load_id = randomUUID();
  await on.run(INSERT.into('jod.raw.Loads').entries({ load_id, source: 'synthetic', client: '300', loaded_at: new Date().toISOString() }));
  return stageMeasure(on, measure, load_id, controls, async () => companies.map((c) => group(c)));
}
async function publishTwo(on, measure) {
  const one = await stage(on, measure, ['S001']);
  await publishMeasure(on, measure, one.version);
  const two = await stage(on, measure, ['S001', 'S002']);
  await publishMeasure(on, measure, two.version);
  return [one.version, two.version];
}

test('only an admin may use it; a viewer, a technical user, a person with no row and no sign-in may not', async () => {
  await publishTwo(db, 'paid');
  for (const user of ['viewer', 'tech', 'nobody']) {
    assert.equal((await call(user, 'snapshots/overview()')).status, 403, user);
    assert.equal((await call(user, "snapshots/versions(measure='paid')")).status, 403, user);
    assert.equal((await rollbackCall(user, 'paid')).status, 403, user);
  }
  assert.equal((await rollbackCall(null, 'paid')).status, 401);
  assert.equal((await call(null, 'snapshots/overview()')).status, 401);
  assert.deepEqual((await active('paid'))[0].version, 2, 'nothing moved');
  assert.deepEqual(await audit(), []);
});

test('the overview shows what is live and whether a step back exists', async () => {
  await publishTwo(db, 'received').then(() => stage(db, 'lifecycle', ['S001'])); // staged, not published
  const first = await stage(db, 'open-commitment', ['S001']);
  await publishMeasure(db, 'open-commitment', first.version);
  const rows = await overview();
  assert.deepEqual(rows.map((r) => r.measure), ['open-commitment', 'paid', 'received'], 'only published measures, by name');
  const by = Object.fromEntries(rows.map((r) => [r.measure, r]));
  assert.deepEqual([by.paid.live_version, by.paid.previous_version, by.paid.can_roll_back], [2, 1, true]);
  assert.deepEqual([by['open-commitment'].live_version, by['open-commitment'].previous_version, by['open-commitment'].can_roll_back], [1, null, false]);
  assert.match(by.paid.live_since, /^\d{4}-\d\d-\d\dT/);
});

test('versions: newest first, live and previous marked, failed ones shown with the groups that differed', async () => {
  await stage(db, 'paid', ['S001', 'S002'], [group('S001'), group('S002', '2026-02')]); // version 3: failed
  const list = await versions('paid');
  assert.deepEqual(list.map((v) => v.version), [3, 2, 1]);
  assert.deepEqual(list.map((v) => v.status), ['failed', 'checked', 'checked']);
  assert.deepEqual(list.map((v) => [v.is_live, v.is_previous]), [[false, false], [true, false], [false, true]]);
  assert.match(list[0].problem, /^Control totals differ: S002 2026-01 LOCAL EUR; S002 2026-02 LOCAL EUR$/);
  assert.doesNotMatch(JSON.stringify(list), /1\.00/, 'never an amount');
  assert.match(list[1].loaded_at, /^\d{4}-\d\d-\d\dT/);
  assert.deepEqual(await versions('lifecycle'), (await versions('lifecycle')).map((v) => ({ ...v, is_live: false, is_previous: false })));
});

test('versions lists the newest 20 only, and a bad measure name is refused', async () => {
  for (let i = 0; i < 22; i += 1) await stage(db, 'po-counts', ['S001']);
  const list = await versions('po-counts');
  assert.equal(list.length, 20);
  assert.deepEqual(list.map((v) => v.version), Array.from({ length: 20 }, (_, i) => 22 - i));
  for (const bad of ['', 'Paid', '../x', 'a b', 'x'.repeat(21), '1abc']) {
    assert.equal((await call('root', `snapshots/versions(measure='${encodeURIComponent(bad)}')`)).status, 400, JSON.stringify(bad));
  }
});

test('rollback is refused, and changes and records nothing, when there is nothing to go back to or the name is wrong', async () => {
  const before = JSON.stringify([await active('open-commitment'), await audit()]);
  const one = await rollbackCall('root', 'open-commitment');
  assert.equal(one.status, 409, 'one version only');
  assert.equal(one.body.error.code, 'NoPreviousVersion');
  assert.match(one.body.error.message, /no earlier version/);
  const none = await rollbackCall('root', 'invoiced');
  assert.equal(none.status, 404, 'never published');
  assert.equal(none.body.error.code, 'NotPublished');
  for (const bad of ['', 'Paid', '../x', 'x'.repeat(21), 'paid ']) assert.equal((await rollbackCall('root', bad)).status, 400, JSON.stringify(bad));
  assert.equal((await call('root', 'snapshots/rollbackMeasure', { method: 'POST', headers: json, body: '{}' })).status, 400);
  assert.equal(JSON.stringify([await active('open-commitment'), await audit()]), before);
});

test('rollback goes one step back, is audited, deletes nothing, and a second one is refused', async () => {
  const kept = JSON.stringify(await db.run(SELECT.from('jod.mart.Versions').where({ measure: 'paid' })));
  assert.equal((await rollbackCall('root', 'paid')).status, 204);
  const [row] = await active('paid');
  assert.deepEqual([row.version, row.previous], [1, null]);
  assert.equal(await activeVersion(db, 'paid'), 1, 'readers see it on the next request');
  assert.equal(JSON.stringify(await db.run(SELECT.from('jod.mart.Versions').where({ measure: 'paid' }))), kept, 'no version removed');
  const [event] = await audit();
  assert.deepEqual([event.user_id, event.subject], ['root', 'snapshot:paid']);
  assert.equal(event.filter, '{"after":{"live":1},"before":{"live":2},"rollback":true,"setting":"snapshot:paid"}');
  assert.equal((await rollbackCall('root', 'paid')).status, 409);
  assert.equal((await audit()).length, 1);
  const after = await overview();
  assert.deepEqual(after.find((r) => r.measure === 'paid').can_roll_back, false);
  assert.deepEqual((await versions('paid')).map((v) => [v.version, v.is_live, v.is_previous]), [[3, false, false], [2, false, false], [1, true, false]]);
});

test('it gives the same result as rollbackMeasure', async () => {
  const twin = await cds.deploy(await cds.load('db')).to({ kind: 'sqlite', credentials: { url: ':memory:' } });
  twin.model = cds.compile.for.nodejs(await cds.load('db'));
  const live = await publishTwo(twin, 'paid');
  assert.equal(await rollbackMeasure(twin, 'paid'), live[0]);
  const [byPublish] = await active('paid', twin);
  const [byAdmin] = await active('paid');
  assert.deepEqual([byAdmin.version, byAdmin.previous], [byPublish.version, byPublish.previous]);
});

test('a rollback is rolled back with its audit row when the audit write fails', async () => {
  await publishTwo(db, 'timing-x'.slice(0, 6)); // 'timing' with two versions
  const before = JSON.stringify(await active('timing'));
  await db.run('CREATE TRIGGER audit_down BEFORE INSERT ON jod_audit_Events BEGIN SELECT RAISE(ABORT, \'audit down\'); END');
  try {
    const response = await rollbackCall('root', 'timing');
    assert.ok(response.status >= 500, `status ${response.status}`);
  } finally { await db.run('DROP TRIGGER audit_down'); }
  assert.equal(JSON.stringify(await active('timing')), before, 'no audit, no rollback');
  assert.equal((await rollbackCall('root', 'timing')).status, 204, 'works afterwards');
});

test('if the live version changes between the read and the move, nothing is changed', async () => {
  const [one, two] = await publishTwo(db, 'allocation');
  const racing = {
    run: async (query) => {
      if (query.UPDATE) await db.run(cds.ql.UPDATE('jod.mart.Active').set({ version: 99 }).where({ measure: 'allocation' }));
      return db.run(query);
    },
  };
  await assert.rejects(rollback(racing, 'root', 'allocation'), { status: 409 });
  assert.equal((await active('allocation'))[0].version, 99, 'the other change stands, ours did not happen');
  assert.ok(one < two);
});
