// Data-feeds catalogue, server part (step 7.9): counts and times from the load tables, technical and admin only.
import assert from 'node:assert/strict';
import test, { after } from 'node:test';
import cds from '@sap/cds';
import { loadSynthetic } from '../load/synthetic.ts';
import { rawTables, sapName } from '../srv/admin-feeds.ts';
import { addUser, publishSynthetic, startServer } from './server.js';

const claim = { roles: ['DASH_Viewer', 'DASH_Admin', 'DASH_Technical'] }; // claims that must count for nothing
const { db, call, stop } = await startServer({ root: claim, tech: claim, analyst: claim, viewer: claim, nobody: claim }, { access: 'table' });
after(stop);
for (const [user, role] of [['root', 'admin'], ['tech', 'technical'], ['analyst', 'analyst'], ['viewer', 'viewer']]) await addUser(db, user, role);

const feeds = async (user = 'root') => (await call(user, 'feeds/feeds()')).body.value;
const feed = (user, table) => call(user, `feeds/feed(table='${encodeURIComponent(table)}')`);
const count = (table, where = {}) => db.run(cds.ql.SELECT.from(`jod.raw.${table}`).where(where)).then((rows) => rows.length);

test('only a technical user or an admin may read it', async () => {
  for (const user of ['root', 'tech']) {
    assert.equal((await call(user, 'feeds/feeds()')).status, 200, user);
    assert.equal((await feed(user, 'EKKO')).status, 200, user);
  }
  for (const user of ['analyst', 'viewer', 'nobody']) {
    assert.equal((await call(user, 'feeds/feeds()')).status, 403, user);
    assert.equal((await feed(user, 'EKKO')).status, 403, user);
  }
  assert.equal((await call(null, 'feeds/feeds()')).status, 401);
});

test('it lists every RAW table the app holds, SAP names included, and nothing is loaded at the start', async () => {
  const all = await feeds();
  assert.deepEqual(all.map((f) => f.table), rawTables());
  for (const name of ['T001', 'EKKO', 'EKPO', 'RBKP', 'BSIK', 'SAPPCE_TDPC01']) assert.ok(all.some((f) => f.table === name), name);
  assert.ok(!all.some((f) => f.table === 'Loads'), 'the load log is not a feed');
  assert.equal(all.find((f) => f.table === 'SAPPCE_TDPC01').sap_name, '/SAPPCE/TDPC01');
  assert.equal(sapName('EKKO'), 'EKKO');
  for (const f of all) {
    assert.equal(f.status, 'not loaded', f.table);
    assert.deepEqual([f.loads, f.last_load_id, f.rows_in_last_load, f.last_good_at], [0, null, null, null]);
  }
});

test('after a synthetic load: the tables it filled are "synthetic only" with their row counts, the rest "not loaded"', async () => {
  const load_id = await loadSynthetic(db, 'committed');
  const [load] = await db.run(cds.ql.SELECT.from('jod.raw.Loads').where({ load_id }));
  const all = Object.fromEntries((await feeds('tech')).map((f) => [f.table, f]));
  assert.equal(all.EKKO.status, 'synthetic only');
  assert.deepEqual([all.EKKO.loads, all.EKKO.last_load_id, all.EKKO.last_source, all.EKKO.last_loaded_at], [1, load_id, 'synthetic', load.loaded_at]);
  assert.equal(all.EKKO.rows_in_last_load, await count('EKKO', { load_id }));
  assert.equal(all.EKPO.rows_in_last_load, await count('EKPO', { load_id }));
  assert.ok(all.EKKO.rows_in_last_load > 0);
  assert.equal(all.RBKP.status, 'not loaded', 'the committed scenario has no invoices');
  assert.equal(all.EKKO.last_good_at, null, 'loaded, but nothing checked from it yet');
});

test('two loads: the newest is "last", the counts are the last load only, and "good" needs a checked version', async () => {
  const first = await loadSynthetic(db, 'committed');
  const version = await publishSynthetic(db); // a third, invoiced, load, checked and published
  assert.equal(version, 1);
  const all = Object.fromEntries((await feeds()).map((f) => [f.table, f]));
  const loads = await db.run(cds.ql.SELECT.from('jod.raw.Loads'));
  assert.equal(all.EKKO.loads, 3, 'committed twice and invoiced once all hold EKKO');
  const newest = loads.map((l) => l.loaded_at).sort().at(-1);
  assert.equal(all.EKKO.last_loaded_at, newest);
  assert.equal(all.EKKO.rows_in_last_load, await count('EKKO', { load_id: all.EKKO.last_load_id }));
  assert.equal(all.RBKP.status, 'synthetic only');
  assert.equal(all.RBKP.loads, 1);
  assert.ok(all.RBKP.last_good_at, 'the invoiced load was checked');
  assert.equal(all.RBKP.last_good_at, all.RBKP.last_loaded_at);
  assert.equal(all.EKKO.last_good_at, all.RBKP.last_loaded_at, 'the older committed loads were never checked');
  assert.notEqual(first, all.EKKO.last_load_id);
});

test('the status follows the newest load of a table: a real one is "loaded", and a newer synthetic one puts it back', async () => {
  const load_id = '00000000-0000-4000-8000-000000000001';
  await db.run(cds.ql.INSERT.into('jod.raw.Loads').entries({ load_id, source: 'tst-test-extract', client: '300', loaded_at: '2099-01-01T00:00:00.000Z' }));
  await db.run(cds.ql.INSERT.into('jod.raw.T001').entries({ load_id, source: 'tst-test-extract', MANDT: '300', BUKRS: 'S001', BUTXT: 'Test', WAERS: 'EUR' }));
  const t001 = (await feeds()).find((f) => f.table === 'T001');
  assert.equal(t001.status, 'loaded');
  assert.deepEqual([t001.last_source, t001.last_load_id, t001.rows_in_last_load], ['tst-test-extract', load_id, 1]);
  assert.equal(t001.loads, 4, 'three synthetic loads and the real one');
  await db.run(cds.ql.UPDATE('jod.raw.Loads').set({ loaded_at: '2000-01-01T00:00:00.000Z' }).where({ load_id }));
  assert.equal((await feeds()).find((f) => f.table === 'T001').status, 'synthetic only', 'the newest load is synthetic again');
});

test('the answer for one table, and a table the app does not hold', async () => {
  const one = (await feed('root', 'RBKP')).body;
  assert.equal(one.table, 'RBKP');
  assert.equal(one.status, 'synthetic only');
  assert.equal((await feed('root', 'EKET')).body.status, 'not loaded');
  for (const bad of ['MARA', 'Loads', 'ekko', '', 'EKKO ', '../x', 'jod.raw.EKKO', '__proto__']) {
    const response = await feed('root', bad);
    assert.equal(response.status, 404, JSON.stringify(bad));
    assert.equal(response.body.error.code, 'UnknownTable');
  }
});

test('it carries counts and times only, never a row', async () => {
  const keys = ['last_good_at', 'last_load_id', 'last_loaded_at', 'last_source', 'loads', 'rows_in_last_load', 'sap_name', 'status', 'table'];
  for (const f of await feeds()) assert.deepEqual(Object.keys(f).sort(), keys);
});

test('it is read only', async () => {
  const response = await call('root', 'feeds/feeds()', { method: 'POST' });
  assert.ok(response.status >= 400 && response.status < 500, `status ${response.status}`);
});
