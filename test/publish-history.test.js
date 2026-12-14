// Plan 7.5: two previous versions to go back to. jod.mart.Active remembers one; jod.mart.ActiveHistory records every
// pointer move that publishMeasure and rollbackMeasure make, so a rollback can be repeated.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import cds from '@sap/cds';
import { activeVersion, publishMeasure, rollbackChain, rollbackMeasure, rollbackOn, stageMeasure } from '../srv/publish.ts';

const model = await cds.load('db');
const { SELECT, INSERT } = cds.ql;

async function database() {
  const db = await cds.deploy(model).to({ kind: 'sqlite', credentials: { url: ':memory:' } });
  db.model = cds.compile.for.nodejs(model);
  return db;
}

async function staged(db, measure, groups = [['S001', '2026-01'], ['S002', '2026-01']]) {
  const load_id = randomUUID();
  await db.run(INSERT.into('jod.raw.Loads').entries({ load_id, source: 'synthetic', client: '300', loaded_at: new Date().toISOString() }));
  const totals = groups.map(([company_code, period]) => ({ company_code, period, basis: 'LOCAL', currency: 'EUR', lines: 1, total: '1.00' }));
  return (await stageMeasure(db, measure, load_id, totals, async () => totals)).version;
}
async function published(db, measure, count) {
  const versions = [];
  for (let i = 0; i < count; i += 1) {
    versions.push(await staged(db, measure));
    await publishMeasure(db, measure, versions[i]);
  }
  return versions;
}
const active = async (db, measure) => (await db.run(SELECT.from('jod.mart.Active').where({ measure })))[0];
const history = async (db, measure) => (await db.run(SELECT.from('jod.mart.ActiveHistory').where({ measure }).orderBy('seq')))
  .map((row) => [row.seq, row.version, row.action]);

test('every publish is recorded in order', async () => {
  const db = await database();
  await published(db, 'paid', 3);
  assert.deepEqual(await history(db, 'paid'), [[1, 1, 'published'], [2, 2, 'published'], [3, 3, 'published']]);
  assert.equal((await active(db, 'paid')).previous, 2);
});

test('a rollback can be repeated: two steps back, then nothing more', async () => {
  const db = await database();
  await published(db, 'paid', 3);
  assert.equal(await rollbackMeasure(db, 'paid'), 2);
  assert.equal((await active(db, 'paid')).previous, 1, 'the next step back is known');
  assert.equal(await rollbackMeasure(db, 'paid'), 1);
  assert.equal(await activeVersion(db, 'paid'), 1);
  assert.equal((await active(db, 'paid')).previous, null);
  await assert.rejects(rollbackMeasure(db, 'paid'), /No previous version/);
  assert.equal(await activeVersion(db, 'paid'), 1);
});

test('rollbackChain lists the versions a rollback can reach, nearest first', async () => {
  const db = await database();
  assert.deepEqual(await rollbackChain(db, 'paid'), []);
  await published(db, 'paid', 3);
  assert.deepEqual(await rollbackChain(db, 'paid'), [2, 1]);
  await rollbackMeasure(db, 'paid');
  assert.deepEqual(await rollbackChain(db, 'paid'), [1]);
});

test('publishing after a rollback continues from the version that is live', async () => {
  const db = await database();
  await published(db, 'paid', 2);
  await rollbackMeasure(db, 'paid');
  const next = await staged(db, 'paid');
  await publishMeasure(db, 'paid', next);
  assert.deepEqual(await rollbackChain(db, 'paid'), [1]);
  assert.equal(await rollbackMeasure(db, 'paid'), 1);
  // Each row names the version that is live after the move.
  assert.deepEqual((await history(db, 'paid')).map(([, version, action]) => `${action} ${version}`),
    ['published 1', 'published 2', 'rolled-back 1', 'published 3', 'rolled-back 1']);
});

test('rollbackOn runs on the caller’s transaction, so the move and the caller’s own write stand or fall together', async () => {
  const db = await database();
  await published(db, 'paid', 2);
  const before = [await active(db, 'paid'), await history(db, 'paid')];
  await assert.rejects(db.tx(async (tx) => {
    assert.deepEqual(await rollbackOn(tx, 'paid'), { from: 2, to: 1 });
    throw new Error('the audit row failed');
  }), /audit row failed/);
  assert.deepEqual([await active(db, 'paid'), await history(db, 'paid')], before);
  assert.deepEqual(await db.tx((tx) => rollbackOn(tx, 'paid')), { from: 2, to: 1 });
  assert.equal(await activeVersion(db, 'paid'), 1);
});

test('a refused publish writes no history and moves nothing', async () => {
  const db = await database();
  await published(db, 'paid', 1);
  const shrunk = await staged(db, 'paid', [['S001', '2026-01']]);
  await assert.rejects(publishMeasure(db, 'paid', shrunk), /drops published/);
  await assert.rejects(publishMeasure(db, 'paid', 1), /Only a newer version/);
  assert.deepEqual(await history(db, 'paid'), [[1, 1, 'published']]);
});

test('each measure has its own history', async () => {
  const db = await database();
  await published(db, 'paid', 2);
  await published(db, 'received', 3);
  assert.deepEqual(await rollbackChain(db, 'paid'), [1]);
  assert.deepEqual(await rollbackChain(db, 'received'), [2, 1]);
  await rollbackMeasure(db, 'received');
  assert.equal(await activeVersion(db, 'paid'), 2);
});

test('a measure that went live before the history existed keeps its one known step back', async () => {
  const db = await database();
  const [one, two] = [await staged(db, 'paid'), await staged(db, 'paid')];
  // The state the old code left: a pointer with a previous version and no history rows.
  await db.run(INSERT.into('jod.mart.Active').entries({ measure: 'paid', version: two, previous: one, changed_at: new Date().toISOString() }));
  assert.deepEqual(await rollbackChain(db, 'paid'), [one]);
  const three = await staged(db, 'paid');
  await publishMeasure(db, 'paid', three);
  assert.deepEqual(await rollbackChain(db, 'paid'), [two, one]);
  assert.equal(await rollbackMeasure(db, 'paid'), two);
  assert.equal(await rollbackMeasure(db, 'paid'), one);
});

test('rollback deletes nothing: versions, totals and history only grow', async () => {
  const db = await database();
  await published(db, 'paid', 3);
  const size = async () => [(await db.run(SELECT.from('jod.mart.Versions'))).length,
    (await db.run(SELECT.from('jod.mart.ControlTotals'))).length, (await history(db, 'paid')).length];
  const [versions, totals, moves] = await size();
  await rollbackMeasure(db, 'paid');
  await rollbackMeasure(db, 'paid');
  assert.deepEqual(await size(), [versions, totals, moves + 2]);
});
