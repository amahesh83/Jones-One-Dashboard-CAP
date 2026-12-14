// Run now: load from a synthetic source, build, stage against outside totals, publish; one run at a time; admin only.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import test, { after } from 'node:test';
import cds from '@sap/cds';
import { configuredControls, controlsFromRelation } from '../load/controls.ts';
import { executeRun, runNow, startRun } from '../load/run-now.ts';
import { parseCsv } from '../load/synthetic.ts';
import { activeVersion } from '../srv/publish.ts';
import { startServer } from './server.js';

const { SELECT } = cds.ql;
const model = await cds.load('db');
const rawTables = Object.entries(model.definitions).filter(([n, d]) => n.startsWith('jod.raw.') && d.kind === 'entity' && n !== 'jod.raw.Loads').map(([n]) => n.slice(8));

// The synthetic "invoiced" scenario (year 2026) as a source: SRC_<TABLE> next to the app's own tables.
async function addSource(db, scenario = 'invoiced') {
  for (const table of rawTables) {
    const columns = Object.keys(db.model.definitions[`jod.raw.${table}`].elements).filter((c) => c !== 'load_id' && c !== 'source');
    await db.run(`CREATE TABLE SRC_${table} (${columns.join(', ')})`);
  }
  for (const folder of ['masters', scenario]) {
    const url = new URL(`../load/synthetic/${folder}/`, import.meta.url);
    for (const file of readdirSync(url)) {
      const table = file.replace(/\.csv$/, '');
      const { columns, rows } = parseCsv(readFileSync(new URL(file, url), 'utf8'));
      for (const row of rows) await db.run(`INSERT INTO SRC_${table} (${columns.join(', ')}) VALUES (${columns.map((c) => `'${row[c]}'`).join(', ')})`);
    }
  }
}

// The source system's totals, as an outside relation: two rows for one group, to show that rows of a group are added.
const TOTALS = [
  ['S001', '202601', 'DOCUMENT', 'BHD', 3, 30.5], ['S001', '202601', 'DOCUMENT', 'BHD', 1, 49.5],
  ['S001', '202601', 'LOCAL', 'JPY', 4, 800], ['S002', '202601', 'DOCUMENT', 'JPY', 1, 100], ['S002', '202601', 'LOCAL', 'BHD', 1, 0.125],
  ['S002', '202601', 'LOCAL', 'BHD', 0, 0.125], ['S001', '202501', 'LOCAL', 'JPY', 9, 9], // another year: not this run's
];
const columns = { company_code: 'BUKRS', period: 'PERIOD', basis: 'BASIS', currency: 'CCY', lines: 'LINES', total: 'AMOUNT' };
async function addTotals(db, rows = TOTALS) {
  await db.run('CREATE TABLE EXP_INV (BUKRS, PERIOD, BASIS, CCY, LINES, AMOUNT)');
  for (const row of rows) await db.run(`INSERT INTO EXP_INV VALUES (${row.map((v) => (typeof v === 'string' ? `'${v}'` : v)).join(', ')})`);
}

async function fresh(rows, scenario = 'invoiced') {
  const db = await cds.deploy(model).to({ kind: 'sqlite', credentials: { url: ':memory:' } });
  db.model = cds.compile.for.nodejs(model);
  await addSource(db, scenario);
  if (rows !== null) await addTotals(db, rows);
  return db;
}
async function addRelation(db, name, names, rows) {
  await db.run(`CREATE TABLE ${name} (${names.join(', ')})`);
  for (const row of rows) await db.run(`INSERT INTO ${name} VALUES (${row.map((v) => (typeof v === 'string' ? `'${v}'` : v)).join(', ')})`);
}
const config = (extra = {}) => ({
  load: { year: '2026', source: 'qas-extract' },
  measures: ['invoiced'],
  controls: configuredControls({ invoiced: { relation: 'EXP_INV', columns } }),
  ...extra,
});
const lock = (db) => db.run(SELECT.from('jod.load.RunLock'));

test('a run loads, builds, checks against the outside totals and publishes', async () => {
  const db = await fresh();
  const result = await runNow(db, 'admin1', config());
  assert.deepEqual([result.status, result.problem], ['published', '']);
  assert.deepEqual(result.measures.map((m) => [m.measure, m.status, m.version]), [['invoiced', 'published', 1]]);
  assert.equal(await activeVersion(db, 'invoiced'), 1);
  const [load] = await db.run(SELECT.from('jod.raw.Loads').where({ load_id: result.load_id }));
  assert.equal(load.source, 'qas-extract', 'real provenance, never synthetic');
  assert.equal((await db.run(SELECT.from('jod.mart.InvoiceLines').where({ version: 1 }))).length, 5);
  const [run] = await db.run(SELECT.from('jod.load.Runs').where({ run_id: result.run_id }));
  assert.deepEqual([run.status, run.requested_by, run.load_id, !!run.finished_at], ['published', 'admin1', result.load_id, true]);
  assert.equal((await db.run(SELECT.from('jod.load.RunMeasures').where({ run_id: result.run_id }))).length, 1);
  assert.deepEqual(await lock(db), [], 'the lock is released');
});

test('with no measure list every wired measure runs, and one that has no controls does not stop the others', async () => {
  const db = await fresh();
  const result = await runNow(db, 'admin1', { ...config(), measures: undefined });
  assert.equal(result.status, 'partial');
  assert.deepEqual(result.measures.map((m) => [m.measure, m.status]), [['invoiced', 'published'], ['committed', 'build-failed'], ['paid', 'build-failed']]);
  assert.equal(await activeVersion(db, 'invoiced'), 1);
  assert.equal(await activeVersion(db, 'committed'), null);
  assert.equal(await activeVersion(db, 'paid'), null);
});

test('totals that differ keep the version staged and never publish it', async () => {
  const db = await fresh(TOTALS.map((r) => (r[0] === 'S002' && r[2] === 'DOCUMENT' ? [...r.slice(0, 5), 101] : r)));
  const result = await runNow(db, 'admin1', config());
  assert.equal(result.status, 'failed');
  assert.equal(result.measures[0].status, 'not-published');
  assert.match(result.measures[0].problem, /^Control totals differ: S002 2026-01 DOCUMENT JPY/);
  assert.equal(await activeVersion(db, 'invoiced'), null);
  const [version] = await db.run(SELECT.from('jod.mart.Versions').where({ measure: 'invoiced' }));
  assert.equal(version.status, 'failed');
});

test('with no outside totals configured the data is staged and nothing goes live', async () => {
  const db = await fresh();
  const result = await runNow(db, 'admin1', { ...config(), controls: configuredControls(undefined) });
  assert.deepEqual([result.status, result.measures[0].status, result.measures[0].problem], ['failed', 'not-published', 'No control totals from the source']);
  assert.equal(await activeVersion(db, 'invoiced'), null);
});

test('a load that fails stops the run before anything is built, and leaves no load', async () => {
  const db = await fresh();
  const lying = {
    model: db.model, run: (...a) => db.run(...a),
    tx: (fn) => db.tx((tx) => fn({ run: (sql, ...r) => (typeof sql === 'string' && sql.startsWith('SELECT COUNT(*) AS n FROM SRC_BKPF') ? Promise.resolve([{ n: 99 }]) : tx.run(sql, ...r)) })),
  };
  const result = await runNow(lying, 'admin1', config());
  assert.equal(result.status, 'failed');
  assert.match(result.problem, /^Load failed: BKPF: Count differs/);
  assert.equal(result.load_id, null);
  assert.equal((await db.run(SELECT.from('jod.raw.Loads'))).length, 0);
  assert.equal((await db.run(SELECT.from('jod.mart.Versions'))).length, 0);
  assert.deepEqual(await lock(db), []);
});

test('only one run at a time; an abandoned lock is replaced after 12 hours', async () => {
  const db = await fresh();
  const first = await startRun(db, 'a', '2026');
  await assert.rejects(startRun(db, 'b', '2026'), (e) => e.status === 409 && e.code === 'RunInProgress');
  await executeRun(db, first, config());
  assert.deepEqual(await lock(db), [], 'finishing frees it');
  const stuck = await startRun(db, 'a', '2026');
  await db.run(cds.ql.UPDATE('jod.load.RunLock').set({ since: new Date(Date.now() - 13 * 3_600_000).toISOString() }));
  const next = await startRun(db, 'b', '2026');
  const [old] = await db.run(SELECT.from('jod.load.Runs').where({ run_id: stuck }));
  assert.deepEqual([old.status, old.problem], ['failed', 'Abandoned: no result after 12 hours']);
  assert.notEqual(next, stuck);
});

test('two starts at the same moment: one wins, the other gets 409, not a 500', async () => {
  const db = await fresh();
  const results = await Promise.allSettled([startRun(db, 'a', '2026'), startRun(db, 'b', '2026')]);
  assert.deepEqual(results.map((r) => r.status).sort(), ['fulfilled', 'rejected']);
  const lost = results.find((r) => r.status === 'rejected').reason;
  assert.deepEqual([lost.status, lost.code], [409, 'RunInProgress']);
});

test('control totals come only from the named relation and are checked for shape', async () => {
  const db = await fresh();
  const c = { db, load_id: 'x', year: '2026', client: '300' };
  assert.deepEqual((await controlsFromRelation(c, { relation: 'EXP_INV', columns })).map((t) => [t.company_code, t.period, t.basis, t.currency, t.lines]).slice(0, 2),
    [['S001', '2026-01', 'DOCUMENT', 'BHD', 4], ['S001', '2026-01', 'LOCAL', 'JPY', 4]]);
  await assert.rejects(controlsFromRelation(c, { relation: 'EXP_INV; DROP TABLE X', columns }), /plain name/);
  await assert.rejects(controlsFromRelation(c, { relation: 'EXP_INV', columns: { ...columns, total: 'AMOUNT) --' } }), /plain name/);
  await db.run("UPDATE EXP_INV SET BASIS = 'OTHER' WHERE CCY = 'JPY'");
  await assert.rejects(controlsFromRelation(c, { relation: 'EXP_INV', columns }), /DOCUMENT or LOCAL/);
});

test('Committed is built and checked twice (per company and currency, then by month) and published', async () => {
  const db = await fresh(null, 'committed');
  // The source's totals for the synthetic committed scenario (the same figures as test/committed-service.test.js).
  await addRelation(db, 'EXP_COM', ['BUKRS', 'PERIOD', 'BASIS', 'CCY', 'LINES', 'AMOUNT'], [
    ['S003', '202601', 'DOCUMENT', 'EUR', 2, 10], ['S003', '202601', 'LOCAL', 'EUR', 2, 10],
    ['S004', '202601', 'DOCUMENT', 'EUR', 1, 27.5], ['S004', '202601', 'LOCAL', 'EUR', 1, 27.5],
  ]);
  await addRelation(db, 'EXP_COM_B', ['BUKRS', 'BASIS', 'CCY', 'N', 'AMOUNT'], [
    ['S003', 'DOCUMENT', 'EUR', 2, 20], ['S003', 'LOCAL', 'EUR', 2, 20], ['S004', 'DOCUMENT', 'EUR', 1, 27.5], ['S004', 'LOCAL', 'EUR', 1, 27.5],
  ]);
  const controls = configuredControls({
    committed: { relation: 'EXP_COM', columns },
    committed_build: { relation: 'EXP_COM_B', columns: { company_code: 'BUKRS', basis: 'BASIS', currency: 'CCY', count: 'N', total: 'AMOUNT' } },
  });
  const result = await runNow(db, 'admin1', { load: { year: '2026', source: 'qas-extract' }, measures: ['committed'], controls });
  assert.deepEqual([result.status, result.measures.map((m) => [m.measure, m.status, m.problem])], ['published', [['committed', 'published', '']]]);
  assert.equal(await activeVersion(db, 'committed'), 1);
  assert.equal((await db.run(SELECT.from('jod.mart.CommittedLines').where({ version: 1 }))).length, 3);
});

test('Paid is built, checked by class as well as by month, and published; a missing class set keeps it staged', async () => {
  const db = await fresh(null, 'paid');
  const totals = [
    ['S001', '202601', 'DOCUMENT', 'BHD', 2, 110], ['S001', '202602', 'DOCUMENT', 'BHD', 1, -110], ['S001', '202603', 'DOCUMENT', 'BHD', 1, 0],
    ['S001', '202604', 'DOCUMENT', 'BHD', 1, 0], ['S001', '202601', 'LOCAL', 'JPY', 2, 1100], ['S001', '202602', 'LOCAL', 'JPY', 1, -1100],
    ['S001', '202603', 'LOCAL', 'JPY', 1, 0], ['S001', '202604', 'LOCAL', 'JPY', 1, 0],
    ['S002', '202601', 'DOCUMENT', 'JPY', 1, 1100], ['S002', '202601', 'LOCAL', 'BHD', 1, 0.11],
    ['S002', '202602', 'DOCUMENT', 'JPY', 1, 2200], ['S002', '202602', 'LOCAL', 'BHD', 1, 0.22],
  ];
  const classes = [
    ['S001', '202601', 'DOCUMENT', 'BHD', 'VENDOR_PAYMENT', 1, 110], ['S001', '202601', 'DOCUMENT', 'BHD', 'NON_CASH_21', 1, 11],
    ['S001', '202602', 'DOCUMENT', 'BHD', 'VENDOR_PAYMENT', 1, -110], ['S001', '202603', 'DOCUMENT', 'BHD', 'DOWN_PAYMENT', 1, 44],
    ['S001', '202604', 'DOCUMENT', 'BHD', 'UNCLASSIFIED', 1, 200], ['S001', '202601', 'LOCAL', 'JPY', 'VENDOR_PAYMENT', 1, 1100],
    ['S001', '202601', 'LOCAL', 'JPY', 'NON_CASH_21', 1, 110], ['S001', '202602', 'LOCAL', 'JPY', 'VENDOR_PAYMENT', 1, -1100],
    ['S001', '202603', 'LOCAL', 'JPY', 'DOWN_PAYMENT', 1, 440], ['S001', '202604', 'LOCAL', 'JPY', 'UNCLASSIFIED', 1, 2000],
    ['S002', '202601', 'DOCUMENT', 'JPY', 'VENDOR_PAYMENT', 1, 1100], ['S002', '202601', 'LOCAL', 'BHD', 'VENDOR_PAYMENT', 1, 0.11],
    ['S002', '202602', 'DOCUMENT', 'JPY', 'VENDOR_PAYMENT', 1, 2200], ['S002', '202602', 'LOCAL', 'BHD', 'VENDOR_PAYMENT', 1, 0.22],
  ];
  await addRelation(db, 'EXP_PAID_T', ['BUKRS', 'PERIOD', 'BASIS', 'CCY', 'LINES', 'AMOUNT'], totals);
  await addRelation(db, 'EXP_PAID_C', ['BUKRS', 'PERIOD', 'BASIS', 'CCY', 'CLS', 'LINES', 'AMOUNT'], classes);
  const paid = { relation: 'EXP_PAID_T', columns };
  const withClasses = configuredControls({ paid, paid_classes: { relation: 'EXP_PAID_C', columns: { ...columns, entry_class: 'CLS' } } });
  const config = (controls) => ({ load: { year: '2026', source: 'qas-extract' }, measures: ['paid'], controls });

  const without = await runNow(db, 'admin1', config(configuredControls({ paid })));
  assert.deepEqual([without.status, without.measures[0].status], ['failed', 'build-failed']);
  assert.match(without.measures[0].problem, /Paid class count or signed amount controls differ/);
  assert.equal(await activeVersion(db, 'paid'), null);

  const result = await runNow(db, 'admin1', config(withClasses));
  assert.deepEqual([result.status, result.measures[0].status, result.measures[0].problem], ['published', 'published', '']);
  assert.equal(await activeVersion(db, 'paid'), 1);
});

test('a control relation must give every column its measure needs', async () => {
  const db = await fresh();
  const c = { db, load_id: 'x', year: '2026', client: '300' };
  const { company_code, period, basis, currency, lines } = columns;
  await assert.rejects(controlsFromRelation(c, { relation: 'EXP_INV', columns: { company_code, period, basis, currency, lines } }), /columns missing: total/);
  await assert.rejects(controlsFromRelation(c, { relation: 'EXP_INV', columns: { ...columns, bogus: 'AMOUNT' } }), /bogus is not a plain name/);
});

// The admin service.
const claim = { roles: ['DASH_Admin'] };
const { db: appDb, call, stop } = await startServer({ admin: claim, viewer: { roles: ['DASH_Viewer'] } });
after(stop);
await addSource(appDb);
await addTotals(appDb);
cds.env.jod.load = { year: '2026', measures: ['invoiced'], controls: { invoiced: { relation: 'EXP_INV', columns } } };
const json = { 'content-type': 'application/json' };

test('only an admin starts a run; it runs in the background and runs() shows the result', async () => {
  assert.equal((await call('viewer', 'run/runNow', { method: 'POST', headers: json, body: '{}' })).status, 403);
  assert.equal((await call(null, 'run/runs()')).status, 401);
  const started = await call('admin', 'run/runNow', { method: 'POST', headers: json, body: '{}' });
  assert.equal(started.status, 200);
  const run_id = started.body.value;
  let row;
  for (let i = 0; i < 100 && (!row || row.status === 'running'); i++) {
    await sleep(100);
    row = (await call('admin', 'run/runs()')).body.value.find((r) => r.run_id === run_id);
  }
  assert.deepEqual([row.status, row.requested_by, row.year], ['published', 'admin', '2026']);
  assert.deepEqual(row.measures.map((m) => [m.measure, m.status]), [['invoiced', 'published']]);
  const audit = await appDb.run(SELECT.from('jod.audit.Events').where({ action: 'config', subject: `run:${run_id}` }));
  assert.equal(audit.length, 1);
  assert.equal((await appDb.run(SELECT.from('jod.raw.Loads'))).every((l) => l.source === 'qas-extract'), true);
});
