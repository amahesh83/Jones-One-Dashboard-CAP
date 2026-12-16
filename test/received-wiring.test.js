// F3 wiring (docs/blank-source-values.md §11.1 #2, §11.2 F3, §12 D3): stageReceived records the receipt
// key-diff between the built ReceivedEvents rows and the expected set derived from RAW as control_mismatch
// RunProblems (LIST) for the threading run, in its own transaction after staging. Diagnosis only: staged
// status, problem text and publishing are unchanged, and any recording failure is swallowed. Synthetic
// data only, UUID load/run ids, the in-memory server pattern of test/received-service.test.js.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import cds from '@sap/cds';
import { buildReceived } from '../srv/core-received.ts';
import { publishMeasure } from '../srv/publish.ts';
import { recordReceivedDiagnosis, stageReceived } from '../srv/received-publish.ts';
import { startServer } from './server.js';

const CONTROLS = [
  { company_code: 'S001', period: '2026-01', basis: 'DOCUMENT', currency: 'BHD', lines: 2, total: '3.000' },
  { company_code: 'S001', period: '2026-01', basis: 'LOCAL', currency: 'JPY', lines: 2, total: '6' },
];
// The valued receipts' own totals (post-exclusion): this test pins the key-diff diagnosis, not the
// pre-exclusion reconciliation (test/received-service.test.js and received-blank.test.js cover that).

async function seed(db, { mismatch = false } = {}) {
  const load_id = randomUUID();
  const insert = (table, entries) => db.run(cds.ql.INSERT.into(table).entries(entries));
  await insert('jod.raw.Loads', [{
    load_id, source: 'synthetic', client: '300', loaded_at: new Date().toISOString(),
  }]);
  await insert('jod.raw.T001', [{ load_id, source: 'synthetic', MANDT: '300', BUKRS: 'S001', WAERS: 'JPY', BUTXT: 'Synthetic' }]);
  await insert('jod.raw.TCURX', [
    { load_id, source: 'synthetic', CURRKEY: 'JPY', CURRDEC: 0 },
    { load_id, source: 'synthetic', CURRKEY: 'BHD', CURRDEC: 3 },
  ]);
  await insert('jod.raw.EKKO', [
    { load_id, source: 'synthetic', MANDT: '300', EBELN: '4500000001', BUKRS: 'S001', BSTYP: 'F', WAERS: 'BHD', BEDAT: '20260110', WKURS: '2.00000' },
  ]);
  await insert('jod.raw.EKPO', [
    { load_id, source: 'synthetic', MANDT: '300', EBELN: '4500000001', EBELP: '00010', NETWR: '100.00', NETPR: '10.00', PEINH: 1 },
  ]);
  const event = (BELNR, BUZEI, BUDAT, BPMNG, HSWAE = 'JPY') => ({
    load_id, source: 'synthetic', MANDT: '300', EBELN: '4500000001', EBELP: '00010', ZEKKN: '00', VGABE: '1',
    GJAHR: '2026', BELNR, BUZEI, BUDAT, SHKZG: 'S', WAERS: 'BHD', WRBTR: '0.00', DMBTR: '0.00', HSWAE,
    BPMNG, MENGE: BPMNG,
  });
  const events = [
    event('5000000001', '0001', '20260120', '2.000'),
    event('5000000002', '0001', '20260125', '1.000'),
  ];
  // A fully keyed receipt whose HSWAE is not the company currency: since F4 buildReceived LISTS it
  // (history_currency_mismatch, srv/core-received.ts) instead of skipping it -- the planted gap between
  // the valued receipts and the expected set that the diagnosis must surface.
  if (mismatch) events.push(event('5000000099', '0009', '20260127', '9.000', 'EUR'));
  await insert('jod.raw.EKBE', events);
  await insert('jod.raw.TCURF', [
    { load_id, source: 'synthetic', MANDT: '300', KURST: 'M', FCURR: 'BHD', TCURR: 'JPY', GDATU: '79739898', FFACT: 1, TFACT: 1 },
  ]);
  return load_id;
}

const problemsFor = (db, run_id) => db.run(cds.ql.SELECT.from('jod.load.RunProblems').where({ run_id }).orderBy('seq'));

test('a receipt buildReceived lists on HSWAE mismatch is recorded once per basis as only_in_control for the threading run', async (t) => {
  const app = await startServer({ viewer: { roles: ['DASH_Viewer'] } });
  t.after(app.stop);
  const load_id = await seed(app.db, { mismatch: true });
  await buildReceived(app.db, load_id);
  const built = await app.db.run(cds.ql.SELECT.from('jod.core.ReceivedEvents').where({ load_id }));
  assert.equal(built.length, 2);
  assert.ok(!built.some((row) => row.receipt_key === '5000000099'), 'the listed receipt is not valued');

  const run_id = randomUUID();
  const staged = await stageReceived(app.db, load_id, CONTROLS, { run_id });
  assert.deepEqual([staged.status, staged.problem], ['checked', ''], 'diagnosis changes no stage outcome');
  await publishMeasure(app.db, 'received', staged.version);

  const problems = await problemsFor(app.db, run_id);
  // The engine groups every receipt by DOCUMENT and by LOCAL, so the one listed key is recorded exactly
  // once per basis -- never twice for the same group, and never as only_in_app.
  assert.equal(problems.length, 2);
  assert.deepEqual(problems.map((r) => r.value.split('|').slice(1, 5)), [
    ['only_in_control', '2026-01', 'DOCUMENT', 'BHD'],
    ['only_in_control', '2026-01', 'LOCAL', 'JPY'],
  ]);
  for (const problem of problems) {
    assert.deepEqual(
      [problem.run_id, problem.measure, problem.step, problem.code, problem.outcome,
        problem.company_code, problem.table_name, problem.field_name, problem.document, problem.item, problem.count],
      [run_id, 'received', 'stage', 'control_mismatch', 'LIST', 'S001', 'EKBE', 'BELNR', '4500000001', '00010', 1]);
    assert.ok(problem.value.startsWith('v1|only_in_control|'), problem.value);
    assert.ok(problem.value.includes('|5000000099|0009|'), problem.value);
  }
});

test('a no-diff load records nothing', async (t) => {
  const app = await startServer({ viewer: { roles: ['DASH_Viewer'] } });
  t.after(app.stop);
  const load_id = await seed(app.db);
  await buildReceived(app.db, load_id);
  const run_id = randomUUID();
  const staged = await stageReceived(app.db, load_id, CONTROLS, { run_id });
  assert.deepEqual([staged.status, staged.problem], ['checked', '']);
  assert.deepEqual(await problemsFor(app.db, run_id), []);
  assert.deepEqual(await app.db.run(cds.ql.SELECT.from('jod.load.RunProblems')), []);
});

test('a duplicate-only control diff records the excess', async (t) => {
  const app = await startServer({ viewer: { roles: ['DASH_Viewer'] } });
  t.after(app.stop);
  // Identical duplicate receipt rows cannot be seeded through EKBE or ReceivedEvents (their primary keys
  // refuse them), so this case reaches the recording seam as a control-side list, as the engine allows.
  const receipt = {
    company_code: 'S001', document_key: '4500000001', line_key: '00010', year_key: '2026',
    receipt_key: '5000000001', receipt_line: '0001', account_assignment: '00',
    posting_date: '2026-01-20', currency_document: 'BHD', currency_local: 'JPY',
  };
  const run_id = randomUUID();
  assert.equal(await recordReceivedDiagnosis(app.db, run_id, [receipt], [receipt, receipt]), 2);
  const problems = await problemsFor(app.db, run_id);
  assert.equal(problems.length, 2); // DOCUMENT and LOCAL groups, key sets equal
  for (const problem of problems) {
    assert.deepEqual([problem.code, problem.outcome, problem.count],
      ['control_mismatch', 'LIST', 1]);
    assert.match(problem.value, /^v1\|duplicate_in_control\|2026-01\|/);
    assert.match(problem.value, /app_lines=1\|control_lines=2\|app_keys=1\|control_keys=1\|duplicate_app=0\|duplicate_control=1$/);
  }
  assert.ok(!problems.some((r) => r.value.includes('only_in_')), 'no key-only records');
});

test('a recording failure never changes the stage outcome', async (t) => {
  const app = await startServer({ viewer: { roles: ['DASH_Viewer'] } });
  t.after(app.stop);
  const load_id = await seed(app.db, { mismatch: true });
  await buildReceived(app.db, load_id);
  const run_id = randomUUID();
  let transactions = 0;
  const failingDb = {
    run: (...args) => app.db.run(...args),
    tx: (fn) => {
      transactions += 1;
      // The first transaction is the stage itself; the diagnosis writer's own transaction fails.
      if (transactions > 1) throw new Error('synthetic diagnostics writer failure');
      return app.db.tx(fn);
    },
  };
  const staged = await stageReceived(failingDb, load_id, CONTROLS, { run_id });
  assert.deepEqual([staged.status, staged.problem], ['checked', '']);
  assert.ok(transactions > 1, 'the diagnosis write was attempted after staging');
  assert.deepEqual(await problemsFor(app.db, run_id), [], 'nothing recorded, stage untouched');
});

test('without a run_id nothing is recorded and the stage is unchanged', async (t) => {
  const app = await startServer({ viewer: { roles: ['DASH_Viewer'] } });
  t.after(app.stop);
  const load_id = await seed(app.db, { mismatch: true });
  await buildReceived(app.db, load_id);
  const staged = await stageReceived(app.db, load_id, CONTROLS);
  assert.deepEqual([staged.status, staged.problem], ['checked', '']);
  assert.deepEqual(await app.db.run(cds.ql.SELECT.from('jod.load.RunProblems')), []);
});
