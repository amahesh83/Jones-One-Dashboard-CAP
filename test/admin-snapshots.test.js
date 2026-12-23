// Snapshots and rollback (step 7.5, server part): admins only, one step back, atomic with its audit row, nothing deleted.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test, { after } from 'node:test';
import cds from '@sap/cds';
import { republish, rollback } from '../srv/admin-snapshots.ts';
import { activeVersion, publishMeasure, rollbackChain, rollbackMeasure, stageMeasure } from '../srv/publish.ts';
import { addUser, startServer } from './server.js';

const claim = { roles: ['DASH_Viewer', 'DASH_Admin'] }; // claims that must count for nothing
const { db, call, stop } = await startServer({ root: claim, viewer: claim, tech: claim, nobody: claim }, { access: 'table' });
after(stop);
await addUser(db, 'root', 'admin');
await addUser(db, 'viewer', 'viewer');
await addUser(db, 'tech', 'technical');

const { SELECT, INSERT } = cds.ql;
const json = { 'content-type': 'application/json' };
const rollbackRequest = (user, data) => call(user, 'snapshots/rollbackMeasure', { method: 'POST', headers: json, body: JSON.stringify(data) });
const rollbackCall = (user, measure, live = 2, target = 1) => rollbackRequest(user, {
  measure, expected_live_version: live, expected_target_version: target,
});
const overview = async () => (await call('root', 'snapshots/overview()')).body.value;
const versions = async (measure) => (await call('root', `snapshots/versions(measure='${measure}')`)).body.value;
// Only the rollback rows: setting changes are 'config' rows too.
const audit = () => db.run(SELECT.from('jod.audit.Events').where({ action: 'config', subject: { like: 'snapshot:%' } }).orderBy('at'));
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

// paid: versions 1 and 2 published (see the first test), 3 staged but failed, 4 published. Live 4, chain 2 then 1.
const publishFourth = async () => {
  await stage(db, 'paid', ['S001', 'S002'], [group('S001'), group('S002', '2026-02')]); // version 3: failed
  const four = await stage(db, 'paid', ['S001', 'S002']);
  await publishMeasure(db, 'paid', four.version);
  return four.version;
};

test('the overview shows what is live, the versions an admin can go back to, and whether a step back exists', async () => {
  await publishTwo(db, 'received');
  const first = await stage(db, 'open-commitment', ['S001']);
  await publishMeasure(db, 'open-commitment', first.version);
  await stage(db, 'lifecycle', ['S001']); // staged, not published
  const four = await publishFourth();
  assert.equal(four, 4);
  const rows = await overview();
  assert.deepEqual(rows.map((r) => r.measure), ['open-commitment', 'paid', 'received'], 'only published measures, by name');
  const by = Object.fromEntries(rows.map((r) => [r.measure, r]));
  assert.deepEqual([by.paid.live_version, by.paid.previous_version, by.paid.rollback_targets, by.paid.can_roll_back], [4, 2, [2, 1], true]);
  assert.deepEqual([by.received.live_version, by.received.rollback_targets], [2, [1]]);
  assert.deepEqual([by['open-commitment'].live_version, by['open-commitment'].previous_version, by['open-commitment'].rollback_targets, by['open-commitment'].can_roll_back], [1, null, [], false]);
  assert.match(by.paid.live_since, /^\d{4}-\d\d-\d\dT/);
});

test('versions: newest first, live, next step and reachable ones marked, failed ones shown with the groups that differed', async () => {
  const list = await versions('paid');
  assert.deepEqual(list.map((v) => v.version), [4, 3, 2, 1]);
  assert.deepEqual(list.map((v) => v.status), ['checked', 'failed', 'checked', 'checked']);
  assert.deepEqual(list.map((v) => [v.is_live, v.is_previous, v.is_rollback_target]),
    [[true, false, false], [false, false, false], [false, true, true], [false, false, true]]);
  assert.match(list[1].problem, /^Control totals differ: S002 2026-01 LOCAL EUR; S002 2026-02 LOCAL EUR$/);
  // Not preceded by a digit, so a clock time such as 14:38:51.007 is not mistaken for the amount 1.00 (a following digit is left open: 1.000 is how a 3-decimal currency prints).
  assert.doesNotMatch(JSON.stringify(list), /(?<!\d)1\.00/, 'never an amount');
  assert.match(list[0].loaded_at, /^\d{4}-\d\d-\d\dT/);
  const unpublished = await versions('lifecycle');
  assert.ok(unpublished.length === 1 && unpublished.every((v) => !v.is_live && !v.is_previous && !v.is_rollback_target));
});

test('the rollback steps setting cuts the offer: 1 offers only the next step back, and it is a setting like any other', async () => {
  const setting = (value) => call('root', 'settings/set', { method: 'POST', headers: json, body: JSON.stringify({ name: 'snapshots.rollback_steps', value }) });
  assert.equal((await setting('1')).status, 204);
  assert.deepEqual((await overview()).find((r) => r.measure === 'paid').rollback_targets, [2]);
  assert.deepEqual((await versions('paid')).map((v) => v.is_rollback_target), [false, false, true, false]);
  for (const bad of ['0', '6', '2.5', '"2"']) assert.equal((await setting(bad)).status, 400, bad);
  assert.equal((await setting('2')).status, 204);
  assert.deepEqual((await overview()).find((r) => r.measure === 'paid').rollback_targets, [2, 1]);
  assert.deepEqual(await rollbackChain(db, 'paid'), [2, 1], 'the chain itself is not cut, only the offer');
  await call('root', 'settings/reset', { method: 'POST', headers: json, body: JSON.stringify({ name: 'snapshots.rollback_steps' }) });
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
  const one = await rollbackCall('root', 'open-commitment', 1, 2);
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

test('rollback can be repeated, each step audited, nothing is deleted, and the chain ends with a refusal', async () => {
  const kept = JSON.stringify(await db.run(SELECT.from('jod.mart.Versions').where({ measure: 'paid' })));
  assert.equal((await rollbackCall('root', 'paid', 4, 2)).status, 204);
  let [row] = await active('paid');
  assert.deepEqual([row.version, row.previous], [2, 1]);
  assert.equal(await activeVersion(db, 'paid'), 2, 'readers see it on the next request');
  assert.deepEqual((await overview()).find((r) => r.measure === 'paid').rollback_targets, [1]);
  assert.equal((await rollbackCall('root', 'paid', 4, 2)).status, 409, 'repeat needs a fresh pair');
  assert.equal((await rollbackCall('root', 'paid', 2, 1)).status, 204);
  [row] = await active('paid');
  assert.deepEqual([row.version, row.previous], [1, null]);
  assert.equal(JSON.stringify(await db.run(SELECT.from('jod.mart.Versions').where({ measure: 'paid' }))), kept, 'no version removed');
  const [first, second] = await audit();
  assert.deepEqual([first.user_id, first.subject], ['root', 'snapshot:paid']);
  assert.equal(first.filter, '{"after":{"live":2},"before":{"live":4},"rollback":true,"setting":"snapshot:paid"}');
  assert.equal(second.filter, '{"after":{"live":1},"before":{"live":2},"rollback":true,"setting":"snapshot:paid"}');
  assert.equal((await rollbackCall('root', 'paid')).status, 409);
  assert.equal((await audit()).length, 2);
  const history = await db.run(SELECT.from('jod.mart.ActiveHistory').where({ measure: 'paid' }).orderBy('seq'));
  assert.deepEqual(history.map((h) => [h.version, h.action]),
    [[1, 'published'], [2, 'published'], [4, 'published'], [2, 'rolled-back'], [1, 'rolled-back']]);
  assert.deepEqual((await versions('paid')).map((v) => [v.version, v.is_live]), [[4, false], [3, false], [2, false], [1, true]]);
});

test('it gives the same result as rollbackMeasure', async () => {
  const twin = await cds.deploy(await cds.load('db')).to({ kind: 'sqlite', credentials: { url: ':memory:' } });
  twin.model = cds.compile.for.nodejs(await cds.load('db'));
  await publishTwo(twin, 'allocation');
  await rollbackMeasure(twin, 'allocation');
  await publishTwo(db, 'allocation');
  assert.equal((await rollbackCall('root', 'allocation')).status, 204);
  const [byPublish] = await active('allocation', twin);
  const [byAdmin] = await active('allocation');
  assert.deepEqual([byAdmin.version, byAdmin.previous], [byPublish.version, byPublish.previous]);
  const rows = (on) => on.run(SELECT.from('jod.mart.ActiveHistory').where({ measure: 'allocation' }).orderBy('seq'))
    .then((list) => list.map((h) => [h.seq, h.version, h.action]));
  assert.deepEqual(await rows(db), await rows(twin));
});

test('a rollback is rolled back with its audit row and its history row when the audit write fails', async () => {
  await publishTwo(db, 'timing');
  const state = async () => JSON.stringify([await active('timing'), await db.run(SELECT.from('jod.mart.ActiveHistory').where({ measure: 'timing' }))]);
  const before = await state();
  await db.run('CREATE TRIGGER audit_down BEFORE INSERT ON jod_audit_Events BEGIN SELECT RAISE(ABORT, \'audit down\'); END');
  try {
    const response = await rollbackCall('root', 'timing');
    assert.ok(response.status >= 500, `status ${response.status}`);
  } finally { await db.run('DROP TRIGGER audit_down'); }
  assert.equal(await state(), before, 'no audit, no rollback');
  assert.equal((await rollbackCall('root', 'timing')).status, 204, 'works afterwards');
});

test('the action refuses an omitted, invalid or stale version pair without changing pointer, history or audit', async () => {
  await publishTwo(db, 'committed');
  const history = () => db.run(SELECT.from('jod.mart.ActiveHistory').where({ measure: 'committed' }).orderBy('seq'));
  const before = [await active('committed'), await history(), await audit()];
  for (const pair of [{}, { expected_live_version: 2 }, { expected_target_version: 1 },
    { expected_live_version: 2, expected_target_version: null }, { expected_live_version: 0, expected_target_version: 1 },
    { expected_live_version: 2.5, expected_target_version: 1 }]) {
    assert.equal((await rollbackRequest('root', { measure: 'committed', ...pair })).status, 400);
  }
  for (const [live, target] of [[3, 1], [2, 3], [2, 2]]) {
    const response = await rollbackCall('root', 'committed', live, target);
    assert.equal(response.status, 409);
    assert.equal(response.body.error.code, 'VersionChanged');
  }
  assert.deepEqual([await active('committed'), await history(), await audit()], before);
});

test('the update refuses if either member of the confirmed pair changes after the server read', async () => {
  for (const [measure, change] of [['fiscal-periods', { version: 99 }], ['lifecycle', { previous: 99 }]]) {
    const [target, live] = await publishTwo(db, measure);
    const history = () => db.run(SELECT.from('jod.mart.ActiveHistory').where({ measure }).orderBy('seq'));
    const [[pointer], moves, events] = [await active(measure), await history(), await audit()];
    const racing = {
      run: async (query) => {
        if (query.UPDATE) await db.run(cds.ql.UPDATE('jod.mart.Active').set(change).where({ measure }));
        return db.run(query);
      },
    };
    await assert.rejects(rollback(racing, 'root', measure, live, target), { status: 409, code: 'VersionChanged' });
    assert.deepEqual(await active(measure), [{ ...pointer, ...change }], 'only the concurrent change stands');
    assert.deepEqual(await history(), moves, 'no rollback history row');
    assert.deepEqual(await audit(), events, 'no rollback audit row');
  }
});

// AUD-28: a rollback could only be undone by a new load.
const republishRequest = (user, data) => call(user, 'snapshots/republishMeasure', { method: 'POST', headers: json, body: JSON.stringify(data) });
const republishCall = (user, measure, live, target) => republishRequest(user, {
  measure, expected_live_version: live, expected_target_version: target,
});
const offer = async (measure) => (await overview()).find((r) => r.measure === measure);
const state = async (measure) => JSON.stringify([await active(measure), await audit(),
  await db.run(SELECT.from('jod.mart.ActiveHistory').where({ measure }).orderBy('seq'))]);

test('only an admin may publish a rolled-back version again', async () => {
  await publishTwo(db, 'republish-a');
  assert.equal((await rollbackCall('root', 'republish-a')).status, 204);
  const before = await state('republish-a');
  for (const user of ['viewer', 'tech', 'nobody']) assert.equal((await republishCall(user, 'republish-a', 1, 2)).status, 403, user);
  assert.equal((await republishCall(null, 'republish-a', 1, 2)).status, 401);
  assert.equal(await state('republish-a'), before);
});

test('rolled-back versions are published again one at a time, each audited, and can be rolled back again', async () => {
  await publishTwo(db, 'republish-b');
  const three = await stage(db, 'republish-b', ['S001', 'S002']);
  await publishMeasure(db, 'republish-b', three.version);
  assert.equal((await offer('republish-b')).republish_version, null);
  assert.equal((await rollbackCall('root', 'republish-b', 3, 2)).status, 204);
  assert.equal((await rollbackCall('root', 'republish-b', 2, 1)).status, 204);
  assert.equal((await offer('republish-b')).republish_version, 2);
  const events = (await audit()).length;
  assert.equal((await republishCall('root', 'republish-b', 1, 2)).status, 204);
  assert.deepEqual([await activeVersion(db, 'republish-b'), (await offer('republish-b')).republish_version], [2, 3]);
  assert.equal((await republishCall('root', 'republish-b', 2, 3)).status, 204);
  const [pointer] = await active('republish-b');
  assert.deepEqual([pointer.version, pointer.previous], [3, 2]);
  const after = await offer('republish-b');
  assert.deepEqual([after.republish_version, after.rollback_targets], [null, [2, 1]]);
  const added = (await audit()).slice(events);
  assert.deepEqual(added.map((e) => [e.user_id, e.subject, e.filter]), [
    ['root', 'snapshot:republish-b', '{"after":{"live":2},"before":{"live":1},"republish":true,"setting":"snapshot:republish-b"}'],
    ['root', 'snapshot:republish-b', '{"after":{"live":3},"before":{"live":2},"republish":true,"setting":"snapshot:republish-b"}'],
  ]);
  assert.equal((await rollbackCall('root', 'republish-b', 3, 2)).status, 204);
  assert.equal((await offer('republish-b')).republish_version, 3);
});

test('publishing again is refused when nothing was rolled back, once a newer version is published, and for a stale pair', async () => {
  const refused = async (measure, live, target, status, code) => {
    const before = await state(measure);
    const response = await republishCall('root', measure, live, target);
    assert.equal(response.status, status, JSON.stringify(response.body));
    if (code) assert.equal(response.body.error.code, code);
    assert.equal(await state(measure), before, 'nothing changed');
  };
  await publishTwo(db, 'republish-c');
  await refused('republish-c', 2, 1, 409, 'NothingToRepublish'); // an earlier version is not one that was rolled back
  await refused('republish-never', 1, 2, 404, 'NotPublished');
  await refused('Paid', 1, 2, 400);
  assert.equal((await rollbackCall('root', 'republish-c')).status, 204);
  for (const pair of [{}, { expected_live_version: 1 }, { expected_target_version: 2 }, { expected_live_version: 0, expected_target_version: 2 }]) {
    assert.equal((await republishRequest('root', { measure: 'republish-c', ...pair })).status, 400);
  }
  for (const [live, target] of [[2, 2], [1, 3], [1, 1]]) await refused('republish-c', live, target, 409, 'VersionChanged');
  // A newer load publishes over the rollback: the old version must not come back over it.
  const three = await stage(db, 'republish-c', ['S001', 'S002']);
  await publishMeasure(db, 'republish-c', three.version);
  await refused('republish-c', 3, 2, 409, 'NothingToRepublish');
  assert.equal((await offer('republish-c')).republish_version, null);
});

test('publishing again stands or falls with its audit row, and refuses a concurrent change', async () => {
  await publishTwo(db, 'republish-d');
  assert.equal((await rollbackCall('root', 'republish-d')).status, 204);
  const before = await state('republish-d');
  await db.run('CREATE TRIGGER audit_down BEFORE INSERT ON jod_audit_Events BEGIN SELECT RAISE(ABORT, \'audit down\'); END');
  try {
    const response = await republishCall('root', 'republish-d', 1, 2);
    assert.ok(response.status >= 500, `status ${response.status}`);
  } finally { await db.run('DROP TRIGGER audit_down'); }
  assert.equal(await state('republish-d'), before, 'no audit, no publish');
  const racing = {
    run: async (query) => {
      if (query.UPDATE) await db.run(cds.ql.UPDATE('jod.mart.Active').set({ version: 99 }).where({ measure: 'republish-d' }));
      return db.run(query);
    },
  };
  const events = await audit();
  await assert.rejects(republish(racing, 'root', 'republish-d', 1, 2), { status: 409, code: 'VersionChanged' });
  assert.equal((await active('republish-d'))[0].version, 99, 'only the concurrent change stands');
  assert.deepEqual(await audit(), events);
});
