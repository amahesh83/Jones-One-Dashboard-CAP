// Run now: load from a synthetic source, build, stage against outside totals, publish; one run at a time; admin only.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import test, { after } from 'node:test';
import cds from '@sap/cds';
import { configuredControls, controlsFromRelation } from '../load/controls.ts';
import { AGEING_SETTINGS, JOBS, claimRun, discardOrphanLoads, executeRun, expireUnclaimed, failInterruptedRuns, runNow, startRun, startSweeper } from '../load/run-now.ts';
import { runTask } from '../load/task.ts';
import { runProgress } from '../load/progress.ts';
import { crashLine, memoryMb, runContext, sink } from '../load/events.ts';
import { Fenced, fenceLock, instanceId, startHeartbeat } from '../load/lock.ts';
import { findResumable, loadFromSource } from '../load/loader.ts';
import { installCrashGuard, recordCrash } from '../srv/crash-guard.ts';
import { EventEmitter } from 'node:events';
import { loadSynthetic, parseCsv } from '../load/synthetic.ts';
import { buildReceived, receivedTotals } from '../srv/core-received.ts';
import { poLedger } from '../srv/po-ledger.ts';
import { activeVersion } from '../srv/publish.ts';
import { failedCondition, proveLines } from '../srv/open-commitment-detail-check.ts';
import { startServer } from './server.js';
import { recentRuns } from '../srv/run-service.ts';
import { MEASURE_NOTES } from '../srv/measure-notes.ts';
import { PLANS } from '../load/plan.ts';
import { hanaCase, hanaCaseOn } from './hana-case.js';
import { setSetting } from '../srv/admin-settings.ts';

const { SELECT } = cds.ql;
const model = await cds.load('db');
const rawTables = Object.entries(model.definitions).filter(([n, d]) => n.startsWith('jod.raw.') && d.kind === 'entity' && n !== 'jod.raw.Loads').map(([n]) => n.slice(8));

// The synthetic "invoiced" scenario (year 2026) as a source: SRC_<TABLE> next to the app's own tables.
async function addSource(db, scenario = 'invoiced') {
  for (const table of rawTables) {
    const columns = Object.keys(db.model.definitions[`jod.raw.${table}`].elements).filter((c) => c !== 'load_id' && c !== 'source');
    await db.run(`CREATE TABLE SRC_${table} (${columns.join(', ')})`);
  }
  await db.run('ALTER TABLE SRC_BSEG ADD COLUMN SGTXT'); // BSEG_TEXT reads it from BSEG
  // A load without exchange rates fails, so every source has one made-up rate.
  await db.run("INSERT INTO SRC_TCURR (MANDT, KURST, FCURR, TCURR, GDATU, UKURS) VALUES ('300', 'M', 'BHD', 'JPY', '79739898', 400)");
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
  if (hanaCaseOn) hanaCase(db);   // JOD_TEST_HANA_CASE=1: plain SQL answers in upper-case column names, as HANA does
  if (rows !== null) await addTotals(db, rows);
  return db;
}
async function addRelation(db, name, names, rows) {
  await db.run(`CREATE TABLE ${name} (${names.join(', ')})`);
  for (const row of rows) await db.run(`INSERT INTO ${name} VALUES (${row.map((v) => (typeof v === 'string' ? `'${v}'` : v)).join(', ')})`);
}
// The synthetic scenarios are partial (a scenario can have invoices but no BSEG lines), so they load with the planner's "child may not be
// empty" guard taken off. The guard itself is tested in loader.test.js. `plans` cannot come from deploy config, so it cannot be switched off there.
const partialPlans = PLANS.map((plan) => ({ ...plan, needs: undefined }));
const config = (extra = {}) => ({
  load: { year: '2026', source: 'qas-extract', plans: partialPlans },
  measures: ['invoiced'],
  controls: configuredControls({ invoiced: { relation: 'EXP_INV', columns } }),
  ...extra,
});
const lock = (db) => db.run(SELECT.from('jod.load.RunLock'));

test('a run loads, builds, checks against the outside totals and publishes', async () => {
  const db = await fresh();
  const reads = [];
  db.before('READ', (req) => { reads.push(JSON.stringify(req.query)); });
  const result = await runNow(db, 'admin1', config());
  // Invoiced reads only invoice-receipt history (kind 2) from EKBE, never the receipts it does not use.
  const history = reads.filter((q) => /jod\.raw\.EKBE/.test(q) && /"VGABE"/.test(q));
  assert.ok(history.length > 0 && history.every((q) => /"VGABE"[^]*"val":"2"/.test(q)), 'Invoiced asks the database for VGABE 2 only');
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
  assert.deepEqual(result.measures.map((m) => [m.measure, m.status]), [['invoiced', 'published'], ['fiscal-periods', 'published'], ['incomplete-origin', 'published'], ['committed', 'build-failed'], ['received', 'not-published'], ['open-commitment', 'build-failed'], ['commitment-ageing', 'build-failed'], ['po-counts', 'build-failed'], ['allocation', 'build-failed'], ['lifecycle', 'build-failed'], ['invoice-timing', 'build-failed'], ['down-payment-chains', 'build-failed'], ['paid', 'build-failed'], ['intercompany', 'build-failed'], ['project-costs', 'build-failed'], ['people', 'build-failed'], ['payables-ageing', 'build-failed'], ['recoverable-money', 'published']]);
  // Intercompany is built on a checked Paid figure only, and says so when there is none.
  assert.match(result.measures.find((m) => m.measure === 'intercompany').problem, /needs a checked Paid figure/);
  assert.equal(await activeVersion(db, 'intercompany'), null);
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

test('Recoverable money is wired into run now: built from the load at the load year end, staged and published, and rollback ready', async () => {
  const { rollbackRecoverableMoney } = await import('../srv/recoverable-money-publish.ts');
  const db = await fresh();
  const result = await runNow(db, 'admin1', { ...config(), measures: ['recoverable-money'] });
  assert.deepEqual([result.status, result.measures.map((m) => [m.measure, m.status, m.problem])],
    ['published', [['recoverable-money', 'published', '']]]);
  assert.equal(await activeVersion(db, 'recoverable-money'), 1);
  const [coverage] = await db.run(SELECT.from('jod.core.RecoverableCoverage').where({ load_id: result.load_id, company_code: 'S001' }));
  assert.deepEqual([coverage.as_of, coverage.duplicate_window_days, Number(coverage.source_items)], ['2026-12-31', 90, 5]);
  const [total] = await db.run(SELECT.from('jod.core.RecoverableTotals')
    .where({ load_id: result.load_id, company_code: 'S001', category: 'ADVANCE', currency: 'BHD' }));
  // BHD has three decimals: the raw 2-decimal-base 100.00 shifts to 10.000 in document currency.
  assert.deepEqual([total.amount_text, Number(total.item_count)], ['10.000', 1]);
  const [live] = await db.run(SELECT.from('jod.mart.Active').where({ measure: 'recoverable-money' }));
  assert.equal(live.version, 1);

  // A second load with the same companies publishes version 2 and rolls back to version 1 through the shared pointer.
  const second = await runNow(db, 'admin2', { ...config(), measures: ['recoverable-money'] });
  assert.equal(second.measures[0].status, 'published');
  assert.equal(await activeVersion(db, 'recoverable-money'), 2);
  assert.equal(await rollbackRecoverableMoney(db), 1);
  assert.equal(await activeVersion(db, 'recoverable-money'), 1);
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

test('only one run at a time; a lock whose heartbeat stopped is replaced after five minutes, a beating one never', async () => {
  const db = await fresh();
  const first = await startRun(db, 'a', '2026');
  await assert.rejects(startRun(db, 'b', '2026'), (e) => e.status === 409 && e.code === 'RunInProgress');
  await executeRun(db, first, config());
  assert.deepEqual(await lock(db), [], 'finishing frees it');
  const stuck = await startRun(db, 'a', '2026');
  const ago = (minutes) => new Date(Date.now() - minutes * 60_000).toISOString();
  // Started 13 hours ago but still beating 4 minutes ago: alive, so it is not taken over (the old 12-hour rule would have taken it).
  await db.run(cds.ql.UPDATE('jod.load.RunLock').set({ since: ago(780) }));
  await db.run(cds.ql.UPDATE('jod.load.Runs').set({ heartbeat_at: ago(4) }).where({ run_id: stuck }));
  await assert.rejects(startRun(db, 'b', '2026'), (e) => e.status === 409);
  // No beat for 6 minutes: dead. The run behind it is failed and the lock is taken over.
  await db.run(cds.ql.UPDATE('jod.load.Runs').set({ heartbeat_at: ago(6) }).where({ run_id: stuck }));
  const next = await startRun(db, 'b', '2026');
  const [old] = await db.run(SELECT.from('jod.load.Runs').where({ run_id: stuck }));
  assert.deepEqual([old.status, old.problem], ['failed', 'Abandoned: no heartbeat for 5 minutes (the process running it is gone)']);
  assert.notEqual(next, stuck);
  assert.deepEqual((await lock(db)).map((l) => l.run_id), [next]);
});

test('two starts at the same moment over a dead lock: one takes it, the other gets 409 and the winner keeps its lock', async () => {
  const db = await fresh();
  await startRun(db, 'a', '2026');
  await db.run(cds.ql.UPDATE('jod.load.Runs').set({ heartbeat_at: new Date(Date.now() - 10 * 60_000).toISOString() }));
  const results = await Promise.allSettled([startRun(db, 'b', '2026'), startRun(db, 'c', '2026')]);
  assert.deepEqual(results.map((r) => r.status).sort(), ['fulfilled', 'rejected']);
  const winner = results.find((r) => r.status === 'fulfilled').value;
  assert.deepEqual((await lock(db)).map((l) => l.run_id), [winner]);
});

test('the heartbeat moves the run\'s beat, and a run whose lock was taken over stops and discards its load', async () => {
  const db = await fresh();
  const run_id = await startRun(db, 'a', '2026');
  const [before] = await db.run(SELECT.from('jod.load.Runs').where({ run_id }));
  const beat = startHeartbeat(db, run_id, undefined, 10);
  for (let i = 0; i < 100; i++) {
    await sleep(10);
    if (new Date((await db.run(SELECT.from('jod.load.Runs').where({ run_id })))[0].heartbeat_at) > new Date(before.heartbeat_at)) break;
  }
  assert.ok(new Date((await db.run(SELECT.from('jod.load.Runs').where({ run_id })))[0].heartbeat_at) > new Date(before.heartbeat_at), 'beats move Runs.heartbeat_at');
  beat.stop();

  // A plan that waits until the run has noticed the takeover (its own signal, not a sleep), then offers two slices (different rows).
  let noticed;
  const lost = new Promise((resolve) => { noticed = resolve; });
  const plans = [{ table: 'T001', slices: async () => { await lost; return [{ label: 'a', where: "MANDT = '300' AND BUKRS < 'M'" }, { label: 'b', where: "MANDT = '300' AND BUKRS >= 'M'" }]; } }];
  const running = executeRun(db, run_id, { ...config(), heartbeatMs: 10, onLost: noticed, load: { year: '2026', source: 'qas-extract', plans } });
  await db.run(cds.ql.DELETE.from('jod.load.RunLock'));
  await db.run(cds.ql.INSERT.into('jod.load.RunLock').entries({ name: 'run', run_id: 'another-run', since: new Date().toISOString(), owner: 'other' }));
  const outcome = await running;
  assert.equal(outcome.status, 'failed');
  assert.match(outcome.problem, /took over the run lock/);
  assert.deepEqual((await lock(db)).map((l) => l.run_id), ['another-run'], 'the new owner keeps its lock; we release only our own');
  assert.equal((await db.run(SELECT.from('jod.raw.T001'))).length, 0, 'what the load had written is removed');
});

test('the sweeper keeps failing runs whose heartbeat stops, also after start-up, and frees the lock', async () => {
  const db = await fresh();
  const run_id = await startRun(db, 'a', '2026');
  const stop = startSweeper(db, 10);
  try {
    await sleep(60);
    assert.equal((await db.run(SELECT.from('jod.load.Runs').where({ run_id })))[0].status, 'running', 'a fresh run is left alone');
    await db.run(cds.ql.UPDATE('jod.load.Runs').set({ heartbeat_at: new Date(Date.now() - 6 * 60_000).toISOString() }).where({ run_id }));
    let row;
    for (let i = 0; i < 100 && (!row || row.status === 'running'); i++) { await sleep(10); row = (await db.run(SELECT.from('jod.load.Runs').where({ run_id })))[0]; }
    assert.equal(row.status, 'failed');
    assert.deepEqual(await lock(db), []);
  } finally {
    stop();
  }
});

test('two starts at the same moment: one wins, the other gets 409, not a 500', async () => {
  const db = await fresh();
  const results = await Promise.allSettled([startRun(db, 'a', '2026'), startRun(db, 'b', '2026')]);
  assert.deepEqual(results.map((r) => r.status).sort(), ['fulfilled', 'rejected']);
  const lost = results.find((r) => r.status === 'rejected').reason;
  assert.deepEqual([lost.status, lost.code], [409, 'RunInProgress']);
});

test('a database error while taking the lock is reported as such, not as a run in progress', async () => {
  const db = await fresh();
  db.before('CREATE', 'jod.load.RunLock', () => { throw new Error('disk full'); });
  await assert.rejects(startRun(db, 'a', '2026'), /disk full/);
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
  const config = (controls) => ({ load: { year: '2026', source: 'qas-extract', plans: partialPlans }, measures: ['paid'], controls });

  const without = await runNow(db, 'admin1', config(configuredControls({ paid })));
  assert.deepEqual([without.status, without.measures[0].status], ['failed', 'build-failed']);
  assert.match(without.measures[0].problem, /No Paid class controls from the source/);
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
// This scenario is partial (invoices, but no BSEG or EKPO lines); the loader's "child may not be empty" guard needs one neutral line of each.
await appDb.run("INSERT INTO SRC_BSEG (MANDT, BUKRS, BELNR, GJAHR, BUZEI, KOART, SHKZG, WRBTR, DMBTR) VALUES ('300', 'S001', '1900000001', '2026', '001', 'S', 'S', '0', '0')");
await appDb.run("INSERT INTO SRC_EKPO (MANDT, EBELN, EBELP, NETWR) VALUES ('300', '4500000001', '00010', '0')");
await addTotals(appDb);
cds.env.jod.load = { year: '2026', measures: ['invoiced'], controls: { invoiced: { relation: 'EXP_INV', columns } } };
const json = { 'content-type': 'application/json' };

test('every measure in JOBS has one non-empty plain-English note, and no note is left over', () => {
  assert.deepEqual(Object.keys(MEASURE_NOTES).sort(), JOBS.map((j) => j.measure).sort());
  for (const job of JOBS) {
    const note = MEASURE_NOTES[job.measure];
    assert.equal(typeof note, 'string', job.measure);
    assert.ok(note.length > 20 && note.length <= 200, `${job.measure}: ${note}`);
    assert.match(note, /\.$/, `${job.measure} ends with a full stop`);
    assert.doesNotMatch(note, /[{}<>]|undefined|null/, `${job.measure} is plain text`);
  }
});

test('recentRuns uses the stored effective plan, and falls back gracefully for old rows without one', async () => {
  const db = await fresh();
  const queued_id = await startRun(db, 'admin1', '2026', { queue: true, measures: ['paid', 'fiscal-periods', 'invoiced'] });
  const running_id = await startRun(db, 'admin2', '2026', { planned_measures: ['received', 'invoiced'] });
  const legacy_all = randomUUID();
  const legacy_subset = randomUUID();
  const stamp = new Date().toISOString();
  await db.run(cds.ql.INSERT.into('jod.load.Runs').entries([
    { run_id: legacy_all, started_at: stamp, requested_by: 'old', year: '2026', status: 'failed' },
    { run_id: legacy_subset, started_at: stamp, requested_by: 'old', year: '2026', status: 'failed', measures: 'paid,invoiced' },
  ]));
  const [queuedRow] = await db.run(SELECT.from('jod.load.Runs').where({ run_id: queued_id }));
  const [runningRow] = await db.run(SELECT.from('jod.load.Runs').where({ run_id: running_id }));
  assert.equal(queuedRow.planned_measures, 'invoiced,fiscal-periods,paid', 'the effective plan is stored at creation in JOBS order');
  assert.equal(queuedRow.measures, 'paid,fiscal-periods,invoiced', 'Runs.measures keeps the requested subset for the task claim');
  assert.equal(runningRow.planned_measures, 'invoiced,received', 'an explicit effective plan is stored as given, in JOBS order');
  const rows = await recentRuns(db);
  const queued = rows.find((r) => r.run_id === queued_id);
  const running = rows.find((r) => r.run_id === running_id);
  assert.equal(queued.status, 'queued');
  assert.deepEqual(queued.planned_measures, ['invoiced', 'fiscal-periods', 'paid'], 'requested measures follow JOBS order');
  assert.equal(running.status, 'running');
  assert.deepEqual(running.planned_measures, ['invoiced', 'received'], 'the stored effective plan wins');
  assert.deepEqual(queued.measures, []);
  assert.deepEqual(rows.find((r) => r.run_id === legacy_all).planned_measures, JOBS.map((j) => j.measure), 'old row with no plan falls back to every wired measure');
  assert.deepEqual(rows.find((r) => r.run_id === legacy_subset).planned_measures, ['invoiced', 'paid'], 'old row with a requested subset falls back to that subset');
  for (const row of [queued, running]) {
    assert.deepEqual(row.measure_notes.map((n) => n.measure), JOBS.map((j) => j.measure));
    assert.ok(row.measure_notes.every((n) => n.note === MEASURE_NOTES[n.measure]));
  }
});

test('runNow takes an optional canary company code and refuses anything else', async () => {
  const bad = await call('admin', 'run/runNow', { method: 'POST', headers: json, body: JSON.stringify({ canary: "S001' OR 1=1" }) });
  assert.equal(bad.status, 400);
  assert.equal((await call('viewer', 'run/runNow', { method: 'POST', headers: json, body: JSON.stringify({ canary: 'S001' }) })).status, 403);
});

test('runNow refuses a rebuild that is also a canary or a resume, an unknown measure, and a measure the deployment has not enabled', async () => {
  const ask = (body) => call('admin', 'run/runNow', { method: 'POST', headers: json, body: JSON.stringify(body) });
  assert.equal((await ask({ rebuild: true, canary: 'S001' })).status, 400);
  assert.equal((await ask({ rebuild: true, resume: true })).status, 400);
  assert.equal((await ask({ rebuild: true, measures: 'nonsense' })).status, 400);
  const enabled = cds.env.jod.load.measures;
  cds.env.jod.load.measures = ['invoiced'];
  try { assert.equal((await ask({ rebuild: true, measures: 'invoiced,paid' })).status, 400, 'the deployment list is a limit, not a default'); }
  finally { if (enabled === undefined) delete cds.env.jod.load.measures; else cds.env.jod.load.measures = enabled; }
});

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
  assert.deepEqual(row.planned_measures, ['invoiced'], 'the deployment-limited effective plan, not all wired measures');
  assert.deepEqual(row.measure_notes.map((n) => n.measure), JOBS.map((j) => j.measure));
  assert.ok(row.measure_notes.every((n) => n.note === MEASURE_NOTES[n.measure] && n.note.length > 0));
  const audit = await appDb.run(SELECT.from('jod.audit.Events').where({ action: 'config', subject: `run:${run_id}` }));
  assert.equal(audit.length, 1);
  assert.equal((await appDb.run(SELECT.from('jod.raw.Loads'))).every((l) => l.source === 'qas-extract'), true);
});

test('an inline run with a requested subset stores and reports only the effective plan', async () => {
  const enabled = cds.env.jod.load.measures;
  cds.env.jod.load.measures = ['invoiced', 'paid', 'received'];
  try {
    const started = await call('admin', 'run/runNow', { method: 'POST', headers: json, body: JSON.stringify({ measures: 'invoiced' }) });
    assert.equal(started.status, 200);
    const run_id = started.body.value;
    let row;
    for (let i = 0; i < 100 && (!row || row.status === 'running'); i++) {
      await sleep(100);
      row = (await call('admin', 'run/runs()')).body.value.find((r) => r.run_id === run_id);
    }
    assert.deepEqual(row.planned_measures, ['invoiced'], 'only the requested subset, not the wider deployment list or every wired measure');
    assert.deepEqual(row.measures.map((m) => [m.measure, m.status]), [['invoiced', 'published']]);
    const [stored] = await appDb.run(SELECT.from('jod.load.Runs').where({ run_id }));
    assert.equal(stored.planned_measures, 'invoiced');
    assert.equal(stored.measures ?? null, null, 'Runs.measures keeps only requested subsets for queued task claims');
  } finally {
    cds.env.jod.load.measures = enabled;
  }
});

test('with execution = task, run now only queues the request: nothing runs in the web process', async () => {
  const before = (await appDb.run(SELECT.from('jod.load.Runs'))).length;
  cds.env.jod.load.execution = 'task';
  try {
    const started = await call('admin', 'run/runNow', { method: 'POST', headers: json, body: JSON.stringify({ resume: true }) });
    assert.equal(started.status, 200);
    await sleep(300);
    const [row] = await appDb.run(SELECT.from('jod.load.Runs').where({ run_id: started.body.value }));
    assert.deepEqual([row.status, row.resume, row.owner ?? null], ['queued', true, null]);
    assert.deepEqual(await lock(appDb), [], 'no lock, no load: a task claims it');
    assert.equal((await appDb.run(SELECT.from('jod.load.Runs'))).length, before + 1);
    assert.equal((await call('admin', 'run/runNow', { method: 'POST', headers: json, body: '{}' })).status, 409, 'a second request while one waits is refused');
    await appDb.run(cds.ql.DELETE.from('jod.load.Runs').where({ run_id: started.body.value }));
    cds.env.jod.load.execution = 'nonsense';
    assert.notEqual((await call('admin', 'run/runNow', { method: 'POST', headers: json, body: '{}' })).status, 200, 'an unknown mode is refused');
  } finally {
    delete cds.env.jod.load.execution;
  }
});

test('Received is built from the loaded receipts and checked against the source totals before it is published', async () => {
  // Expected totals for the purchasing scenario, taken from a synthetic build of the same files (a wiring test, not a valuation test).
  const ref = await cds.deploy(model).to({ kind: 'sqlite', credentials: { url: ':memory:' } });
  ref.model = cds.compile.for.nodejs(model);
  const refLoad = await loadSynthetic(ref, 'purchasing');
  const factor = { MANDT: '300', KURST: 'M', FCURR: 'BHD', TCURR: 'JPY', GDATU: '79739898', FFACT: 1, TFACT: 1 }; // valid for every PO date here
  await ref.run(cds.ql.INSERT.into('jod.raw.TCURF').entries({ load_id: refLoad, source: 'synthetic', ...factor }));
  await buildReceived(ref, refLoad);
  const totals = receivedTotals(await ref.run(SELECT.from('jod.core.ReceivedEvents')));
  assert.ok(totals.length > 0);
  const toRow = (t) => [t.company_code, t.period.replace('-', ''), t.basis, t.currency, t.lines, Number(t.total)];

  const withFactor = async () => {
    const d = await fresh(null, 'purchasing');
    await d.run("INSERT INTO SRC_TCURF (MANDT, KURST, FCURR, TCURR, GDATU, FFACT, TFACT) VALUES ('300','M','BHD','JPY','79739898',1,1)");
    return d;
  };
  const db = await withFactor();
  await addRelation(db, 'EXP_REC', ['BUKRS', 'PERIOD', 'BASIS', 'CCY', 'LINES', 'AMOUNT'], totals.map(toRow));
  const controls = configuredControls({ received: { relation: 'EXP_REC', columns } });
  const result = await runNow(db, 'admin1', { load: { year: '2026', source: 'qas-extract' }, measures: ['received'], controls });
  assert.deepEqual([result.status, result.measures.map((m) => [m.measure, m.status, m.problem])], ['published', [['received', 'published', '']]]);
  assert.equal(await activeVersion(db, 'received'), 1);

  const wrong = await withFactor();
  await addRelation(wrong, 'EXP_REC', ['BUKRS', 'PERIOD', 'BASIS', 'CCY', 'LINES', 'AMOUNT'], totals.map((t, i) => toRow(i ? t : { ...t, lines: t.lines + 1 })));
  const refused = await runNow(wrong, 'admin1', { load: { year: '2026', source: 'qas-extract' }, measures: ['received'], controls });
  assert.deepEqual(refused.measures.map((m) => m.status), ['not-published']);
  assert.equal(await activeVersion(wrong, 'received'), null);
});

test('the Received key-diff and the listed receipt are recorded under the run id runNow returns, and the money hold keeps the last-good result', async () => {
  // The same reference totals as the test above (a synthetic build of the same files).
  const ref = await cds.deploy(model).to({ kind: 'sqlite', credentials: { url: ':memory:' } });
  ref.model = cds.compile.for.nodejs(model);
  const refLoad = await loadSynthetic(ref, 'purchasing');
  await ref.run(cds.ql.INSERT.into('jod.raw.TCURF').entries({ load_id: refLoad, source: 'synthetic', MANDT: '300', KURST: 'M', FCURR: 'BHD', TCURR: 'JPY', GDATU: '79739898', FFACT: 1, TFACT: 1 }));
  await buildReceived(ref, refLoad);
  const totals = receivedTotals(await ref.run(SELECT.from('jod.core.ReceivedEvents')));
  const toRow = (t) => [t.company_code, t.period.replace('-', ''), t.basis, t.currency, t.lines, Number(t.total)];

  const db = await fresh(null, 'purchasing');
  await db.run("INSERT INTO SRC_TCURF (MANDT, KURST, FCURR, TCURR, GDATU, FFACT, TFACT) VALUES ('300','M','BHD','JPY','79739898',1,1)");
  // One fully keyed receipt whose history currency is not the company currency: F4 lists it
  // (history_currency_mismatch). Its local money cannot be taken out of the source total, so the
  // version must be held -- never published with a fabricated local amount.
  await db.run("INSERT INTO SRC_EKBE (MANDT, EBELN, EBELP, ZEKKN, VGABE, GJAHR, BELNR, BUZEI, BUDAT, SHKZG, WAERS, WRBTR, DMBTR, HSWAE, BPMNG, MENGE) VALUES ('300','4500000001','00010','00','1','2026','5000000199','0001','20260127','S','BHD','0.00','0.00','EUR','9.000','9.000')");
  await addRelation(db, 'EXP_REC', ['BUKRS', 'PERIOD', 'BASIS', 'CCY', 'LINES', 'AMOUNT'], totals.map(toRow));
  const result = await runNow(db, 'admin1', { load: { year: '2026', source: 'qas-extract' }, measures: ['received'], controls: configuredControls({ received: { relation: 'EXP_REC', columns } }) });
  assert.deepEqual([result.status, result.measures.map((m) => [m.measure, m.status])], ['failed', [['received', 'not-published']]], 'the unexplained local money holds the version');
  assert.match(result.measures[0].problem, /Control totals differ/);
  assert.equal(await activeVersion(db, 'received'), null, 'nothing goes live');

  // The problem rows are stored in the database under the run id the run returned (executeRun's
  // ControlContext run_id reaches load/run-now.ts's received job and stage), not under a random id and
  // not only in memory: the F4 exception first, then the F3 key-diff of the same receipt.
  const problems = await db.run(SELECT.from('jod.load.RunProblems').where({ run_id: result.run_id }).orderBy('seq'));
  assert.deepEqual(problems.map((r) => [r.measure, r.step, r.code, r.outcome]), [
    ['received', 'build', 'history_currency_mismatch', 'LIST'],
    ['received', 'stage', 'control_mismatch', 'LIST'],
    ['received', 'stage', 'control_mismatch', 'LIST'],
  ]);
  assert.match(problems[0].value, /^v1\|EUR\|2026\|5000000199\|0001\|00\|2026-01-27\|JPY$/);
  assert.deepEqual(problems.slice(1).map((r) => r.value.split('|').slice(1, 5)), [
    ['only_in_control', '2026-01', 'DOCUMENT', 'BHD'],
    ['only_in_control', '2026-01', 'LOCAL', 'JPY'],
  ]);
  for (const problem of problems.slice(1)) assert.match(problem.value, /\|5000000199\|0001\|/);
});

test('F7: the Received job in run-now stores a window-orphan LIST under its run id', async () => {
  // The loader's EKBE slices are parent-driven (GJAHR = load year), so an other-year orphan receipt
  // cannot be seeded through SRC tables; this drives the received JOBS entry in load/run-now.ts
  // itself on a synthetic load — the exact code executeRun calls per measure — with its run id.
  const ref = await cds.deploy(model).to({ kind: 'sqlite', credentials: { url: ':memory:' } });
  ref.model = cds.compile.for.nodejs(model);
  const refLoad = await loadSynthetic(ref, 'purchasing');
  await ref.run(cds.ql.INSERT.into('jod.raw.TCURF').entries({ load_id: refLoad, source: 'synthetic', MANDT: '300', KURST: 'M', FCURR: 'BHD', TCURR: 'JPY', GDATU: '79739898', FFACT: 1, TFACT: 1 }));
  await buildReceived(ref, refLoad);
  const totals = receivedTotals(await ref.run(SELECT.from('jod.core.ReceivedEvents')));

  const db = await cds.deploy(model).to({ kind: 'sqlite', credentials: { url: ':memory:' } });
  db.model = cds.compile.for.nodejs(model);
  const load_id = await loadSynthetic(db, 'purchasing');
  await db.run(cds.ql.INSERT.into('jod.raw.TCURF').entries({ load_id, source: 'synthetic', MANDT: '300', KURST: 'M', FCURR: 'BHD', TCURR: 'JPY', GDATU: '79739898', FFACT: 1, TFACT: 1 }));
  const [history] = await db.run(SELECT.from('jod.raw.EKBE').where({ load_id, MANDT: '300', VGABE: '1' }).limit(1));
  const orphan = { ...history };
  delete orphan.load_id;
  delete orphan.source;
  await db.run(cds.ql.INSERT.into('jod.raw.EKBE').entries({
    ...orphan, load_id, source: 'synthetic', EBELN: '4599999998', BELNR: '5999999999', GJAHR: '2025',
  }));
  const job = JOBS.find((candidate) => candidate.measure === 'received');
  const run_id = randomUUID();
  const staged = await job.run(db, load_id, { read: async () => totals }, { db, load_id, year: '2026', client: '300', run_id });
  assert.equal(staged.status, 'checked', 'the orphan carries no control contribution, so the stage still checks out');

  // The orphan LIST record is persisted for this run (the received job's persistRunProblems call),
  // and the build's DataNotes for the load carry the same orphan (F7 review: pin both writes).
  const problems = await db.run(SELECT.from('jod.load.RunProblems')
    .where({ run_id, measure: 'received', code: 'orphan_item' }));
  assert.equal(problems.length, 1);
  assert.deepEqual([problems[0].outcome, problems[0].table_name, problems[0].field_name, problems[0].document, problems[0].item],
    ['LIST', 'EKBE', 'EBELN', '5999999999', '0001']);
  const notes = await db.run(SELECT.from('jod.core.DataNotes')
    .where({ load_id, measure: 'received', reason: 'orphan_item' }));
  assert.equal(notes.length, 1);
  assert.deepEqual([notes[0].outcome, notes[0].items], ['LIST', 1]);
});

test('older POs that the year\'s events point to are loaded but do not enter Committed', async () => {
  const db = await fresh(null, 'committed');
  // A 2025 PO with a 2026 event, as the loader fetches them: its header and items arrive through the EKBE older-PO rule.
  await db.run("INSERT INTO SRC_EKKO (MANDT, EBELN, BUKRS, LIFNR, BSTYP, BSART, WAERS, BEDAT, WKURS) VALUES ('300','4500000099','S003','0000900003','F','NB','EUR','20251230','1.00000')");
  await db.run("INSERT INTO SRC_EKPO (MANDT, EBELN, EBELP, NETWR, NETPR, PEINH, MENGE) VALUES ('300','4500000099','00010','777.00','1.00',1,1)");
  await db.run("INSERT INTO SRC_EKBE (MANDT, EBELN, EBELP, ZEKKN, VGABE, GJAHR, BELNR, BUZEI, BUDAT, SHKZG, WAERS, WRBTR, DMBTR, HSWAE) VALUES ('300','4500000099','00010','00','1','2026','5000000999','0001','20260105','S','EUR','1.00','1.00','EUR')");
  await addRelation(db, 'EXP_COM', ['BUKRS', 'PERIOD', 'BASIS', 'CCY', 'LINES', 'AMOUNT'], [
    ['S003', '202601', 'DOCUMENT', 'EUR', 2, 10], ['S003', '202601', 'LOCAL', 'EUR', 2, 10],
    ['S004', '202601', 'DOCUMENT', 'EUR', 1, 27.5], ['S004', '202601', 'LOCAL', 'EUR', 1, 27.5],
  ]);
  // The build totals come from a relation that holds several years; the year's rows only are read, and the months are added.
  await addRelation(db, 'EXP_COM_B', ['BUKRS', 'PERIOD', 'BASIS', 'CCY', 'N', 'AMOUNT'], [
    ['S003', '202601', 'DOCUMENT', 'EUR', 1, 5], ['S003', '202601', 'LOCAL', 'EUR', 1, 5], ['S003', '202602', 'DOCUMENT', 'EUR', 1, 15], ['S003', '202602', 'LOCAL', 'EUR', 1, 15],
    ['S004', '202601', 'DOCUMENT', 'EUR', 1, 27.5], ['S004', '202601', 'LOCAL', 'EUR', 1, 27.5], ['S003', '202512', 'LOCAL', 'EUR', 4, 4000],
  ]);
  const controls = configuredControls({
    committed: { relation: 'EXP_COM', columns },
    committed_build: { relation: 'EXP_COM_B', columns: { company_code: 'BUKRS', period: 'PERIOD', basis: 'BASIS', currency: 'CCY', count: 'N', total: 'AMOUNT' } },
  });
  const result = await runNow(db, 'admin1', { load: { year: '2026', source: 'qas-extract' }, measures: ['committed'], controls });
  assert.deepEqual([result.status, result.measures.map((m) => [m.status, m.problem])], ['published', [['published', '']]]);
  const loaded = await db.run(SELECT.from('jod.raw.EKKO').where({ load_id: result.load_id, EBELN: '4500000099' }));
  assert.equal(loaded.length, 1, 'the older PO is in RAW');
  const lines = await db.run(SELECT.from('jod.mart.CommittedLines').where({ version: 1 }));
  assert.equal(lines.length, 3);
  assert.ok(!JSON.stringify(lines).includes('4500000099'));
});

test('Down-payment chains: the source row counts and FI totals are read from outside, and a wrong count keeps the version off', async () => {
  const setup = async (chains) => {
    const db = await fresh(null, 'down-payments');
    await addRelation(db, 'EXP_DPC_N', ['BUKRS', 'CH', 'DOC', 'SEG'], [['S003', chains, 8, 16]]);
    await addRelation(db, 'EXP_DPC_FI', ['BUKRS', 'CCY', 'PK', 'SPGL', 'DC', 'AMOUNT'], [
      // Gross FI totals that agree with the scenario's gross bridge: nothing awaiting release, 123.46 retention held
      ['S003', 'EUR', '39', 'K', 'H', 0.75], ['S003', 'EUR', '39', 'K', 'S', 0.75], ['S003', 'EUR', '39', 'J', 'H', 123.46]]);
    return { db, controls: configuredControls({
      dpc_counts: { relation: 'EXP_DPC_N', columns: { company_code: 'BUKRS', chain_rows: 'CH', document_rows: 'DOC', segment_rows: 'SEG' } },
      dpc_fi: { relation: 'EXP_DPC_FI', columns: { BUKRS: 'BUKRS', CURRENCY: 'CCY', POSTING_KEY: 'PK', SP_GL_IND: 'SPGL', SHKZG: 'DC', AMT_DOCCUR_NET: 'AMOUNT' } } }) };
  };
  const run = ({ db, controls }) => runNow(db, 'admin1', { load: { year: '2025', source: 'qas-extract' }, measures: ['down-payment-chains'], controls });

  const good = await setup(2);
  const result = await run(good);
  assert.deepEqual([result.status, result.measures.map((m) => [m.status, m.problem])], ['published', [['published', '']]]);
  assert.equal(await activeVersion(good.db, 'down-payment-chains'), 1);

  const wrong = await setup(3);
  const refused = await run(wrong);
  assert.equal(refused.measures[0].status, 'build-failed');
  assert.match(refused.measures[0].problem, /source coverage does not match for S003/);
  assert.equal(await activeVersion(wrong.db, 'down-payment-chains'), null);

  // Without FI totals nothing checks the amounts: the run is refused.
  const noFi = await setup(2);
  const withoutFi = await run({ db: noFi.db, controls: configuredControls({ dpc_counts: { relation: 'EXP_DPC_N', columns: { company_code: 'BUKRS', chain_rows: 'CH', document_rows: 'DOC', segment_rows: 'SEG' } } }) });
  assert.deepEqual([withoutFi.measures[0].status, withoutFi.measures[0].problem], ['build-failed', 'No FI totals for down-payment chains']);
  assert.equal(await activeVersion(noFi.db, 'down-payment-chains'), null);

  // A company with chains but no FI row would publish unchecked: refused, and named.
  const partial = await setup(2);
  await addRelation(partial.db, 'EXP_DPC_N2', ['BUKRS', 'CH', 'DOC', 'SEG'], [['S003', 2, 8, 16], ['S009', 0, 0, 0]]);
  const twoCompanies = configuredControls({
    dpc_counts: { relation: 'EXP_DPC_N2', columns: { company_code: 'BUKRS', chain_rows: 'CH', document_rows: 'DOC', segment_rows: 'SEG' } },
    dpc_fi: { relation: 'EXP_DPC_FI', columns: { BUKRS: 'BUKRS', CURRENCY: 'CCY', POSTING_KEY: 'PK', SP_GL_IND: 'SPGL', SHKZG: 'DC', AMT_DOCCUR_NET: 'AMOUNT' } },
  });
  const uncovered = await run({ db: partial.db, controls: twoCompanies });
  assert.deepEqual([uncovered.measures[0].status, uncovered.measures[0].problem], ['build-failed', 'No FI totals for company: S009']);
  assert.equal(await activeVersion(partial.db, 'down-payment-chains'), null);

  // A real load whose FI totals differ from the chain amounts does not go live; the synthetic label would only warn.
  const off = await setup(2);
  await off.db.run("UPDATE EXP_DPC_FI SET AMOUNT = AMOUNT + 1 WHERE SPGL = 'J'");
  const differs = await run(off);
  assert.equal(differs.measures[0].status, 'build-failed');
  assert.match(differs.measures[0].problem, /DPC gross FI totals differ for: S003\/EUR\/retention_held \(J\)/);
  assert.equal(await activeVersion(off.db, 'down-payment-chains'), null);

  const none = await fresh(null, 'down-payments');
  const missing = await run({ db: none, controls: configuredControls({}) });
  assert.match(missing.measures[0].problem, /No source row counts/);
});

// What Open Commitment should be, worked out here from the ledger's lines with the decision table written out again
// (deleted, final invoice or no invoice expected: 0; delivery completed: received less invoiced, else net less invoiced;
// floored at zero; returns negative) so that the run's own result is not what it is compared with.
const places = { BHD: 3, JPY: 0, EUR: 2 };
const scaled = (text, currency) => {
  const [whole, fraction = ''] = text.split('.');
  return BigInt(whole + fraction.padEnd(places[currency], '0').slice(0, places[currency]));
};
const show = (value, currency) => {
  const p = places[currency]; const negative = value < 0n; const v = negative ? -value : value;
  const body = p === 0 ? String(v) : `${v / 10n ** BigInt(p)}.${String(v % 10n ** BigInt(p)).padStart(p, '0')}`;
  return Number(`${negative ? '-' : ''}${body}`);
};

// What Committed should be, worked out here from the ledger's lines: every line counted and its net totalled for the build
// check; PO lines that are ACTIVE or DELETED by month (a month with only other lines still has a row, with 0 lines), returns
// negative, and a deleted line at what was consumed (not its net).
function committedFigures(lines) {
  const build = new Map(); const months = new Map();
  const add = (map, key, make) => { if (!map.has(key)) map.set(key, make()); return map.get(key); };
  for (const l of lines) for (const [basis, currency, net, consumed] of [
    ['DOCUMENT', l.currency_document, l.net_document, l.consumed_document],
    ['LOCAL', l.currency_local, l.net_local, l.consumed_local]]) {
    const b = add(build, JSON.stringify([l.company_code, basis, currency]), () => ({ company_code: l.company_code, basis, currency, count: 0, net: 0n }));
    b.count += 1; b.net += scaled(net, currency);
    // Every group that has a line is in the source's totals, with 0 lines when none of its lines is selected (held, blocked, unreleased).
    const period = l.document_date.slice(0, 7).replace('-', '');
    const m = add(months, JSON.stringify([l.company_code, period, basis, currency]), () => ({ company_code: l.company_code, period, basis, currency, lines: 0, total: 0n }));
    if (l.document_category !== 'PO' || !['ACTIVE', 'DELETED'].includes(l.item_state)) continue;
    const value = scaled(l.item_state === 'DELETED' ? consumed : net, currency);
    m.lines += 1; m.total += l.return_item === 'Y' ? -value : value;
  }
  return {
    committed_build: [...build.values()].map((g) => [g.company_code, g.basis, g.currency, g.count, show(g.net, g.currency)]),
    committed: [...months.values()].map((g) => [g.company_code, g.period, g.basis, g.currency, g.lines, show(g.total, g.currency)]),
  };
}

// The source's account-row counts for Allocation, counted here from the scenario's EKKN file (client 300 only) over the PO lines
// that Committed selects (active or deleted): account rows per company, and how many of those lines have any.
function allocationFigures(lines) {
  const accounts = parseCsv(readFileSync(new URL('../load/synthetic/purchasing/EKKN.csv', import.meta.url), 'utf8')).rows.filter((r) => r.MANDT === '300');
  const selected = lines.filter((l) => l.document_category === 'PO' && ['ACTIVE', 'DELETED'].includes(l.item_state));
  const out = new Map();
  for (const l of selected) {
    const own = accounts.filter((a) => a.EBELN === l.document_key && a.EBELP === l.line_key);
    const g = out.get(l.company_code) ?? { company_code: l.company_code, rows: 0, assigned: 0 };
    g.rows += own.length; g.assigned += own.length ? 1 : 0; out.set(l.company_code, g);
  }
  return [...out.values()].map((g) => [g.company_code, g.rows, g.assigned]);
}

// What the source's Lifecycle status groups should be, worked out with the oracle's CASE rules written out again (EXP_LIFECYCLE):
// delivery and invoice status per PO line, grouped with the signed net (a return line is negative).
function lifecycleFigures(lines) {
  const groups = new Map();
  for (const l of lines) {
    if (l.document_category !== 'PO' || !['ACTIVE', 'DELETED'].includes(l.item_state)) continue;
    const c = l.currency_document;
    const net = scaled(l.net_document, c); const rec = scaled(l.received_document, c); const inv = scaled(l.invoiced_document, c);
    const deleted = l.item_state === 'DELETED';
    const delivery = deleted ? 'CANCELLED' : l.delivery_completed === 'Y' ? 'COMPLETED' : rec === 0n ? 'NOT_DELIVERED' : rec < net ? 'PARTIALLY_DELIVERED' : 'DELIVERED';
    const invoice = deleted ? 'CANCELLED' : l.invoice_expected === 'N' ? 'NOT_EXPECTED' : l.final_invoice === 'Y' ? 'FINAL' : inv === 0n ? 'NOT_INVOICED' : inv < net ? 'PARTIALLY_INVOICED' : 'INVOICED';
    for (const [dimension, status] of [['DELIVERY', delivery], ['INVOICE', invoice]]) {
      const key = JSON.stringify([l.company_code, dimension, status, c]);
      const g = groups.get(key) ?? { company_code: l.company_code, dimension, status, currency: c, lines: 0, net: 0n };
      g.lines += 1; g.net += l.return_item === 'Y' ? -net : net; groups.set(key, g);
    }
  }
  return [...groups.values()].map((g) => [g.company_code, 'PO', g.dimension, g.status, g.currency, g.lines, show(g.net, g.currency)]);
}

function openFigures(lines) {
  const groups = new Map(); const get = (key, make) => { if (!groups.has(key)) groups.set(key, make()); return groups.get(key); };
  for (const l of lines) for (const [basis, currency, net, received, invoiced] of [
    ['DOCUMENT', l.currency_document, l.net_document, l.received_document, l.invoiced_document],
    ['LOCAL', l.currency_local, l.net_local, l.received_local, l.invoiced_local]]) {
    const key = JSON.stringify([l.company_code, basis, currency]);
    const g = get(key, () => ({ company_code: l.company_code, basis, currency, count: 0, net: 0n, received: 0n, invoiced: 0n, lines: 0, open: 0n }));
    g.count += 1; g.net += scaled(net, currency); g.received += scaled(received, currency); g.invoiced += scaled(invoiced, currency);
    if (l.document_category === 'PO' && ['ACTIVE', 'DELETED'].includes(l.item_state)) {
      const zero = l.item_state === 'DELETED' || l.final_invoice === 'Y' || l.invoice_expected === 'N';
      const limit = l.delivery_completed === 'Y' ? scaled(received, currency) : scaled(net, currency);
      let open = zero ? 0n : limit - scaled(invoiced, currency);
      if (open < 0n) open = 0n;
      g.lines += 1; g.open += l.return_item === 'Y' ? -open : open;
    }
  }
  const counted = new Map();
  for (const l of lines) {
    if (l.document_category === 'PO' && ['ACTIVE', 'DELETED'].includes(l.item_state)) {
      const c = counted.get(l.company_code) ?? { headers: new Set(), lines: 0 };
      c.headers.add(l.document_key); c.lines += 1; counted.set(l.company_code, c);
    }
  }
  const all = [...groups.values()];
  return {
    po_counts: [...counted].map(([company, c]) => [company, c.headers.size, c.lines]),
    open_build: all.map((g) => [g.company_code, g.basis, g.currency, g.count, show(g.net, g.currency)]),
    open_progress: all.map((g) => [g.company_code, g.basis, g.currency, show(g.received, g.currency), show(g.invoiced, g.currency)]),
    open: all.filter((g) => g.lines > 0).map((g) => [g.company_code, g.basis, g.currency, g.lines, show(g.open, g.currency)]),
  };
}

// The purchasing scenario with its BHD to JPY rate, and the source's totals worked out from a reference ledger.
async function purchasingSetup() {
  const withFactor = async () => {
    const d = await fresh(null, 'purchasing');
    await d.run("INSERT INTO SRC_TCURF (MANDT, KURST, FCURR, TCURR, GDATU, FFACT, TFACT) VALUES ('300','M','BHD','JPY','79739898',1,1)");
    return d;
  };
  const ref = await cds.deploy(model).to({ kind: 'sqlite', credentials: { url: ':memory:' } });
  ref.model = cds.compile.for.nodejs(model);
  const refLoad = await loadSynthetic(ref, 'purchasing');
  await ref.run(cds.ql.INSERT.into('jod.raw.TCURF').entries({ load_id: refLoad, source: 'synthetic', MANDT: '300', KURST: 'M', FCURR: 'BHD', TCURR: 'JPY', GDATU: '79739898', FFACT: 1, TFACT: 1 }));
  const ledgerLines = (await poLedger(ref, refLoad, '2026')).lines;
  const figures = { ...openFigures(ledgerLines), ...committedFigures(ledgerLines), allocation_accounts: allocationFigures(ledgerLines), lifecycle_statuses: lifecycleFigures(ledgerLines) };
  assert.ok(figures.open.length > 0);
  const set = async (db, f) => {
    await addRelation(db, 'OPEN_B', ['BUKRS', 'BASIS', 'CCY', 'N', 'AMOUNT'], f.open_build);
    await addRelation(db, 'OPEN_P', ['BUKRS', 'BASIS', 'CCY', 'REC', 'INV'], f.open_progress);
    await addRelation(db, 'OPEN_T', ['BUKRS', 'BASIS', 'CCY', 'LINES', 'AMOUNT'], f.open);
    await addRelation(db, 'PO_N', ['BUKRS', 'H', 'L'], f.po_counts);
    await addRelation(db, 'COM_B', ['BUKRS', 'BASIS', 'CCY', 'N', 'AMOUNT'], f.committed_build);
    await addRelation(db, 'LIFE_S', ['BUKRS', 'CAT', 'DIM', 'STATUS', 'CCY', 'LINES', 'AMOUNT'], f.lifecycle_statuses);
    await addRelation(db, 'ALLOC_A', ['BUKRS', 'ROWS_', 'ASSIGNED'], f.allocation_accounts);
    await addRelation(db, 'COM_M', ['BUKRS', 'PERIOD', 'BASIS', 'CCY', 'LINES', 'AMOUNT'], f.committed);
    return configuredControls({
      committed_build: { relation: 'COM_B', columns: { company_code: 'BUKRS', basis: 'BASIS', currency: 'CCY', count: 'N', total: 'AMOUNT' } },
      committed: { relation: 'COM_M', columns },
      lifecycle_statuses: { relation: 'LIFE_S', columns: { company_code: 'BUKRS', category: 'CAT', dimension: 'DIM', status: 'STATUS', currency: 'CCY', lines: 'LINES', total: 'AMOUNT' } },
      allocation_accounts: { relation: 'ALLOC_A', columns: { company_code: 'BUKRS', account_rows: 'ROWS_', assigned_lines: 'ASSIGNED' } },
      open_build: { relation: 'OPEN_B', columns: { company_code: 'BUKRS', basis: 'BASIS', currency: 'CCY', count: 'N', total: 'AMOUNT' } },
      open_progress: { relation: 'OPEN_P', columns: { company_code: 'BUKRS', basis: 'BASIS', currency: 'CCY', received: 'REC', invoiced: 'INV' } },
      open: { relation: 'OPEN_T', columns: { company_code: 'BUKRS', basis: 'BASIS', currency: 'CCY', lines: 'LINES', total: 'AMOUNT' } },
      po_counts: { relation: 'PO_N', columns: { company_code: 'BUKRS', po_headers: 'H', po_lines: 'L' } },
    });
  };
  return { withFactor, figures, set };
}

test('Open Commitment is built from the ledger and checked against three outside sets before it is published', async () => {
  const { withFactor, figures, set } = await purchasingSetup();
  const db = await withFactor();
  const result = await runNow(db, 'admin1', { load: { year: '2026', source: 'qas-extract' }, measures: ['open-commitment'], controls: await set(db, figures) });
  assert.deepEqual([result.status, result.measures.map((m) => [m.status, m.problem])], ['published', [['published', '']]]);
  assert.equal(await activeVersion(db, 'open-commitment'), 1);
  // The EUR PO with PO rate 0 cannot be valued: it is counted, not dropped.
  const notes = await db.run(SELECT.from('jod.core.LedgerNotes').where({ load_id: result.load_id }));
  assert.deepEqual(notes.map((n) => [n.measure, n.company_code, n.reason, n.items]), [['open-commitment', 'S001', 'no PO rate', 1]]);

  // One open total that differs by a unit keeps the version off.
  const bad = await withFactor();
  const off = { ...figures, open: figures.open.map((r, i) => (i ? r : [...r.slice(0, 4), r[4] + 1])) };
  const refused = await runNow(bad, 'admin1', { load: { year: '2026', source: 'qas-extract' }, measures: ['open-commitment'], controls: await set(bad, off) });
  assert.deepEqual(refused.measures.map((m) => m.status), ['not-published']);
  assert.equal(await activeVersion(bad, 'open-commitment'), null);

  // A progress total that differs stops the build itself.
  const bad2 = await withFactor();
  const off2 = { ...figures, open_progress: figures.open_progress.map((r, i) => (i ? r : [...r.slice(0, 3), r[3] + 1, r[4]])) };
  const stopped = await runNow(bad2, 'admin1', { load: { year: '2026', source: 'qas-extract' }, measures: ['open-commitment'], controls: await set(bad2, off2) });
  assert.equal(stopped.measures[0].status, 'build-failed');
  assert.match(stopped.measures[0].problem, /progress controls differ/);
});

test('Committed and the control views count a deleted line the same way: in the line count, at what was consumed', async () => {
  const { withFactor, figures, set } = await purchasingSetup();
  const run = (db, controls) => runNow(db, 'admin1', { load: { year: '2026', source: 'qas-extract' }, measures: ['committed'], controls });
  // The scenario's deleted PO line (net 50.000, consumed 20.000) is in the source's line count and totalled at 20.000.
  const sourceLines = figures.committed.filter((r) => r[2] === 'DOCUMENT' && r[3] === 'BHD' && r[0] === 'S001').reduce((n, r) => n + r[4], 0);
  assert.ok(sourceLines >= 2);

  const db = await withFactor();
  const result = await run(db, await set(db, figures));
  assert.deepEqual([result.status, result.measures.map((m) => [m.status, m.problem])], ['published', [['published', '']]]);
  const lines = await db.run(SELECT.from('jod.core.CommittedLines').where({ load_id: result.load_id }));
  const deleted = lines.find((l) => l.document_key === '4500000002');
  assert.equal(Number(deleted.amount_document), 20);

  // A view that counted the deleted line at its net (50.000) instead of what was consumed would not match the app.
  const bad = await withFactor();
  const net = { ...figures, committed: figures.committed.map((r, i) => (i || r[2] !== 'DOCUMENT' || r[3] !== 'BHD' ? r : [...r.slice(0, 5), r[5] + 30])) };
  const refused = await run(bad, await set(bad, net));
  assert.deepEqual(refused.measures.map((m) => m.status), ['not-published']);
  assert.equal(await activeVersion(bad, 'committed'), null);
});

test('Allocation splits the Committed amounts over the account lines and is checked against the source\'s Committed totals and account rows', async () => {
  const { withFactor, figures, set } = await purchasingSetup();
  const run = (db, controls) => runNow(db, 'admin1', { load: { year: '2026', source: 'qas-extract' }, measures: ['allocation'], controls });
  assert.ok(figures.allocation_accounts.some((r) => r[1] >= 3), 'the scenario has a split over three accounts');

  const db = await withFactor();
  // Account lines are read in blocks of PO numbers and only the columns used, never the whole of EKKN.
  const seen = [];
  const dbRun = db.run.bind(db);
  db.run = (query, ...rest) => { seen.push(JSON.stringify(query)); return dbRun(query, ...rest); };
  const result = await run(db, await set(db, figures));
  db.run = dbRun;
  const accountReads = seen.filter((sql) => /jod\.raw\.EKKN/.test(sql));
  assert.ok(accountReads.length > 0 && accountReads.every((sql) => /"in"/.test(sql) && /SAKTO/.test(sql) && /"columns"/.test(sql)), 'EKKN is read by PO list and column list');
  assert.deepEqual([result.status, result.measures.map((m) => [m.status, m.problem])], ['published', [['published', '']]]);
  assert.equal(await activeVersion(db, 'allocation'), 1);
  const rows = await db.run(SELECT.from('jod.core.AllocationLines').where({ load_id: result.load_id }));
  const of = (po, line, basis) => rows.filter((r) => r.document_key === po && r.line_key === line && r.basis === basis)
    .sort((a, b) => a.account_line.localeCompare(b.account_line)).map((r) => [r.account_line, Number(r.amount)]);
  // Three equal quantities: 100.125 BHD splits exactly; 1000 JPY leaves 1 over, which goes to the first of the equal shares.
  assert.deepEqual(of('4500000001', '00010', 'DOCUMENT'), [['01', 33.375], ['02', 33.375], ['03', 33.375]]);
  assert.deepEqual(of('4500000001', '00010', 'LOCAL'), [['01', 334], ['02', 333], ['03', 333]]);
  // A return line is negative; one account line takes all of it.
  assert.deepEqual(of('4500000001', '00020', 'DOCUMENT'), [['01', -10]]);
  // 60 / 40 percent, and a 70 / 30 value split (net 100).
  assert.deepEqual(of('4500000008', '00010', 'DOCUMENT'), [['01', 15], ['02', 10]]);
  assert.deepEqual(of('4500000006', '00010', 'DOCUMENT'), [['01', 70], ['02', 30]]);
  // A deleted line is split at what was consumed (20.000), not its net (50.000); a line with no account line stays whole and unassigned.
  assert.deepEqual(rows.filter((r) => r.document_key === '4500000002' && r.basis === 'DOCUMENT').map((r) => [r.account_line, Number(r.amount)]), [['', 20]]);

  // The WBS key is numeric: SAP may hand an unused one over as '00000000'. That counts as not set, in both directions:
  // a cost-centre line is still fine, and a G/L account line with no assignment object is conserved as unassigned.
  const zeros = await withFactor();
  await zeros.run("UPDATE SRC_EKKN SET PS_PSP_PNR = '00000000' WHERE PS_PSP_PNR = ''");
  const zeroed = await run(zeros, await set(zeros, figures));
  assert.deepEqual(zeroed.measures.map((m) => [m.status, m.problem]), [['published', '']]);
  const kept = await zeros.run(SELECT.from('jod.core.AllocationLines').where({ load_id: zeroed.load_id, document_key: '4500000006' }));
  assert.ok(kept.length > 0 && kept.every((r) => r.wbs_element === '' || r.wbs_element === 'P-200-01'), 'a zero WBS is stored as empty');
  // A G/L account with no account-assignment object (no cost centre, WBS, asset, order or network) is accepted:
  // its share keeps the amount, has blank assignment keys, and is listed as unassigned_account_line.
  const glOnly = await withFactor();
  await glOnly.run("UPDATE SRC_EKKN SET KOSTL = '', PS_PSP_PNR = '00000000' WHERE EBELN = '4500000008' AND ZEKKN = '01'");
  const glOnlyResult = await run(glOnly, await set(glOnly, figures));
  assert.deepEqual(glOnlyResult.measures.map((m) => [m.status, m.problem]), [['published', '']]);
  const unassigned = await glOnly.run(SELECT.from('jod.core.AllocationLines')
    .where({ load_id: glOnlyResult.load_id, document_key: '4500000008', account_line: '01', basis: 'DOCUMENT' }));
  assert.equal(unassigned.length, 1);
  assert.deepEqual([unassigned[0].cost_center, unassigned[0].wbs_element, unassigned[0].gl_account,
    unassigned[0].anln1, unassigned[0].aufnr, unassigned[0].nplnr, Number(unassigned[0].amount)], ['', '', '610000', '', '', '', 15]);
  const unassignedNotes = await glOnly.run(SELECT.from('jod.core.LedgerNotes')
    .where({ load_id: glOnlyResult.load_id, measure: 'allocation', reason: 'unassigned_account_line' }));
  assert.deepEqual(unassignedNotes.map((n) => [n.company_code, n.reason, Number(n.items)]),
    [['S001', 'unassigned_account_line', 1]]);
  // A row with no G/L account and no assignment object at all is accepted the same way: its share
  // keeps the amount, has blank assignment keys and G/L, and is listed as unassigned_account_line.
  const noGlNoObject = await withFactor();
  await noGlNoObject.run("UPDATE SRC_EKKN SET KOSTL = '', PS_PSP_PNR = '00000000', SAKTO = '' WHERE EBELN = '4500000008' AND ZEKKN = '01'");
  const noGlNoObjectResult = await run(noGlNoObject, await set(noGlNoObject, figures));
  assert.deepEqual(noGlNoObjectResult.measures.map((m) => [m.status, m.problem]), [['published', '']]);
  const noGlUnassigned = await noGlNoObject.run(SELECT.from('jod.core.AllocationLines')
    .where({ load_id: noGlNoObjectResult.load_id, document_key: '4500000008', account_line: '01', basis: 'DOCUMENT' }));
  assert.equal(noGlUnassigned.length, 1);
  assert.deepEqual([noGlUnassigned[0].cost_center, noGlUnassigned[0].wbs_element, noGlUnassigned[0].gl_account,
    noGlUnassigned[0].anln1, noGlUnassigned[0].aufnr, noGlUnassigned[0].nplnr, Number(noGlUnassigned[0].amount)], ['', '', '', '', '', '', 15]);
  const noGlNotes = await noGlNoObject.run(SELECT.from('jod.core.LedgerNotes')
    .where({ load_id: noGlNoObjectResult.load_id, measure: 'allocation', reason: 'unassigned_account_line' }));
  assert.deepEqual(noGlNotes.map((n) => [n.company_code, n.reason, Number(n.items)]),
    [['S001', 'unassigned_account_line', 1]]);
  // A row with no G/L account but a cost centre still refuses exactly as before, naming the count.
  const noGl = await withFactor();
  await noGl.run("UPDATE SRC_EKKN SET SAKTO = '' WHERE EBELN = '4500000008' AND ZEKKN = '01'");
  const refusedNoGl = await run(noGl, await set(noGl, figures));
  assert.equal(refusedNoGl.measures[0].status, 'build-failed');
  assert.match(refusedNoGl.measures[0].problem, /Allocation: 1 account lines have no G\/L account/);
  assert.equal(await activeVersion(noGl, 'allocation'), null);

  // One account row more in the source, or one line more with accounts, keeps the version off; so does a Committed total that differs.
  const refuse = async (changed, pattern) => {
    const bad = await withFactor();
    const refused = await run(bad, await set(bad, changed));
    assert.equal(refused.measures[0].status, 'build-failed');
    assert.match(refused.measures[0].problem, pattern);
    assert.equal(await activeVersion(bad, 'allocation'), null);
  };
  await refuse({ ...figures, allocation_accounts: figures.allocation_accounts.map((r, i) => (i ? r : [r[0], r[1] + 1, r[2]])) }, /account row controls do not reconcile/);
  await refuse({ ...figures, allocation_accounts: figures.allocation_accounts.map((r, i) => (i ? r : [r[0], r[1], r[2] + 1])) }, /differ from the source/);
  await refuse({ ...figures, committed: figures.committed.map((r, i) => (i ? r : [...r.slice(0, 5), r[5] + 1])) }, /source totals do not reconcile/);
});

test('Invoice timing pairs each invoice with its single goods receipt and is checked against the source\'s invoice and ambiguous counts', async () => {
  // Counted by hand from the scenario's EKBE file (client 300, invoice receipts posted in 2026): S001 has four (4500000001 has two goods
  // receipts, so it is ambiguous; 4500000002, 5600000001 and 4500000008 have one each), S002 has one (4500000006).
  const run = (db, rows) => addRelation(db, 'TIM', ['BUKRS', 'PERIOD', 'INVOICES', 'AMBIGUOUS'], rows).then(() => runNow(db, 'admin1', {
    load: { year: '2026', source: 'qas-extract' }, measures: ['invoice-timing'],
    controls: configuredControls({ timing_invoices: { relation: 'TIM', columns: { company_code: 'BUKRS', period: 'PERIOD', invoices: 'INVOICES', ambiguous: 'AMBIGUOUS' } } }) }));
  const db = await fresh(null, 'purchasing');
  const reads = [];
  db.before('READ', (req) => { reads.push(JSON.stringify(req.query)); });
  // The source gives months; they are added. A 2025 row belongs to another year and is not read.
  const result = await run(db, [['S001', '202601', 3, 1], ['S001', '202602', 1, 0], ['S002', '202602', 1, 0], ['S001', '202512', 9, 9]]);
  assert.deepEqual([result.status, result.measures.map((m) => [m.status, m.problem])], ['published', [['published', '']]]);
  // The history is read per block of PO numbers and only receipts and invoices; items by the same block; never a whole table.
  const timingReads = reads.filter((q) => /jod\.raw\.(EKPO|EKBE)/.test(q) && !/"distinct"/.test(q) && /"columns"/.test(q));
  assert.ok(timingReads.length >= 2 && timingReads.every((q) => /"in"/.test(q)));
  assert.equal(await activeVersion(db, 'invoice-timing'), 1);
  const groups = await db.run(SELECT.from('jod.core.TimingGroups').where({ load_id: result.load_id }));
  const byCompany = Object.fromEntries(groups.map((g) => [g.company_code, g]));
  // S001 lags: 4500000002 22 Jan to 31 Jan = 9, 5600000001 25 Jan to 5 Feb = 11, 4500000008 27 Jan to 10 Feb = 14; median 11.
  assert.deepEqual([byCompany.S001.measured, byCompany.S001.unknown, byCompany.S001.ambiguous_invoices, Number(byCompany.S001.median_days)], [3, 0, 1, 11]);
  assert.deepEqual([byCompany.S002.measured, byCompany.S002.ambiguous_invoices, Number(byCompany.S002.median_days)], [1, 0, 17]);
  // The pairs behind those figures are stored, one row each.
  const pairs = await db.run(SELECT.from('jod.core.TimingPairs').where({ load_id: result.load_id }).orderBy('company_code', 'days'));
  assert.deepEqual(pairs.map((p) => [p.company_code, p.document_key, p.days]),
    [['S001', '4500000002', 9], ['S001', '5600000001', 11], ['S001', '4500000008', 14], ['S002', '4500000006', 17]]);

  // One invoice more, or one ambiguous less, in the source: the run is refused. A company the source lists nothing for must have none.
  for (const wrong of [[['S001', '202601', 5, 1], ['S002', '202601', 1, 0]], [['S001', '202601', 4, 0], ['S002', '202601', 1, 0]], [['S001', '202601', 4, 1]]]) {
    const bad = await run(await fresh(null, 'purchasing'), wrong);
    assert.equal(bad.measures[0].status, 'build-failed');
    assert.match(bad.measures[0].problem, /invoice counts differ from the source for/);
  }
});

test('Fiscal periods regroup the Invoiced lines by calendar month, are checked against the source\'s monthly totals and refuse other fiscal year variants', async () => {
  const run = (db, measures = ['fiscal-periods']) => runNow(db, 'admin1', config({ measures }));
  const db = await fresh();
  const result = await run(db, ['invoiced', 'fiscal-periods']);
  assert.deepEqual([result.status, result.measures.map((m) => [m.measure, m.status, m.problem])], ['published', [['invoiced', 'published', ''], ['fiscal-periods', 'published', '']]]);
  assert.equal(await activeVersion(db, 'fiscal-periods'), 1);
  const periods = await db.run(SELECT.from('jod.mart.FiscalPeriodTotals').where({ version: 1 }));
  assert.ok(periods.length > 0 && periods.every((r) => r.fiscal_year === '2026' && r.fiscal_period === 1), 'January 2026 lines are in period 1');

  // Fiscal periods can run on their own: the Invoiced lines are built for the load first.
  assert.deepEqual((await run(await fresh())).measures.map((m) => [m.status, m.problem]), [['published', '']]);

  // A source whose monthly totals differ by one line keeps the version off.
  const off = TOTALS.map((r, i) => (i ? r : [...r.slice(0, 4), r[4] + 1, r[5]]));
  const refused = await run(await fresh(off));
  assert.deepEqual(refused.measures.map((m) => m.status), ['not-published']);

  // A company with another fiscal year variant, or none, is refused with its name and the variant.
  const other = await fresh();
  await other.run("UPDATE SRC_T001 SET PERIV = 'V3' WHERE BUKRS = 'S002'");
  const variant = await run(other);
  assert.equal(variant.measures[0].status, 'build-failed');
  assert.match(variant.measures[0].problem, /S002 \(variant V3\)/);
  const none = await fresh();
  await none.run("UPDATE SRC_T001 SET PERIV = '' WHERE BUKRS = 'S001'");
  assert.match((await run(none)).measures[0].problem, /S001 \(no fiscal year variant\)/);
});

test('Lifecycle PO-line statuses are built from the ledger and checked against the source\'s status groups', async () => {
  const { withFactor, figures, set } = await purchasingSetup();
  const run = (db, controls) => runNow(db, 'admin1', { load: { year: '2026', source: 'qas-extract' }, measures: ['lifecycle'], controls });
  const statuses = new Set(figures.lifecycle_statuses.map((r) => `${r[2]}:${r[3]}`));
  for (const wanted of ['DELIVERY:CANCELLED', 'DELIVERY:PARTIALLY_DELIVERED', 'INVOICE:CANCELLED', 'INVOICE:NOT_INVOICED']) assert.ok(statuses.has(wanted), `the scenario has a ${wanted} line`);

  const db = await withFactor();
  const result = await run(db, await set(db, figures));
  assert.deepEqual([result.status, result.measures.map((m) => [m.status, m.problem])], ['published', [['published', '']]]);
  assert.equal(await activeVersion(db, 'lifecycle'), 1);
  const rows = await db.run(SELECT.from('jod.core.LifecycleStatusGroups').where({ load_id: result.load_id }));
  assert.ok(rows.length > 0 && rows.every((r) => r.group_kind === 'PO_LINE'), 'no payment statuses are built');
  assert.equal(rows.filter((r) => r.dimension === 'DELIVERY').reduce((n, r) => n + r.line_count, 0), figures.lifecycle_statuses.filter((r) => r[2] === 'DELIVERY').reduce((n, r) => n + r[5], 0));

  // The order lines behind the groups are stored: each group's line count and signed net are those of its lines.
  const lines = await db.run(SELECT.from('jod.core.LifecycleLines').where({ load_id: result.load_id }));
  const behind = (r) => lines.filter((l) => ['company_code', 'category', 'dimension', 'status', 'currency'].every((f) => l[f] === r[f]));
  for (const r of rows) {
    assert.deepEqual([behind(r).length, behind(r).reduce((n, l) => n + Math.round(Number(l.document_net) * 1000), 0)],
      [Number(r.line_count), Math.round(Number(r.document_net) * 1000)], `${r.company_code} ${r.dimension} ${r.status} ${r.currency}`);
  }
  assert.equal(lines.length, rows.reduce((n, r) => n + Number(r.line_count), 0));

  // The deleted line (4500000002, net 50.000, consumed 20.000) is CANCELLED at its net in both dimensions:
  // the source sums ACTIVE+DELETED (CTL_LIFECYCLE) and EXP_LIFECYCLE carries SG*NET_DOC, never CONS_DOC.
  for (const dimension of ['DELIVERY', 'INVOICE']) {
    const cancelled = figures.lifecycle_statuses.find((r) => r[2] === dimension && r[3] === 'CANCELLED');
    assert.deepEqual([cancelled[5], Number(cancelled[6])], [1, 50], `${dimension} CANCELLED carries the net, not the consumed 20.000`);
    const published = rows.find((r) => r.dimension === dimension && r.status === 'CANCELLED');
    assert.deepEqual([Number(published.line_count), Number(published.document_net)], [1, 50]);
  }

  // One line in the wrong status in the source, or a net that differs, keeps the version off and names the group.
  const refuse = async (changed, pattern) => {
    const bad = await withFactor();
    const refused = await run(bad, await set(bad, changed));
    assert.equal(refused.measures[0].status, 'build-failed');
    assert.match(refused.measures[0].problem, pattern);
    assert.equal(await activeVersion(bad, 'lifecycle'), null);
  };
  const first = figures.lifecycle_statuses[0];
  await refuse({ ...figures, lifecycle_statuses: figures.lifecycle_statuses.map((r, i) => (i ? r : [...r.slice(0, 5), r[5] + 1, r[6]])) }, new RegExp(`Lifecycle statuses differ from the source for: ${first[0]} PO ${first[2]} ${first[3]} ${first[4]}`));
  await refuse({ ...figures, lifecycle_statuses: figures.lifecycle_statuses.map((r, i) => (i ? r : [...r.slice(0, 6), r[6] + 1])) }, /Lifecycle statuses differ from the source/);
  await refuse({ ...figures, lifecycle_statuses: figures.lifecycle_statuses.slice(1) }, /Lifecycle statuses differ from the source/);

  // The refusal carries a value-free diagnostic: differing groups and line counts by dimension/status,
  // split into app-only, source-only, count-mismatch and net-mismatch, with no amount anywhere in it.
  // That split is what tells a stale source table (source-only / short source lines) from a rule fault.
  const problemOf = async (changed) => {
    const bad = await withFactor();
    const refused = await run(bad, await set(bad, changed));
    assert.equal(refused.measures[0].status, 'build-failed');
    assert.equal(await activeVersion(bad, 'lifecycle'), null);
    return refused.measures[0].problem;
  };
  const noAmounts = (problem) => assert.doesNotMatch(problem.split('[diagnostic')[1] ?? '', /\d+\.\d+/, 'the diagnostic carries no amounts');

  const countProblem = await problemOf({ ...figures, lifecycle_statuses: figures.lifecycle_statuses.map((r, i) => (i ? r : [...r.slice(0, 5), r[5] + 1, r[6]])) });
  assert.match(countProblem, new RegExp(`\\[diagnostic \\(counts only, no amounts\\): ${first[2]}/${first[3]} groups=1 appOnly=0 sourceOnly=0 countMismatch=1 netMismatch=0 appLines=${first[5]} sourceLines=${first[5] + 1}\\]`));
  noAmounts(countProblem);

  const netProblem = await problemOf({ ...figures, lifecycle_statuses: figures.lifecycle_statuses.map((r, i) => (i ? r : [...r.slice(0, 6), '999999999'])) });
  assert.match(netProblem, new RegExp(`\\[diagnostic \\(counts only, no amounts\\): ${first[2]}/${first[3]} groups=1 appOnly=0 sourceOnly=0 countMismatch=0 netMismatch=1 appLines=${first[5]} sourceLines=${first[5]}\\]`));
  assert.doesNotMatch(netProblem, /999999999/, 'the mismatched amount itself is never printed');
  noAmounts(netProblem);

  // A company the app load does not have, with a present-but-zero source group (2 lines totalling 0):
  // zero is not absent on either side, so this still refuses as source-only.
  const missingProblem = await problemOf({ ...figures, lifecycle_statuses: [...figures.lifecycle_statuses, ['S999', 'PO', 'DELIVERY', 'NOT_DELIVERED', 'BHD', 2, '0.000']] });
  assert.match(missingProblem, /Lifecycle statuses differ from the source for: S999 PO DELIVERY NOT_DELIVERED BHD/);
  assert.match(missingProblem, /\[diagnostic \(counts only, no amounts\): DELIVERY\/NOT_DELIVERED groups=1 appOnly=0 sourceOnly=1 countMismatch=0 netMismatch=0 appLines=0 sourceLines=2\]/);
  noAmounts(missingProblem);

  // A group the app has but the source lacks (zero-vs-absent on the app side) is app-only, also refused.
  const absentProblem = await problemOf({ ...figures, lifecycle_statuses: figures.lifecycle_statuses.slice(1) });
  assert.match(absentProblem, new RegExp(`\\[diagnostic \\(counts only, no amounts\\): ${first[2]}/${first[3]} groups=1 appOnly=1 sourceOnly=0 countMismatch=0 netMismatch=0 appLines=${first[5]} sourceLines=0\\]`));
  noAmounts(absentProblem);
});

test('the ageing settings in the run are the ones in config/commitment-ageing.json', () => {
  const config = JSON.parse(readFileSync(new URL('../config/commitment-ageing.json', import.meta.url), 'utf8'));
  assert.deepEqual(AGEING_SETTINGS, config);
});

test('Commitment Ageing sorts the same open commitment into buckets and must add up to the source\'s open totals', async () => {
  const { withFactor, figures, set } = await purchasingSetup();
  const run = (db, controls) => runNow(db, 'admin1', { load: { year: '2026', source: 'qas-extract' }, measures: ['commitment-ageing'], controls });

  const db = await withFactor();
  const result = await run(db, await set(db, figures));
  assert.deepEqual([result.status, result.measures.map((m) => [m.status, m.problem])], ['published', [['published', '']]]);
  assert.equal(await activeVersion(db, 'commitment-ageing'), 1);
  const groups = await db.run(SELECT.from('jod.mart.CommitmentAgeingGroups').where({ version: 1 }));
  // S001 BHD open commitment is 50.125 over its buckets (business date 31 December 2026).
  const sum = groups.filter((g) => g.company_code === 'S001' && g.basis === 'DOCUMENT').reduce((total, g) => total + Number(g.open_commitment), 0);
  assert.equal(Math.round(sum * 1000), 50125);

  // The source says the open commitment is one unit more: the buckets cannot add up and nothing goes live.
  const bad = await withFactor();
  const off = { ...figures, open: figures.open.map((r, i) => (i ? r : [...r.slice(0, 4), r[4] + 1])) };
  const refused = await run(bad, await set(bad, off));
  assert.equal(refused.measures[0].status, 'build-failed');
  assert.match(refused.measures[0].problem, /differs from the source's open commitment for: S001\/DOCUMENT\/BHD/);
  assert.equal(await activeVersion(bad, 'commitment-ageing'), null);
});

// The two measures as a real run publishes them must satisfy the drill-down's conditions, or no company would ever open.
test('the drill-down check passes every Open Commitment group of a real run, and not one whose order then differs', async () => {
  const { withFactor, figures, set } = await purchasingSetup();
  const db = await withFactor();
  const result = await runNow(db, 'admin1', { load: { year: '2026', source: 'qas-extract' },
    measures: ['open-commitment', 'commitment-ageing'], controls: await set(db, figures) });
  assert.equal(result.status, 'published');
  const { load_id } = result;
  const groups = await db.run(SELECT.from('jod.mart.OpenCommitmentGroups').where({ version: 1 }));
  // As a request will: P1 to P5, then the proof of P6 to P8 (which walks the real run's RAW rows line by line).
  const check = async (group) => {
    const pair = { company_code: group.company_code, basis: group.basis, currency: group.currency, category: group.category,
      open: { version: 1, load_id }, ageing: { version: 1, load_id } };
    return (await failedCondition(db, pair)) ?? (await proveLines(db, pair)).failed;
  };
  assert.deepEqual([...new Set(groups.map((group) => group.basis))].sort(), ['DOCUMENT', 'LOCAL']);
  for (const group of groups) assert.equal(await check(group), null, `${group.company_code} ${group.basis} ${group.currency}`);

  const [line] = await db.run(SELECT.from('jod.core.CommitmentAgeingLines').where({ load_id }).limit(1));
  await db.run(cds.ql.UPDATE('jod.raw.EKKO').set({ BEDAT: '20260101' }).where({ load_id, EBELN: line.document_key }));
  assert.equal(await check(groups.find((group) => group.company_code === line.company_code && group.basis === 'DOCUMENT'
    && group.currency === line.currency_document)), 'P7');
});

test('PO counts are built from the ledger and checked against the source\'s lines and headers per company', async () => {
  const { withFactor, figures, set } = await purchasingSetup();
  const run = (db, controls) => runNow(db, 'admin1', { load: { year: '2026', source: 'qas-extract' }, measures: ['po-counts'], controls });
  // By hand: S001 has POs 1 (two lines), 2 (deleted), 8 and 9 = 4 headers, 5 lines; S002 has POs 6, 7 (deleted) and 11 = 3 and 3.
  assert.deepEqual(figures.po_counts.sort(), [['S001', 4, 5], ['S002', 3, 3]]);

  const db = await withFactor();
  const result = await run(db, await set(db, figures));
  assert.deepEqual([result.status, result.measures.map((m) => [m.status, m.problem])], ['published', [['published', '']]]);
  assert.equal(await activeVersion(db, 'po-counts'), 1);
  const groups = await db.run(SELECT.from('jod.mart.PoCountGroups').where({ version: 1 }));
  assert.deepEqual(groups.map((g) => [g.company_code, Number(g.po_headers), Number(g.po_lines)]).sort(), [['S001', 4, 5], ['S002', 3, 3]]);

  // One header more at the source is the listed EUR PO's header: source = included + listed, so it publishes (D2).
  const reconciled = await withFactor();
  const plusOne = { ...figures, po_counts: figures.po_counts.map((r, i) => (i ? r : [r[0], r[1] + 1, r[2]])) };
  const accepted = await run(reconciled, await set(reconciled, plusOne));
  assert.deepEqual([accepted.status, accepted.measures.map((m) => [m.status, m.problem])], ['published', [['published', '']]]);

  // Two headers more: one is not a listed row, so the build is refused and nothing goes live.
  const bad = await withFactor();
  const off = { ...figures, po_counts: figures.po_counts.map((r, i) => (i ? r : [r[0], r[1] + 2, r[2]])) };
  const refused = await run(bad, await set(bad, off));
  assert.equal(refused.measures[0].status, 'build-failed');
  assert.match(refused.measures[0].problem, /PO counts differ from the source for: S001/);
  assert.equal(await activeVersion(bad, 'po-counts'), null);

  // Source rows per company come from the net totals: one more is the listed line (source = included + listed);
  // two more is refused as a row count difference.
  const reconciledRows = await withFactor();
  const rowsPlusOne = { ...figures, open_build: figures.open_build.map((r) => (r[0] === 'S001' && r[1] === 'DOCUMENT' && r[2] === 'BHD' ? [r[0], r[1], r[2], r[3] + 1, r[4]] : r)) };
  const acceptedRows = await run(reconciledRows, await set(reconciledRows, rowsPlusOne));
  assert.deepEqual([acceptedRows.status, acceptedRows.measures.map((m) => [m.status, m.problem])], ['published', [['published', '']]]);
  const bad2 = await withFactor();
  const off2 = { ...figures, open_build: figures.open_build.map((r) => (r[0] === 'S001' && r[1] === 'DOCUMENT' && r[2] === 'BHD' ? [r[0], r[1], r[2], r[3] + 2, r[4]] : r)) };
  const stopped = await run(bad2, await set(bad2, off2));
  assert.equal(stopped.measures[0].status, 'build-failed');
  assert.match(stopped.measures[0].problem, /F07 source row count does not match canonical input/);
});

test('People is checked against every order header the source holds, not only orders with an eligible line', async () => {
  const { withFactor, figures } = await purchasingSetup();
  // One more order, with no line at all: PO counts has no header for it, People does.
  const source = async () => {
    const db = await withFactor();
    await db.run("INSERT INTO SRC_EKKO (MANDT, EBELN, BUKRS, BSTYP, WAERS, BEDAT) VALUES ('300','4500000099','S001','F','BHD','20260301')");
    return db;
  };
  // The control as CTL_PEOPLE_ORDERS reads it: the source's headers by company, month and currency, with the value of
  // their lines not marked for deletion.
  const probe = await source();
  const headers = (await probe.run("SELECT k.BUKRS AS B, SUBSTR(k.BEDAT,1,6) AS P, k.WAERS AS C, COUNT(DISTINCT k.EBELN) AS H, COALESCE(SUM(CASE WHEN TRIM(COALESCE(p.LOEKZ,''))='' THEN p.NETWR ELSE 0 END),0) AS A FROM SRC_EKKO k LEFT JOIN SRC_EKPO p ON p.MANDT=k.MANDT AND p.EBELN=k.EBELN WHERE k.MANDT='300' AND k.BSTYP='F' GROUP BY k.BUKRS, SUBSTR(k.BEDAT,1,6), k.WAERS"))
    .map((r) => [r.B ?? r.b, r.P ?? r.p, r.C ?? r.c, Number(r.H ?? r.h), Number(r.A ?? r.a)]);
  const eligible = figures.po_counts.reduce((sum, r) => sum + r[1], 0);
  assert.ok(headers.filter((r) => r[1].startsWith('2026')).reduce((sum, r) => sum + r[3], 0) > eligible, 'the source has more orders than PO counts');
  const run = async (rows, shown = false) => {
    const db = await source();
    if (shown) {
      await setSetting(db, 'root', 'people.show_creator', 'true');
      await db.run("UPDATE SRC_EKKO SET ERNAM = 'USER_A'");
    }
    await addRelation(db, 'PEOPLE_H', ['BUKRS', 'PERIOD', 'CUR', 'H', 'AMOUNT'], rows);
    const controls = configuredControls({ people_orders: { relation: 'PEOPLE_H', columns: { company_code: 'BUKRS', period: 'PERIOD', currency: 'CUR', po_headers: 'H', total: 'AMOUNT' } } });
    const result = await runNow(db, 'admin1', { load: { year: '2026', source: 'qas-extract' }, measures: ['people'], controls });
    return [result.measures[0], await activeVersion(db, 'people')];
  };

  // Another year's orders are in the control's relation and are left out by its month.
  const [published, live] = await run([...headers, ['S001', '202512', 'BHD', 7, 70]]);
  assert.deepEqual([published.status, published.problem, live], ['published', '', 1]);

  // Exact: one order short in one company, or a whole company missing from the control, keeps the version off.
  const short = headers.map((r, i) => (i ? r : [r[0], r[1], r[2], r[3] - 1, r[4]]));
  for (const rows of [short, headers.filter((r) => r[0] !== 'S002')]) {
    const [refused, none] = await run(rows);
    assert.deepEqual([refused.status, none], ['not-published', null]);
    assert.match(refused.problem, /Control totals differ/);
  }

  // With creators listed the amounts are built too, and have to equal the source's in every company and currency.
  const [listed] = await run(headers, true);
  assert.deepEqual([listed.status, listed.problem], ['published', '']);
  const [other, none] = await run(headers.map((r, i) => (i ? r : [r[0], r[1], r[2], r[3], r[4] + 1])), true);
  assert.deepEqual([other.status, none], ['not-published', null]);
  assert.match(other.problem, /Control totals differ/);

  const [unbuilt] = await run([]);
  assert.equal(unbuilt.status, 'build-failed');
  assert.match(unbuilt.problem, /No order headers from the source for People/);
});

test('the run id reaches every ledger build, so each measure\'s exception rows are stored under the run', async () => {
  const { withFactor, figures, set } = await purchasingSetup();
  const db = await withFactor();
  const measures = ['po-counts', 'commitment-ageing', 'lifecycle', 'allocation'];
  const result = await runNow(db, 'admin1', { load: { year: '2026', source: 'qas-extract' }, measures, controls: await set(db, figures) });
  assert.deepEqual([result.status, result.measures.map((m) => [m.measure, m.status]).sort()], ['published', measures.map((m) => [m, 'published']).sort()]);
  // The listed EUR PO line is in every measure's ledger: each build must write its record-level rows under this run.
  const problems = await db.run(SELECT.from('jod.load.RunProblems').where({ run_id: result.run_id }));
  for (const measure of measures) assert.ok(problems.some((p) => p.measure === measure), `${measure} wrote its listed-line rows under the run id`);
});

// ---- A run that is cut off (the 15 Dec 2026 first run died with the app 5 minutes in and left the lock and half a load) ----

test('a finished load leaves one progress row per slice and one log row per table, and the run remembers its load', async () => {
  const db = await fresh();
  const result = await runNow(db, 'admin1', config());
  const progress = await db.run(SELECT.from('jod.load.LoadProgress').where({ load_id: result.load_id }).orderBy('seq'));
  assert.ok(progress.length >= 20, 'every table has at least one slice');
  assert.deepEqual(progress.map((p) => p.seq), progress.map((_, i) => i + 1));
  const log = await db.run(SELECT.from('jod.load.LoadLog').where({ load_id: result.load_id }));
  const logged = new Set(log.map((l) => l.table_name));
  assert.ok(progress.every((p) => logged.has(p.table_name)), 'every table with a slice row also has its table row (a table with nothing to load has only the table row)');
  const [run] = await db.run(SELECT.from('jod.load.Runs').where({ run_id: result.run_id }));
  assert.equal(run.loading_id, result.load_id);
});

test('a load that stops half way keeps the rows of the tables it finished in the log, and its RAW rows are removed', async () => {
  const db = await fresh();
  await db.run('DROP TABLE SRC_EKPO'); // a table in the middle of the plan vanishes
  const run_id = await startRun(db, 'admin1', '2026');
  const outcome = await executeRun(db, run_id, config());
  assert.equal(outcome.status, 'failed');
  const [run] = await db.run(SELECT.from('jod.load.Runs').where({ run_id }));
  const log = await db.run(SELECT.from('jod.load.LoadLog').where({ load_id: run.loading_id }));
  assert.ok(log.length >= 1, 'tables done before the stop are logged while the load goes, not only at its end');
  assert.equal((await db.run(SELECT.from('jod.raw.EKKO').where({ load_id: run.loading_id }))).length, 0);
});

test('on start-up a run still marked running is failed and the lock is freed, so a new run can start', async () => {
  const db = await fresh();
  const dead = await startRun(db, 'admin1', '2026');
  await assert.rejects(startRun(db, 'admin1', '2026'), (e) => e.code === 409 || /in progress/i.test(e.message));
  assert.deepEqual(await failInterruptedRuns(db), [dead]);
  const [run] = await db.run(SELECT.from('jod.load.Runs').where({ run_id: dead }));
  assert.equal(run.status, 'failed');
  assert.match(run.problem, /Interrupted/);
  assert.ok(run.finished_at);
  assert.deepEqual(await lock(db), []);
  assert.ok(await startRun(db, 'admin1', '2026'), 'a new run starts');
  assert.deepEqual(await failInterruptedRuns(db, 'x').then((ids) => ids.length), 1, 'idempotent: only the new running run is touched');
});

test('start-up recovery fails only runs whose heartbeat stopped; a crash fails only the runs of its own process', async () => {
  const db = await fresh();
  const live = await startRun(db, 'admin1', '2026');
  assert.deepEqual(await failInterruptedRuns(db, undefined, { staleOnly: true }), [], 'a beating run (maybe on another instance or in a worker) is left alone');
  assert.deepEqual(await failInterruptedRuns(db, 'x', { owner: 'some-other-process' }), [], 'a crash of another process does not touch this run');
  assert.equal((await lock(db)).length, 1);
  assert.deepEqual(await failInterruptedRuns(db, 'x', { owner: instanceId() }), [live]);
  const dead = await startRun(db, 'admin1', '2026');
  await db.run(cds.ql.UPDATE('jod.load.Runs').set({ heartbeat_at: new Date(Date.now() - 6 * 60_000).toISOString() }).where({ run_id: dead }));
  assert.deepEqual(await failInterruptedRuns(db, undefined, { staleOnly: true }), [dead]);
  assert.deepEqual(await lock(db), []);
  // A run marked running with no lock row at all holds nothing and is failed too.
  const orphan = await startRun(db, 'admin1', '2026');
  await db.run(cds.ql.DELETE.from('jod.load.RunLock'));
  assert.deepEqual(await failInterruptedRuns(db, undefined, { staleOnly: true }), [orphan]);
});

const rawCounts = async (db, load_id) => Object.fromEntries(await Promise.all(rawTables.map(async (t) => [t, (await db.run(SELECT.from(`jod.raw.${t}`).where({ load_id }))).length])));

test('a cut-off load is resumed per table under the same load id and ends up identical to an uninterrupted one', async () => {
  const clean = await fresh();
  const reference = await runNow(clean, 'admin1', config());
  const wanted = await rawCounts(clean, reference.load_id);

  const db = await fresh();
  // The load is displaced (its lock is taken) at its sixth slice: the tables before it are done, the one it was in has part of its rows.
  let slices = 0;
  const options = { year: '2026', source: 'qas-extract' };
  const cut = await loadFromSource(db, { ...options, fence: async () => { if ((slices += 1) === 6) throw new Fenced(); } });
  assert.equal(cut.status, 'failed');
  assert.match(cut.problem, /took over the run lock/);
  const [header] = await db.run(SELECT.from('jod.load.LoadHeader').where({ load_id: cut.load_id }));
  assert.equal(header.state, 'loading', 'a displaced load is left for the process that took over');
  const done = (await db.run(SELECT.from('jod.load.LoadLog').where({ load_id: cut.load_id }))).filter((r) => r.complete === true).map((r) => r.table_name);
  assert.ok(done.length >= 1 && done.length < rawTables.length, `some tables finished (${done.join(',')})`);
  const partial = await rawCounts(db, cut.load_id);
  assert.ok(Object.values(partial).some((n) => n > 0), 'rows were left');
  // A kill leaves no log row for the table it was in: remove the failed table's row as a real kill would.
  await db.run(cds.ql.DELETE.from('jod.load.LoadLog').where({ load_id: cut.load_id, complete: false }));
  await db.run(cds.ql.INSERT.into('jod.load.LoadProgress').entries({ load_id: cut.load_id, seq: 999, table_name: 'ZZ_PARTIAL', slice_label: 'x', loaded_rows: 5, seconds: 0, finished_at: new Date().toISOString() }));

  assert.equal(await findResumable(db, { year: '2026', client: '300', source: 'other-label' }), null, 'a different source is never resumed');
  assert.equal(await findResumable(db, { year: '2025', client: '300', source: 'qas-extract' }), null, 'nor a different year');
  assert.equal(await findResumable(db, { ...options, client: '300' }), cut.load_id);

  const result = await runNow(db, 'admin1', { ...config(), resume: true });
  assert.deepEqual([result.status, result.problem], ['published', '']);
  assert.equal(result.load_id, cut.load_id, 'same load id');
  assert.deepEqual(await rawCounts(db, result.load_id), wanted, 'row for row the same as an uninterrupted load: nothing doubled, nothing missing');
  const log = await db.run(SELECT.from('jod.load.LoadLog').where({ load_id: result.load_id }));
  assert.ok(log.every((r) => r.complete === true && r.status === 'ok'));
  assert.equal((await db.run(SELECT.from('jod.load.LoadProgress').where({ load_id: result.load_id, table_name: 'ZZ_PARTIAL' }))).length, 0, 'progress of the redone tables is cleared');
  const [run] = await db.run(SELECT.from('jod.load.Runs').where({ run_id: result.run_id }));
  assert.equal(run.resumed_from, cut.load_id);
  const [after] = await db.run(SELECT.from('jod.load.LoadHeader').where({ load_id: cut.load_id }));
  assert.equal(after.state, 'complete');
  assert.equal(await findResumable(db, { ...options, client: '300' }), null, 'a finished load is not resumable');
});

test('a load cut off by an older planner is never resumed, and start-up cleanup removes it', async () => {
  const db = await fresh();
  let slices = 0;
  const cut = await loadFromSource(db, { year: '2026', source: 'qas-extract', fence: async () => { if ((slices += 1) === 4) throw new Fenced(); } });
  const where = { year: '2026', client: '300', source: 'qas-extract' };
  assert.equal(await findResumable(db, where), cut.load_id, 'same planner: resumable');
  // Its header carries the signature of another planner version (or another table list), as the cut-off first HANA run's does.
  await db.run(cds.ql.UPDATE('jod.load.LoadHeader').set({ plan: 'planner-1-signature' }).where({ load_id: cut.load_id }));
  assert.equal(await findResumable(db, where), null, 'another planner version: not resumable');
  const result = await runNow(db, 'admin1', { ...config(), resume: true });
  assert.equal(result.status, 'published');
  assert.notEqual(result.load_id, cut.load_id, 'a new load, not the old one');
  assert.deepEqual(await discardOrphanLoads(db), [cut.load_id], 'and the old planner\'s rows are removed at start-up');
  assert.equal(Object.values(await rawCounts(db, cut.load_id)).reduce((a, b) => a + b, 0), 0);
});

test('a canary run loads one company, builds nothing, ends as canary and leaves no load for a build to use', async () => {
  const db = await fresh();
  const result = await runNow(db, 'admin1', config({ load: { year: '2026', source: 'qas-extract', plans: partialPlans, canaryCompany: 'S001' } }));
  assert.equal(result.status, 'canary');
  assert.deepEqual(result.measures, []);
  assert.match(result.problem, /^Canary S001 loaded: \d+ rows in \d+ tables, \d+ MB peak, empty: .*Nothing built or published; the load was discarded\.$/);
  const [run] = await db.run(SELECT.from('jod.load.Runs').where({ run_id: result.run_id }));
  assert.equal(run.status, 'canary');
  assert.equal(run.planned_measures, '', 'a canary builds nothing, so its recorded plan is empty');
  const recent = (await recentRuns(db)).find((r) => r.run_id === result.run_id);
  assert.deepEqual(recent.planned_measures, [], 'the run panel shows no planned measures for a canary');
  assert.deepEqual(recent.measures, []);
  assert.equal((await db.run(SELECT.from('jod.raw.Loads'))).length, 0);
  assert.equal((await db.run(SELECT.from('jod.load.RunLock'))).length, 0, 'the lock is freed');
  // A full run afterwards still works from scratch.
  assert.equal((await runNow(db, 'admin1', config())).status, 'published');
});

test('without resume a new load starts; a cut-off load older than 24 hours is not resumed and is cleaned up at start-up', async () => {
  const db = await fresh();
  let slices = 0;
  const cut = await loadFromSource(db, { year: '2026', source: 'qas-extract', fence: async () => { if ((slices += 1) === 4) throw new Fenced(); } });
  const plain = await runNow(db, 'admin1', config());
  assert.notEqual(plain.load_id, cut.load_id, 'resume is only on request');
  // Start-up cleanup keeps a resumable load (younger than 24 hours) and removes it once it is older.
  assert.deepEqual(await discardOrphanLoads(db), []);
  await db.run(cds.ql.UPDATE('jod.load.LoadHeader').set({ started_at: new Date(Date.now() - 25 * 3_600_000).toISOString() }).where({ load_id: cut.load_id }));
  assert.equal(await findResumable(db, { year: '2026', client: '300', source: 'qas-extract' }), null);
  assert.deepEqual(await discardOrphanLoads(db), [cut.load_id]);
  const [header] = await db.run(SELECT.from('jod.load.LoadHeader').where({ load_id: cut.load_id }));
  assert.equal(header.state, 'discarded');
  assert.equal(Object.values(await rawCounts(db, cut.load_id)).reduce((a, b) => a + b, 0), 0);
});

test('the beat never writes the lock row that every slice transaction holds, so a long slice cannot look dead', async () => {
  const db = await fresh();
  const run_id = await startRun(db, 'a', '2026');
  const seen = [];
  const dbRun = db.run.bind(db);
  db.run = (query, ...rest) => { seen.push(JSON.stringify(query)); return dbRun(query, ...rest); };
  const beat = startHeartbeat(db, run_id, undefined, 10);
  await sleep(100);
  beat.stop();
  db.run = dbRun;
  assert.ok(seen.some((q) => /"UPDATE"/.test(q) && /jod\.load\.Runs/.test(q)), 'the beat writes the run row');
  assert.ok(seen.every((q) => !(/"UPDATE"/.test(q) && /jod\.load\.RunLock/.test(q))), 'and never updates the lock row (the fence does, inside the slice)');
});

test('a resume with another plan, source or age is refused, and a slice of a displaced run cannot commit', async () => {
  const db = await fresh();
  let slices = 0;
  const cut = await loadFromSource(db, { year: '2026', source: 'qas-extract', fence: async () => { if ((slices += 1) === 3) throw new Fenced(); } });
  const shorter = [{ table: 'T001', slices: async () => [{ label: 'a', where: "MANDT = '300'" }] }];
  await assert.rejects(loadFromSource(db, { year: '2026', source: 'qas-extract', resume: cut.load_id, plans: shorter }), /load plan differs/);
  await assert.rejects(loadFromSource(db, { year: '2026', source: 'qas-other', resume: cut.load_id }), /differs/);
  await assert.rejects(loadFromSource(db, { year: '2026', source: 'qas-extract', resume: '11111111-1111-4111-8111-111111111111' }), /not an unfinished one/);
  // The fence is in the slice's own transaction: with the lock row somebody else's, nothing of the slice is left.
  const run_id = await startRun(db, 'a', '2026');
  await db.run(cds.ql.UPDATE('jod.load.RunLock').set({ run_id: 'someone-else' }));
  await assert.rejects(db.tx((tx) => fenceLock(tx, run_id)), (e) => e instanceof Fenced);
});

test('a queued request holds no lock; one task claims it once, and only while no live run holds the lock', async () => {
  const db = await fresh();
  const queued = await startRun(db, 'admin1', '2026', { queue: true, resume: true });
  const [row] = await db.run(SELECT.from('jod.load.Runs').where({ run_id: queued }));
  assert.deepEqual([row.status, row.resume, row.owner ?? null], ['queued', true, null]);
  assert.deepEqual(await lock(db), []);
  await assert.rejects(startRun(db, 'admin1', '2026', { queue: true }), (e) => e.status === 409, 'one request waits at a time');
  await claimRun(db, queued);
  const [claimed] = await db.run(SELECT.from('jod.load.Runs').where({ run_id: queued }));
  assert.deepEqual([claimed.status, claimed.owner], ['running', instanceId()]);
  assert.deepEqual((await lock(db)).map((l) => l.run_id), [queued]);
  await assert.rejects(claimRun(db, queued), (e) => e.code === 'NotQueued', 'claimed once');
  await assert.rejects(startRun(db, 'admin1', '2026', { queue: true }), (e) => e.status === 409, 'no request while a run is going');
  await db.run(cds.ql.DELETE.from('jod.load.RunLock'));
  await db.run(cds.ql.UPDATE('jod.load.Runs').set({ status: 'failed' }).where({ run_id: queued }));
  // A live run elsewhere keeps a later request from being claimed.
  const other = await startRun(db, 'admin1', '2026');
  await db.run(cds.ql.INSERT.into('jod.load.Runs').entries({ run_id: 'queued-later', started_at: new Date().toISOString(), requested_by: 'x', year: '2026', status: 'queued' }));
  await assert.rejects(claimRun(db, 'queued-later'), (e) => e.code === 'RunInProgress');
  assert.deepEqual((await lock(db)).map((l) => l.run_id), [other]);
});

test('a queued request nobody claims fails after 30 minutes with a reason, and then a new request is accepted', async () => {
  const db = await fresh();
  const queued = await startRun(db, 'admin1', '2026', { queue: true });
  assert.deepEqual(await expireUnclaimed(db), []);
  await db.run(cds.ql.UPDATE('jod.load.Runs').set({ started_at: new Date(Date.now() - 31 * 60_000).toISOString() }).where({ run_id: queued }));
  assert.deepEqual(await expireUnclaimed(db), [queued]);
  const [row] = await db.run(SELECT.from('jod.load.Runs').where({ run_id: queued }));
  assert.equal(row.status, 'failed');
  assert.match(row.problem, /^Not started: no task claimed this run within 30 minutes/);
  assert.ok(await startRun(db, 'admin1', '2026', { queue: true }));
});

test('the task entry claims a queued request and runs it; exit codes tell published, failed, partial and refused apart', async () => {
  const db = await fresh();
  assert.deepEqual(await runTask(db, ['--next'], config()), { code: 0, message: 'Nothing queued' });
  const queued = await startRun(db, 'admin1', '2026', { queue: true });
  const done = await runTask(db, ['--next'], config());
  assert.deepEqual([done.code, done.message.startsWith(`run ${queued} published`)], [0, true]);
  const [row] = await db.run(SELECT.from('jod.load.Runs').where({ run_id: queued }));
  assert.deepEqual([row.status, row.requested_by], ['published', 'admin1']);
  assert.deepEqual(await lock(db), [], 'the task releases the lock');

  // A run by id that is not queued, bad arguments, and a live run holding the lock are refusals (2), not crashes.
  assert.equal((await runTask(db, ['--run', queued], config())).code, 2);
  assert.equal((await runTask(db, ['--run', 'not-an-id'], config())).code, 2);
  const live = await startRun(db, 'admin1', '2026');
  assert.equal((await runTask(db, ['--scheduled'], config())).code, 2);
  await db.run(cds.ql.DELETE.from('jod.load.RunLock'));
  await db.run(cds.ql.UPDATE('jod.load.Runs').set({ status: 'failed' }).where({ run_id: live }));

  // Nothing published is a failure (1); some measures published and some not is partial (3).
  const noControls = await runTask(db, ['--scheduled'], { ...config(), controls: configuredControls(undefined) });
  assert.equal(noControls.code, 1);
  const partial = await runTask(db, ['--scheduled'], { ...config(), measures: ['invoiced', 'received'] });
  assert.equal(partial.code, 3);
});

test('a scheduled task resumes a cut-off load of the same year and source', async () => {
  const db = await fresh();
  let slices = 0;
  const cut = await loadFromSource(db, { year: '2026', source: 'qas-extract', fence: async () => { if ((slices += 1) === 5) throw new Fenced(); } });
  const result = await runTask(db, ['--scheduled'], config());
  assert.equal(result.code, 0);
  const [run] = await db.run(SELECT.from('jod.load.Runs').where({ requested_by: 'schedule' }));
  assert.equal(run.resumed_from, cut.load_id);
  assert.equal(run.load_id, cut.load_id);
});

test('the task entry starts on its own with the app\'s own settings and database', async () => {
  const { mkdtempSync, rmSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { spawnSync } = await import('node:child_process');
  const dir = mkdtempSync(join(tmpdir(), 'jod-task-'));
  const file = join(dir, 'task.db');
  try {
    const own = await cds.deploy(model).to({ kind: 'sqlite', credentials: { url: file } });
    await own.disconnect();
    const run = (...args) => spawnSync(process.execPath, ['load/task.ts', ...args], { env: { ...process.env, cds_requires_db_credentials_url: file }, encoding: 'utf8', timeout: 120000 }); // the entry loads the whole model; CI can exceed 60s
    const idle = run('--next');
    assert.deepEqual([idle.status, idle.stdout.trim().split('\n').pop()], [0, 'Nothing queued'], idle.stderr);
    assert.equal(run('--run', '11111111-1111-4111-8111-111111111111').status, 2);
    assert.equal(run('--bogus').status, 2);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('start-up cleanup removes the RAW rows of a cut-off load, keeps finished loads and a load a live run is writing', async () => {
  const db = await fresh();
  const finished = await runNow(db, 'admin1', config());
  const raw = { source: 'qas-extract', MANDT: '300', BUKRS: 'ZZ', WAERS: 'EUR' };
  const cutOff = '11111111-1111-4111-8111-111111111111';
  const live = '22222222-2222-4222-8222-222222222222';
  await db.run(cds.ql.INSERT.into('jod.raw.T001').entries([{ load_id: cutOff, ...raw }, { load_id: live, ...raw }]));
  const run_id = await startRun(db, 'admin1', '2026');
  await db.run(cds.ql.UPDATE('jod.load.Runs').set({ loading_id: live }).where({ run_id }));
  assert.deepEqual(await discardOrphanLoads(db), [cutOff]);
  const left = (await db.run(SELECT.from('jod.raw.T001'))).map((r) => r.load_id);
  assert.ok(left.includes(finished.load_id) && left.includes(live) && !left.includes(cutOff));
  assert.deepEqual(await discardOrphanLoads(db), [], 'idempotent');
});

test('a crash writes its reason into the running run, frees the lock and ends the process', async () => {
  const db = await fresh();
  const run_id = await startRun(db, 'admin1', '2026');
  const proc = new EventEmitter();
  const exits = [];
  proc.exit = (code) => exits.push(code);
  installCrashGuard(db, proc, 5000);
  installCrashGuard(db, proc, 5000); // twice: still one pair of handlers
  assert.equal(proc.listenerCount('uncaughtException'), 1);
  proc.emit('uncaughtException', new Error('connection to the remote source was lost'));
  proc.emit('unhandledRejection', new Error('second one is ignored'));
  for (let i = 0; i < 50 && !exits.length; i++) await sleep(20);
  assert.deepEqual(exits, [1]);
  const [run] = await db.run(SELECT.from('jod.load.Runs').where({ run_id }));
  assert.equal(run.status, 'failed');
  assert.match(run.problem, /^Crashed: connection to the remote source was lost$/);
  assert.ok(run.problem.length <= 200 && !run.problem.includes('\n') && !/ at /.test(run.problem), 'a short reason only, no stack');
  assert.deepEqual(await lock(db), []);
  await recordCrash({ run: () => { throw new Error('db gone'); } }, new Error('x')); // never throws
});

test('a crash ends the process even when the database cannot be reached', async () => {
  const proc = new EventEmitter();
  const exits = [];
  proc.exit = (code) => exits.push(code);
  installCrashGuard({ tx: () => new Promise(() => {}) }, proc, 50);
  proc.emit('uncaughtException', new Error('boom'));
  await sleep(150);
  assert.deepEqual(exits, [1]);
});

test('runs() progress: tables finished over tables planned at first, rows over the last load once there is one', async () => {
  const db = await fresh();
  const started = new Date(Date.now() - 600_000).toISOString();
  const loading_id = '33333333-3333-4333-8333-333333333333';
  const run = { run_id: 'r', status: 'running', started_at: started, loading_id, load_id: null };
  const slice = (seq, table, rows) => ({ load_id: loading_id, seq, table_name: table, slice_label: `s${seq}`, loaded_rows: rows, seconds: 1, finished_at: new Date().toISOString() });
  await db.run(cds.ql.INSERT.into('jod.load.LoadProgress').entries([slice(1, 'T001', 25), slice(2, 'EKKO', 100)]));
  await db.run(cds.ql.INSERT.into('jod.load.LoadLog').entries({ load_id: loading_id, table_name: 'T001', started_at: started, finished_at: started, seconds: 1, slices: 1, retries: 0, source_rows: 25, loaded_rows: 25, trimmed_rows: 0, status: 'ok', note: '' }));
  let p = await runProgress(db, run);
  assert.deepEqual([p.phase, p.basis, p.rows_loaded, p.tables_done, p.last_table, p.last_slice], ['loading', 'tables', 125, 1, 'EKKO', 's2']);
  assert.equal(p.eta_seconds, null, 'no time left until a few slices are done');
  await db.run(cds.ql.INSERT.into('jod.load.LoadProgress').entries([3, 4, 5].map((n) => slice(n, 'EKPO', 10))));
  p = await runProgress(db, run);
  assert.ok(p.percent > 0 && p.percent < 99 && p.eta_seconds > 0);
  // An earlier finished load of 500 rows: 155 / 500 = 31 percent after 600 s -> about 1335 s left.
  const before = '44444444-4444-4444-8444-444444444444';
  await db.run(cds.ql.INSERT.into('jod.raw.Loads').entries({ load_id: before, source: 'qas-extract', client: '300', loaded_at: new Date(Date.now() - 86_400_000).toISOString() }));
  await db.run(cds.ql.INSERT.into('jod.load.LoadLog').entries({ load_id: before, table_name: 'EKKO', started_at: started, finished_at: started, seconds: 1, slices: 1, retries: 0, source_rows: 500, loaded_rows: 500, trimmed_rows: 0, status: 'ok', note: '' }));
  p = await runProgress(db, run);
  assert.deepEqual([p.basis, p.percent], ['previous-load', 31]); // 155 of 500 rows
  assert.ok(Math.abs(p.eta_seconds - 1335) < 30);
  assert.equal((await runProgress(db, { ...run, load_id: 'x' })).phase, 'building');
  assert.equal(await runProgress(db, { ...run, status: 'published' }), null);
});

// ---- Where a crash can land, and what each leaves behind (simulated: the leftover state is written as the dead process left it) ----

test('crash before the first slice: the run is failed, the lock is freed, a duplicate start is refused until then and allowed after', async () => {
  const db = await fresh();
  const dead = await startRun(db, 'admin1', '2026');
  const loading = '55555555-5555-4555-8555-555555555555';
  await db.run(cds.ql.UPDATE('jod.load.Runs').set({ loading_id: loading }).where({ run_id: dead })); // onStart had run, no slice yet
  await assert.rejects(startRun(db, 'admin1', '2026'), (e) => e.code === 409 || /in progress/i.test(e.message));
  assert.deepEqual(await failInterruptedRuns(db), [dead]);
  assert.deepEqual(await discardOrphanLoads(db), [], 'nothing was written, nothing to remove');
  const [run] = await db.run(SELECT.from('jod.load.Runs').where({ run_id: dead }));
  assert.deepEqual([run.status, run.load_id, run.loading_id], ['failed', null, loading]);
  assert.ok(await startRun(db, 'admin1', '2026'));
});

test('crash after a committed slice: its RAW rows go, its progress and log rows stay as evidence, and finished loads are untouched', async () => {
  const db = await fresh();
  const earlier = await runNow(db, 'admin1', config());
  const dead = await startRun(db, 'admin1', '2026');
  const loading = '66666666-6666-4666-8666-666666666666';
  await db.run(cds.ql.UPDATE('jod.load.Runs').set({ loading_id: loading }).where({ run_id: dead }));
  await db.run(cds.ql.INSERT.into('jod.raw.T001').entries({ load_id: loading, source: 'qas-extract', MANDT: '300', BUKRS: 'ZZ', WAERS: 'EUR' }));
  await db.run(cds.ql.INSERT.into('jod.load.LoadProgress').entries({ load_id: loading, seq: 1, table_name: 'T001', slice_label: 's1', loaded_rows: 1, seconds: 1, finished_at: new Date().toISOString() }));
  const rawBefore = (await db.run(SELECT.from('jod.raw.EKKO').where({ load_id: earlier.load_id }))).length;
  assert.deepEqual(await failInterruptedRuns(db), [dead]);
  assert.deepEqual(await discardOrphanLoads(db), [loading]);
  assert.equal((await db.run(SELECT.from('jod.raw.T001').where({ load_id: loading }))).length, 0);
  assert.equal((await db.run(SELECT.from('jod.load.LoadProgress').where({ load_id: loading }))).length, 1, 'the evidence stays');
  assert.equal((await db.run(SELECT.from('jod.raw.EKKO').where({ load_id: earlier.load_id }))).length, rawBefore, 'the earlier finished load is untouched');
  assert.equal(await activeVersion(db, 'invoiced'), 1, 'the published pointer is kept');
  assert.ok(await startRun(db, 'admin1', '2026'));
});

test('crash after a measure published: its result row and the published version stay; the run is failed, not published', async () => {
  const db = await fresh();
  const done = await runNow(db, 'admin1', config());
  // The process died after the measure was published and its row written, before the run's last update.
  await db.run(cds.ql.UPDATE('jod.load.Runs').set({ status: 'running', finished_at: null }).where({ run_id: done.run_id }));
  await db.run(cds.ql.INSERT.into('jod.load.RunLock').entries({ name: 'run', run_id: done.run_id, since: new Date().toISOString() }));
  assert.deepEqual(await failInterruptedRuns(db), [done.run_id]);
  assert.deepEqual(await discardOrphanLoads(db), [], 'the load has its Loads row: it is finished, not an orphan');
  const [run] = await db.run(SELECT.from('jod.load.Runs').where({ run_id: done.run_id }));
  assert.equal(run.status, 'failed');
  assert.deepEqual((await db.run(SELECT.from('jod.load.RunMeasures').where({ run_id: done.run_id }))).map((m) => [m.measure, m.status, m.version]), [['invoiced', 'published', 1]]);
  assert.equal(await activeVersion(db, 'invoiced'), 1);
  assert.ok((await db.run(SELECT.from('jod.raw.EKKO').where({ load_id: done.load_id }))).length > 0, 'the load stays');
  assert.ok(await startRun(db, 'admin1', '2026'));
});

test('each measure result is written the moment the measure ends, not only at the end of the run', async () => {
  const db = await fresh();
  const seen = [];
  const original = db.run.bind(db);
  db.run = async (...args) => {
    const q = args[0];
    if (q?.UPSERT?.into === 'jod.load.RunMeasures' || q?.UPSERT?.into?.ref?.[0] === 'jod.load.RunMeasures') {
      seen.push((await original(cds.ql.SELECT.from('jod.load.Runs').where({ status: 'running' }))).length); // is the run still running when its row is written?
    }
    return original(...args);
  };
  await runNow(db, 'admin1', config());
  assert.ok(seen.length >= 1 && seen[0] === 1, 'the first write happens while the run is still running');
});

test('a stale lock is taken over by run id: a lock re-taken meanwhile by another run is not deleted', async () => {
  const db = await fresh();
  const old = await startRun(db, 'admin1', '2026');
  await db.run(cds.ql.UPDATE('jod.load.Runs').set({ heartbeat_at: new Date(Date.now() - 13 * 60_000).toISOString() }).where({ run_id: old }));
  const fresh1 = await startRun(db, 'admin1', '2026');
  const [lockRow] = await lock(db);
  assert.equal(lockRow.run_id, fresh1);
  assert.equal((await db.run(SELECT.from('jod.load.Runs').where({ run_id: old })))[0].status, 'failed');
  // A finishing old run deletes the lock only if it is its own.
  await db.run(cds.ql.DELETE.from('jod.load.RunLock').where({ name: 'run', run_id: old }));
  assert.equal((await lock(db)).length, 1, 'the new run keeps its lock');
});

test('a run writes one JSON event per step with memory, and keeps the memory in the database', async () => {
  const db = await fresh();
  const lines = [];
  const was = sink.write;
  sink.write = (l) => lines.push(JSON.parse(l));
  let result;
  try { result = await runNow(db, 'admin1', config({ heartbeatMs: 20 })); } finally { sink.write = was; }
  assert.equal(result.status, 'published');
  const names = lines.map((l) => l.jod_event);
  assert.equal(names[0], 'run.start');
  assert.equal(names.at(-1), 'run.end');
  assert.ok(names.includes('run.slice') && names.includes('run.measure'));
  const slices = lines.filter((l) => l.jod_event === 'run.slice');
  const progress = await db.run(SELECT.from('jod.load.LoadProgress').where({ load_id: result.load_id }).orderBy('seq'));
  assert.equal(slices.length, progress.length, 'one event per slice row');
  for (const s of slices) assert.ok(Number.isInteger(s.rss_mb) && s.rss_mb > 0 && Number.isInteger(s.heap_mb) && s.table && s.run_id === result.run_id && s.load_id === result.load_id);
  assert.ok(progress.every((p) => p.rss_mb > 0), 'memory per slice is kept in LoadProgress');
  const measure = lines.find((l) => l.jod_event === 'run.measure');
  assert.deepEqual([measure.measure, measure.status], ['invoiced', 'published']);
  const [stored] = await db.run(SELECT.from('jod.load.RunMeasures').where({ run_id: result.run_id }));
  assert.ok(stored.rss_mb > 0 && stored.peak_rss_mb >= stored.rss_mb - 1 && Number(stored.seconds) >= 0, 'memory and time per measure are kept');
  const end = lines.at(-1);
  assert.deepEqual([end.status, end.level, end.published, end.measures], ['published', 'info', 1, 1]);
  // Only counts, names, ids and short reasons: no row from the source ever appears in an event.
  assert.doesNotMatch(JSON.stringify(lines), /BHD|EUR|1000\.00/);
  assert.deepEqual(runContext.get(), {}, 'the context is cleared when the run ends');
});

test('a failed run ends with an error event; a heartbeat event carries memory', async () => {
  const db = await fresh();
  const lines = [];
  const was = sink.write;
  sink.write = (l) => lines.push(JSON.parse(l));
  try {
    const run_id = await startRun(db, 'admin1', '2026');
    const beat = startHeartbeat(db, run_id, undefined, 10);
    await sleep(80);
    beat.stop();
    const result = await executeRun(db, run_id, config({ load: { year: '2026', source: 'qas-extract', schema: 'NO_SUCH_SCHEMA' } }));
    assert.equal(result.status, 'failed');
  } finally { sink.write = was; }
  const beatEvent = lines.find((l) => l.jod_event === 'run.heartbeat');
  assert.ok(beatEvent && beatEvent.rss_mb > 0 && beatEvent.run_id);
  const end = lines.findLast((l) => l.jod_event === 'run.end');
  assert.deepEqual([end.status, end.level], ['failed', 'error']);
  assert.ok(end.problem.length > 0 && end.problem.length <= 300);
});

test('the crash line is one JSON line with the run, phase, a one-line reason and memory, and no stack', () => {
  runContext.set({ run_id: 'r1', load_id: 'l1', phase: 'building', measure: 'paid' });
  try {
    const crash = JSON.parse(crashLine(new Error('first line\n    at secret (stack)'), 'uncaughtException'));
    assert.deepEqual([crash.jod_event, crash.level, crash.run_id, crash.load_id, crash.phase, crash.measure, crash.origin, crash.reason], ['run.crash', 'error', 'r1', 'l1', 'building', 'paid', 'uncaughtException', 'first line']);
    assert.ok(crash.rss_mb > 0 && crash.heap_mb > 0 && crash.peak_rss_mb > 0);
    assert.doesNotMatch(JSON.stringify(crash), /secret/);
    assert.ok(memoryMb().rss_mb > 0);
  } finally { runContext.clear(); }
});

test('Received reads PO items and history in blocks and gives the same events whatever the block size; reads never name a whole table', async () => {
  const make = async () => {
    const d = await cds.deploy(model).to({ kind: 'sqlite', credentials: { url: ':memory:' } });
    d.model = cds.compile.for.nodejs(model);
    const load_id = await loadSynthetic(d, 'purchasing');
    await d.run(cds.ql.INSERT.into('jod.raw.TCURF').entries({ load_id, source: 'synthetic', MANDT: '300', KURST: 'M', FCURR: 'BHD', TCURR: 'JPY', GDATU: '79739898', FFACT: 1, TFACT: 1 }));
    return { d, load_id };
  };
  const key = (r) => [r.document_key, r.line_key, r.year_key, r.receipt_key, r.receipt_line, r.account_assignment, r.posting_date].join('|');
  const read = async ({ d, load_id }) => (await d.run(SELECT.from('jod.core.ReceivedEvents').where({ load_id }))).map((r) => ({ ...r, load_id: undefined })).sort((a, b) => key(a).localeCompare(key(b)));
  const whole = await make();
  await buildReceived(whole.d, whole.load_id);
  const wanted = await read(whole);
  assert.ok(wanted.length > 3);

  const split = await make();
  const seen = [];
  split.d.before('READ', (req) => { seen.push(JSON.stringify(req.query)); });
  await buildReceived(split.d, split.load_id, ['F'], { block: 1 });
  assert.deepEqual(await read(split), wanted);
  const big = seen.filter((q) => /jod\.raw\.(EKPO|EKBE)/.test(q) && !/DISTINCT|distinct/.test(q));
  assert.ok(big.length > 2 && big.every((q) => /"in"/.test(q)), 'EKPO and EKBE are read by PO list');
});

test('start-up cleanup works when the database answers plain SQL with upper-case column names (HANA), and leaves a load id it did not make alone', async () => {
  const db = await fresh();
  const finished = await runNow(db, 'admin1', config());
  const raw = { source: 'qas-extract', MANDT: '300', BUKRS: 'ZZ', WAERS: 'EUR' };
  const cutOff = '88888888-8888-4888-8888-888888888888';
  await db.run(cds.ql.INSERT.into('jod.raw.T001').entries([{ load_id: cutOff, ...raw }, { load_id: 'pilot-copy-by-hand', ...raw }]));
  // HANA returns LOAD_ID and N for `SELECT load_id, COUNT(*) AS n ...`; SQLite returns them as written.
  if (!hanaCaseOn) hanaCase(db);
  assert.deepEqual(await discardOrphanLoads(db), [cutOff]);
  const left = (await db.run(SELECT.from('jod.raw.T001'))).map((r) => r.load_id);
  assert.ok(left.includes(finished.load_id) && left.includes('pilot-copy-by-hand') && !left.includes(cutOff));
});

// ---- Release gate B1: a load that is finishing must never lose its RAW rows to the cleanup ----

const oneTable = [{ table: 'T001', slices: async () => [{ label: 'all', where: "MANDT = '300'" }] }];
const header = async (db, load_id) => (await db.run(SELECT.from('jod.load.LoadHeader').where({ load_id })))[0];
const finishedRows = async (db, load_id) => (await db.run(SELECT.from('jod.raw.Loads').where({ load_id }))).length;
const t001Rows = async (db, load_id) => (await db.run(SELECT.from('jod.raw.T001').where({ load_id }))).length;

test('start-up cleanup leaves a load alone whose header says complete although its Loads row is not there yet', async () => {
  const db = await fresh();
  const done = await loadFromSource(db, { year: '2026', source: 'qas-extract', plans: oneTable });
  assert.equal(done.status, 'complete');
  const rows = await t001Rows(db, done.load_id);
  assert.ok(rows > 0);
  // The window between "header complete" and "Loads row written", as an interrupted finish (or an older build) leaves it.
  await db.run(`DELETE FROM jod_raw_Loads WHERE load_id = '${done.load_id}'`);
  assert.deepEqual(await discardOrphanLoads(db), [], 'a complete header is a finishing load, not an orphan');
  assert.equal(await t001Rows(db, done.load_id), rows, 'its RAW rows are still there');
  assert.equal((await header(db, done.load_id)).state, 'complete');
});

test('a cleanup that runs in the middle of the finish cannot delete the RAW rows or leave a Loads row over nothing', async () => {
  const db = await fresh();
  // A last good load that is already published: the cleanup must never touch it.
  const good = await runNow(db, 'admin1', config());
  assert.equal(good.status, 'published');
  const goodCounts = await rawCounts(db, good.load_id);
  const publishedBefore = await activeVersion(db, 'invoiced');
  // The sweeper declared this run dead (its run is not 'running') although its process is still finishing the load.
  const run_id = await startRun(db, 'admin1', '2026');
  const original = db.run.bind(db);
  let swept = null;
  db.run = async (query, ...rest) => {
    const result = await original(query, ...rest);
    // Right after the finish statement that sets the header to complete, the cleanup runs.
    if (swept === null && /LoadHeader/.test(JSON.stringify(query)) && /"complete"/.test(JSON.stringify(query))) {
      swept = 'running';
      await original(cds.ql.UPDATE('jod.load.Runs').set({ status: 'failed' }).where({ run_id }));
      swept = await discardOrphanLoads(db);
    }
    return result;
  };
  let loaded;
  try {
    loaded = await loadFromSource(db, { year: '2026', source: 'qas-extract', plans: oneTable,
      onStart: async (loading_id) => { await original(cds.ql.UPDATE('jod.load.Runs').set({ loading_id }).where({ run_id })); } });
  } finally {
    db.run = original;
  }
  assert.equal(loaded.status, 'complete');
  assert.deepEqual(swept, [], 'the cleanup found nothing to remove');
  assert.equal(await finishedRows(db, loaded.load_id), 1);
  assert.ok(await t001Rows(db, loaded.load_id) > 0, 'a finished load keeps its rows: no Loads row over nothing');
  assert.deepEqual(await rawCounts(db, good.load_id), goodCounts, 'the last good load is untouched');
  assert.equal((await activeVersion(db, 'invoiced')).version, publishedBefore.version, 'and so is what is published from it');
});

test('the finish is fenced: a run that lost its lock before the last step does not mark its load complete, and keeps its rows for the run that took over', async () => {
  const db = await fresh();
  let calls = 0;
  // One slice (call 1), then the finish (call 2): the lock is gone by then.
  const lost = await loadFromSource(db, { year: '2026', source: 'qas-extract', plans: oneTable, fence: async () => { if ((calls += 1) === 2) throw new Fenced(); } });
  assert.equal(lost.status, 'failed');
  assert.match(lost.problem, /took over/);
  assert.equal(await finishedRows(db, lost.load_id), 0, 'no Loads row');
  assert.equal((await header(db, lost.load_id)).state, 'loading', 'the header is not complete: the load stays resumable');
  assert.ok(await t001Rows(db, lost.load_id) > 0, 'its RAW rows stay: the process that took over may resume this load');
});

test('the cleanup and the finish exclude each other on the load header: a load the cleanup claimed is not completed afterwards', async () => {
  const db = await fresh();
  // The cleanup wins the race: while the load is still writing (before its finish) the cleanup commits its claim on the header.
  const claimedEarly = [{ table: 'T001', slices: async (ctx) => {
    await db.run(cds.ql.UPDATE('jod.load.LoadHeader').set({ state: 'discarded' }).where({ load_id: ctx.load_id }));
    return [{ label: 'all', where: "MANDT = '300'" }];
  } }];
  const claimed = await loadFromSource(db, { year: '2026', source: 'qas-extract', plans: claimedEarly });
  assert.equal(claimed.status, 'failed');
  assert.equal(await finishedRows(db, claimed.load_id), 0, 'no Loads row for a load the cleanup claimed');
  assert.equal((await header(db, claimed.load_id)).state, 'discarded', 'and it is not turned back into complete');
});

test('the cleanup reads the live runs before the finished loads, so a run that ends in between is seen as live or as finished', async () => {
  const db = await fresh();
  const raw = { source: 'qas-extract', MANDT: '300', BUKRS: 'ZZ', WAERS: 'EUR' };
  const ending = '33333333-3333-4333-8333-333333333333';
  await db.run(cds.ql.INSERT.into('jod.raw.T001').entries([{ load_id: ending, ...raw }]));
  await db.run(cds.ql.INSERT.into('jod.load.LoadHeader').entries({ load_id: ending, year: '2026', client: '300', source: 'qas-extract', plan: 'other', started_at: new Date().toISOString(), state: 'loading' }));
  const run_id = await startRun(db, 'admin1', '2026');
  await db.run(cds.ql.UPDATE('jod.load.Runs').set({ loading_id: ending }).where({ run_id }));
  const original = db.run.bind(db);
  let ended = false;
  db.run = async (query, ...rest) => {
    const result = await original(query, ...rest);
    const text = JSON.stringify(query);
    // The run finishes right after the first of the two reads: the load gets its Loads row and the run is no longer running.
    if (!ended && typeof query !== 'string' && (/jod\.load\.Runs/.test(text) || /jod\.raw\.Loads/.test(text)) && /"SELECT"/.test(text)) {
      ended = true;
      await original(cds.ql.INSERT.into('jod.raw.Loads').entries({ load_id: ending, source: 'qas-extract', client: '300', loaded_at: new Date().toISOString() }));
      await original(cds.ql.UPDATE('jod.load.LoadHeader').set({ state: 'complete' }).where({ load_id: ending }));
      await original(cds.ql.UPDATE('jod.load.Runs').set({ status: 'published' }).where({ run_id }));
    }
    return result;
  };
  let removed;
  try { removed = await discardOrphanLoads(db); } finally { db.run = original; }
  assert.deepEqual(removed, [], 'the load that just finished is not removed');
  assert.equal(await t001Rows(db, ending), 1);
});

test('a rebuild builds again a measure whose version failed, on the kept load and without reading the source', async () => {
  const wrong = TOTALS.map((r) => (r[0] === 'S002' && r[2] === 'DOCUMENT' ? [...r.slice(0, 5), 101] : r));
  const db = await fresh(wrong);
  const first = await runNow(db, 'admin1', config());
  assert.equal(first.measures[0].status, 'not-published');
  // The source can no longer be read: a rebuild that touched it would fail. The outside totals are now right (the code or the control was fixed).
  for (const table of rawTables) await db.run(`DROP TABLE SRC_${table}`);
  await db.run('DELETE FROM EXP_INV');
  for (const row of TOTALS) await db.run(`INSERT INTO EXP_INV VALUES (${row.map((v) => (typeof v === 'string' ? `'${v}'` : v)).join(', ')})`);
  const rawBefore = (await db.run(SELECT.from('jod.raw.EKBE'))).length;
  const second = await runNow(db, 'admin2', { ...config(), rebuild: true });
  assert.deepEqual([second.status, second.problem, second.load_id], ['published', '', first.load_id], 'same load, no new one');
  assert.deepEqual(second.measures.map((m) => [m.measure, m.status]), [['invoiced', 'published'], ['fiscal-periods', 'published'], ['incomplete-origin', 'published']], 'fiscal periods and incomplete origin are built from the invoice lines, so they are rebuilt with them');
  assert.equal(await activeVersion(db, 'invoiced'), 2, 'the failed version keeps its number: version 1 is still the failed attempt, the new build is version 2');
  const versions = await db.run(SELECT.from('jod.mart.Versions').where({ measure: 'invoiced' }).orderBy('version'));
  assert.deepEqual(versions.map((v) => [v.version, v.status]), [[1, 'failed'], [2, 'checked']]);
  assert.notEqual(versions[0].load_id, first.load_id, 'the failed one is retired from the load');
  assert.equal(versions[1].load_id, first.load_id);
  assert.ok((await db.run(SELECT.from('jod.mart.ControlTotals').where({ measure: 'invoiced', version: 1 }))).length > 0, 'its totals stay for the history');
  const [oldRun] = await db.run(SELECT.from('jod.load.RunMeasures').where({ run_id: first.run_id, measure: 'invoiced' }));
  assert.equal(oldRun.version, 1, 'the old run still points at the failed attempt');
  assert.equal((await db.run(SELECT.from('jod.core.InvoiceLines').where({ load_id: first.load_id }))).length, 5, 'built once, not twice');
  assert.equal((await db.run(SELECT.from('jod.raw.EKBE'))).length, rawBefore, 'RAW unchanged');
  assert.equal((await db.run(SELECT.from('jod.raw.Loads'))).length, 1, 'no second load');
  assert.deepEqual(await lock(db), []);
});

test('a rebuild records its actual plan, including dependents, and an empty plan when everything asked for is live', async () => {
  const wrong = TOTALS.map((r) => (r[0] === 'S002' && r[2] === 'DOCUMENT' ? [...r.slice(0, 5), 101] : r));
  const db = await fresh(wrong);
  const first = await runNow(db, 'admin1', config());
  assert.equal(first.measures[0].status, 'not-published');
  await db.run('DELETE FROM EXP_INV');
  for (const row of TOTALS) await db.run(`INSERT INTO EXP_INV VALUES (${row.map((v) => (typeof v === 'string' ? `'${v}'` : v)).join(', ')})`);
  const second = await runNow(db, 'admin2', { ...config(), rebuild: true });
  assert.deepEqual(second.measures.map((m) => m.measure), ['invoiced', 'fiscal-periods', 'incomplete-origin']);
  let row = (await recentRuns(db)).find((r) => r.run_id === second.run_id);
  assert.deepEqual(row.planned_measures, ['invoiced', 'fiscal-periods', 'incomplete-origin'], 'the recorded plan is planRebuild.run, dependents included');
  const [stored] = await db.run(SELECT.from('jod.load.Runs').where({ run_id: second.run_id }));
  assert.equal(stored.planned_measures, 'invoiced,fiscal-periods,incomplete-origin');

  // All of these measures are now live on the load: a rebuild asked for invoiced builds nothing.
  const third = await runNow(db, 'admin3', { ...config(), rebuild: true });
  assert.deepEqual(third.measures, []);
  row = (await recentRuns(db)).find((r) => r.run_id === third.run_id);
  assert.deepEqual(row.planned_measures, [], 'a rebuild with nothing to build records an empty plan, so it cannot show 0% or wait forever');
  const [storedThird] = await db.run(SELECT.from('jod.load.Runs').where({ run_id: third.run_id }));
  assert.equal(storedThird.planned_measures, '');
});

test('a rebuild through the run clears a measure\'s report and writes each listed row once', async () => {
  const db = await fresh(TOTALS.map((r) => (r[0] === 'S002' && r[2] === 'DOCUMENT' ? [...r.slice(0, 5), 101] : r)));
  // One blank local currency: the build lists it, so the failed attempt writes DataNotes.
  await db.run("UPDATE SRC_EKBE SET HSWAE = '' WHERE BELNR = '5100000002' AND BUZEI = '000001'");
  const first = await runNow(db, 'admin1', config());
  assert.equal(first.measures[0].status, 'not-published');
  const notes = () => db.run(SELECT.from('jod.core.DataNotes').where({ load_id: first.load_id, measure: 'invoiced' }).orderBy('reason'));
  const before = await notes();
  assert.equal(before.length > 0, true);
  // The outside totals are now right; the source is no longer read, so only a rebuild can build it again.
  await db.run('DELETE FROM EXP_INV');
  for (const row of TOTALS) await db.run(`INSERT INTO EXP_INV VALUES (${row.map((v) => (typeof v === 'string' ? `'${v}'` : v)).join(', ')})`);
  const second = await runNow(db, 'admin2', { ...config(), rebuild: true });
  const outcome = (measure) => second.measures.find((m) => m.measure === measure);
  assert.deepEqual([outcome('invoiced').status, second.load_id], ['published', first.load_id], 'the same kept load, no new one');
  assert.equal(await activeVersion(db, 'invoiced'), 2);
  assert.deepEqual(await notes(), before, 'the report is cleared and written once, never doubled');
  // Invoiced is a dependent's input, so the rebuild plans fiscal periods too. The listed row is left out of the
  // invoice lines, and only Invoiced's own check counts the listed rows in (the adjusted control); fiscal periods
  // are checked against the source's unadjusted totals, so they differ and it is honestly not published. The run
  // is partial: that is the expected outcome of this synthetic setup, not a silent success.
  assert.deepEqual(second.measures.map((m) => m.measure), ['invoiced', 'fiscal-periods', 'incomplete-origin'], 'the dependents are planned with it');
  assert.equal(outcome('fiscal-periods').status, 'not-published');
  assert.match(outcome('fiscal-periods').problem, /^Control totals differ: S001 2026-01 DOCUMENT BHD; S001 2026-01 LOCAL JPY/);
  assert.equal(second.status, 'partial');
});

test('a rebuild leaves a measure that is live on the load alone, and says so', async () => {
  const db = await fresh();
  const first = await runNow(db, 'admin1', config());
  assert.equal(first.status, 'published');
  const second = await runNow(db, 'admin2', { ...config(), rebuild: true });
  assert.deepEqual([second.status, second.measures.length, second.problem], ['published', 0, 'Not built again (live on this load): invoiced']);
  assert.equal(await activeVersion(db, 'invoiced'), 1);
  assert.equal((await db.run(SELECT.from('jod.mart.Versions').where({ measure: 'invoiced' }))).length, 1);
  assert.equal((await db.run(SELECT.from('jod.core.InvoiceLines').where({ load_id: first.load_id }))).length, 5, 'its rows stay');
});

test('fiscal periods follow the invoice lines: rebuilt together, or the invoice lines stay when fiscal periods are live', async () => {
  const { planRebuild } = await import('../load/rebuild.ts');
  const order = JOBS.map((j) => j.measure);
  // Both built and live on the load: nothing is rebuilt, whichever is asked for.
  const db = await fresh();
  const first = await runNow(db, 'admin1', config({ measures: ['invoiced', 'fiscal-periods'] }));
  assert.deepEqual(first.measures.map((m) => m.status), ['published', 'published']);
  for (const asked of [['invoiced'], ['fiscal-periods'], ['invoiced', 'fiscal-periods']]) {
    assert.deepEqual((await planRebuild(db, first.load_id, order, asked)).run, [], `asked ${JSON.stringify(asked)}`);
  }
  assert.ok(!(await planRebuild(db, first.load_id, order, [])).run.some((m) => ['invoiced', 'fiscal-periods'].includes(m)), 'all measures: the two live ones are left out');
  // Invoiced failed, fiscal periods never built: asking for invoiced brings fiscal periods in.
  const db2 = await fresh(TOTALS.map((r) => (r[0] === 'S002' && r[2] === 'DOCUMENT' ? [...r.slice(0, 5), 101] : r)));
  const load2 = (await runNow(db2, 'admin1', config())).load_id;
  assert.deepEqual((await planRebuild(db2, load2, order, ['invoiced'])).run, ['invoiced', 'fiscal-periods', 'incomplete-origin']);
  // Fiscal periods asked alone, invoiced not live: fiscal periods alone (they read whatever invoice lines are there; asking for them says so).
  assert.deepEqual((await planRebuild(db2, load2, order, ['fiscal-periods'])).run, ['fiscal-periods']);
  // Invoiced would be rebuilt but fiscal periods are live from its lines: neither is touched, with a reason.
  await db2.run(cds.ql.INSERT.into('jod.mart.Versions').entries({ measure: 'fiscal-periods', version: 1, load_id: load2, status: 'checked', problem: '', staged_at: new Date().toISOString() }));
  await db2.run(cds.ql.INSERT.into('jod.mart.Active').entries({ measure: 'fiscal-periods', version: 1, previous: null, changed_at: new Date().toISOString() }));
  const held = await planRebuild(db2, load2, order, ['invoiced']);
  assert.deepEqual(held.run, []);
  assert.deepEqual(held.skipped.map((s) => s.measure), ['invoiced'], 'fiscal periods were not asked for and are live: left as they are');
  assert.match(held.skipped[0].reason, /fiscal-periods is live on this load/);
});

test('a measure that was live once, then rolled back, is not rebuilt either', async () => {
  const { clearUnpublished } = await import('../load/rebuild.ts');
  const db = await fresh();
  const first = await runNow(db, 'admin1', config());
  await db.run(cds.ql.DELETE.from('jod.mart.Active').where({ measure: 'invoiced' })); // pointer gone, history stays
  assert.equal((await clearUnpublished(db, first.load_id, 'invoiced')).cleared, false);
  assert.equal((await db.run(SELECT.from('jod.core.InvoiceLines').where({ load_id: first.load_id }))).length, 5);
});

test('every CORE table belongs to the clean-up of one measure, so a rebuild cannot leave rows behind', async () => {
  const { CORE_TABLES, SHARED_CORE_TABLES } = await import('../load/rebuild.ts');
  const defined = Object.entries(model.definitions).filter(([n, d]) => n.startsWith('jod.core.') && d.kind === 'entity').map(([n]) => n.slice(9)).sort();
  const listed = [...Object.values(CORE_TABLES).flat(), ...SHARED_CORE_TABLES].sort();
  assert.deepEqual(listed, defined);
  assert.equal(new Set(listed).size, listed.length, 'no table is listed twice');
  assert.ok(JOBS.every((j) => CORE_TABLES[j.measure]), 'every wired measure has a clean-up list');
});

test('a rebuild with no complete load of that year stops with a clear problem and builds nothing', async () => {
  const db = await fresh();
  const result = await runNow(db, 'admin1', { ...config(), rebuild: true });
  assert.deepEqual([result.status, result.measures.length], ['failed', 0]);
  assert.match(result.problem, /^No complete load of this year, client and source to build on/);
  // A load from another year is not used either.
  await runNow(db, 'admin1', config());
  const other = await runNow(db, 'admin1', { ...config({ load: { year: '2025', source: 'qas-extract', plans: partialPlans } }), rebuild: true });
  assert.match(other.problem, /^No complete load/);
});

test('a rebuild never uses a cut-off load or one made by another planner version', async () => {
  const db = await fresh();
  const first = await runNow(db, 'admin1', config());
  await db.run(cds.ql.UPDATE('jod.load.LoadHeader').set({ plan: 'older-planner' }).where({ load_id: first.load_id }));
  assert.match((await runNow(db, 'admin1', { ...config(), rebuild: true })).problem, /^No complete load/);
  await db.run(cds.ql.UPDATE('jod.load.LoadHeader').set({ plan: (await import('../load/loader.ts')).planSignature(partialPlans), state: 'loading' }).where({ load_id: first.load_id }));
  assert.match((await runNow(db, 'admin1', { ...config(), rebuild: true })).problem, /^No complete load/);
});

test('a queued request keeps rebuild and the measure list until a task claims it', async () => {
  const db = await fresh(TOTALS.map((r) => (r[0] === 'S002' && r[2] === 'DOCUMENT' ? [...r.slice(0, 5), 101] : r)));
  const first = await runNow(db, 'admin1', config());
  assert.equal(first.measures[0].status, 'not-published');
  await db.run('DELETE FROM EXP_INV');
  for (const row of TOTALS) await db.run(`INSERT INTO EXP_INV VALUES (${row.map((v) => (typeof v === 'string' ? `'${v}'` : v)).join(', ')})`);
  const run_id = await startRun(db, 'admin1', '2026', { queue: true, rebuild: true, measures: ['invoiced'] });
  const [row] = await db.run(SELECT.from('jod.load.Runs').where({ run_id }));
  assert.deepEqual([row.status, row.rebuild, row.measures], ['queued', true, 'invoiced']);
  const result = await runTask(db, ['--run', run_id], config({ measures: undefined }));
  assert.equal(result.code, 0, result.message);
  const [done] = await db.run(SELECT.from('jod.load.Runs').where({ run_id }));
  assert.deepEqual([done.status, done.load_id], ['published', first.load_id]);
  assert.deepEqual((await db.run(SELECT.from('jod.load.RunMeasures').where({ run_id }))).map((m) => m.measure).sort(), ['fiscal-periods', 'incomplete-origin', 'invoiced'], 'the asked measure and its dependents were built');
});
