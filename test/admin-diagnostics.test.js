// Record-level diagnostics (F8, docs/blank-source-values.md §10 items 3-5, §12 D5/D6): the D5 role
// setting gates every handler before any record is read, company scope is enforced on the server,
// measureProblems carries the catalogue sentence and the first 20 records, the exception report is
// complete and exactly-once across a rebuild (latest run per measure), both CSVs are audited before
// a byte leaves, and retention removes only aged, unreferenced diagnostics. Synthetic data only.
import assert from 'node:assert/strict';
import test, { after } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import cds from '@sap/cds';
import { resetSetting, setSetting } from '../srv/admin-settings.ts';
import { cleanupDiagnostics, startRetentionSweeper } from '../srv/diagnostics-retention.ts';
import { RunProblem, problemDef, persistRunProblems } from '../srv/run-problems.ts';
import { addUser, grant, publishSynthetic, startServer } from './server.js';

const claim = { roles: ['DASH_Viewer', 'DASH_Analyst', 'DASH_Technical', 'DASH_Admin'] }; // must count for nothing
(cds.env.jod ??= {}).super_admins = ['boss']; // preserved by startServer's spread of cds.env.jod
const { db, call, stop } = await startServer(
  { root: claim, tech: claim, analyst: claim, viewer: claim, boss: claim, nobody: claim }, { access: 'table' });
after(stop);
await publishSynthetic(db); // live S001 + S002 control totals, so a super admin holds both without a grant
for (const [user, role] of [['root', 'admin'], ['tech', 'technical'], ['analyst', 'analyst'], ['viewer', 'viewer'], ['boss', 'admin']]) {
  await addUser(db, user, role);
}
await grant(db, 'root', 'S001', 'S002');
await grant(db, 'tech', 'S001');
await grant(db, 'analyst', 'S001');
await grant(db, 'viewer', 'S001');
// boss: an enabled admin on the super-admin list, with no company grants of his own.

const { SELECT, INSERT } = cds.ql;
const LOAD = '10000000-0000-4000-8000-000000000001';
const RUN1 = '20000000-0000-4000-8000-000000000001';
const RUN2 = '20000000-0000-4000-8000-000000000002';

const insertRun = (run_id, load_id, started_at, finished_at) => db.run(INSERT.into('jod.load.Runs').entries({
  run_id, started_at, finished_at, requested_by: 'root', year: '2025', status: 'partial', load_id,
  problem: 'blank_po_currency: 3 row(s) in companies S001, S002',
}));
const insertMeasure = (run_id, measure, status, problem = '') => db.run(INSERT.into('jod.load.RunMeasures').entries({
  run_id, measure, status, version: status === 'published' ? 1 : null, problem,
}));

await insertRun(RUN1, LOAD, '2026-12-01T09:00:00.000Z', '2026-12-01T10:00:00.000Z');
await insertMeasure(RUN1, 'received', 'build-failed', 'blank_po_currency: 4 row(s) in companies S001, S002');
await insertMeasure(RUN1, 'committed', 'build-failed');
await insertMeasure(RUN1, 'invoiced', 'published');
const receivedProblem = () => new RunProblem('blank_po_currency', [
  { company_code: 'S001', table_name: 'EKKO', field_name: 'WAERS', document: '4500000001', item: '10', value: '' },
  { company_code: 'S001', table_name: 'EKKO', field_name: 'WAERS', document: '4500000002', item: '10', value: '' },
  { company_code: 'S002', table_name: 'EKKO', field_name: 'WAERS', document: '4500000003', item: '10', value: '' },
], 'LIST');
const bucketProblem = () => new RunProblem('blank_document_currency', [
  { company_code: 'S001', table_name: 'BSIK', field_name: 'WAERS', document: '9000000001', item: '1', value: '', amount_document: '12.50', currency_document: 'EUR' },
], 'BUCKET');
await persistRunProblems(db, RUN1, 'received', receivedProblem());
await persistRunProblems(db, RUN1, 'received', bucketProblem());
await persistRunProblems(db, RUN1, 'received', new RunProblem('control_mismatch', [
  { company_code: 'S001', table_name: 'EKKO', field_name: 'MENGE', document: '7400000001', item: '10', value: 'differs' },
], 'STOP'));
await persistRunProblems(db, RUN1, 'committed', new RunProblem('no_po_rate', Array.from({ length: 25 }, (_, i) => ({
  company_code: 'S001', table_name: 'EKKO', field_name: 'WKURS', document: `46000000${String(i).padStart(2, '0')}`, item: '10', value: '0',
})), 'STOP'));
await db.run(INSERT.into('jod.core.DataNotes').entries([
  { load_id: LOAD, measure: 'received', company_code: 'S001', table_name: 'EKKO', field_name: 'WAERS', reason: 'blank_po_currency', outcome: 'LIST', currency_document: '', items: 2, amount_document: null },
  { load_id: LOAD, measure: 'received', company_code: 'S002', table_name: 'EKKO', field_name: 'WAERS', reason: 'blank_po_currency', outcome: 'LIST', currency_document: '', items: 1, amount_document: null },
]));
await db.run(INSERT.into('jod.load.LoadLog').entries({
  load_id: LOAD, table_name: 'EKKO', started_at: '2026-12-01T09:01:00.000Z', finished_at: '2026-12-01T09:05:00.000Z',
  seconds: '240.0', slices: 1, retries: 0, source_rows: 10, loaded_rows: 10, trimmed_rows: 0, status: 'ok', note: 'synthetic slice', complete: true,
}));
await db.run(INSERT.into('jod.load.LoadProgress').entries({
  load_id: LOAD, seq: 1, table_name: 'EKKO', slice_label: 'company S001 block 1', loaded_rows: 10,
  seconds: '240.0', rss_mb: 512, finished_at: '2026-12-01T09:05:00.000Z',
}));

const withCompanies = (base, companies) => {
  if (companies === undefined) return base;
  return base.endsWith('()') ? `${base.slice(0, -2)}(companies='${companies}')` : `${base.slice(0, -1)},companies='${companies}')`;
};
const summaryCall = (user, companies) => call(user, withCompanies('diagnostics/diagnosticsSummary()', companies));
const problemsCall = (user, run_id, measure, companies) =>
  call(user, withCompanies(`diagnostics/measureProblems(run_id='${run_id}',measure='${measure}')`, companies));
const reportCall = (user, load_id, measure, companies) => call(user, withCompanies(
  `diagnostics/exceptionReport(load_id='${load_id}'${measure ? `,measure='${measure}'` : ''})`, companies));
const reportCsvCall = (user, load_id, measure, companies) => call(user, withCompanies(
  `diagnostics/exceptionReportCsv(load_id='${load_id}'${measure ? `,measure='${measure}'` : ''})`, companies));
const runLogCall = (user, run_id, companies) =>
  call(user, withCompanies(`diagnostics/runLogCsv(run_id='${run_id}')`, companies));
const occurrences = (haystack, needle) => haystack.split(needle).length - 1;
const waitFor = async (check, label) => {
  for (let i = 0; i < 300; i++) {
    if (await check()) return;
    await sleep(10);
  }
  assert.fail(`timed out waiting: ${label}`);
};

test('the D5 default: technical and admin may use every diagnostics route, viewer and analyst may not', async () => {
  for (const user of ['root', 'tech', 'boss']) {
    assert.equal((await summaryCall(user)).status, 200, user);
    assert.equal((await problemsCall(user, RUN1, 'received')).status, 200, user);
    assert.equal((await reportCall(user, LOAD, 'received')).status, 200, user);
    assert.equal((await reportCsvCall(user, LOAD, 'received')).status, 200, user);
    assert.equal((await runLogCall(user, RUN1)).status, 200, user);
  }
  for (const user of ['viewer', 'analyst']) {
    assert.equal((await summaryCall(user)).status, 403, user);
    assert.equal((await problemsCall(user, RUN1, 'received')).status, 403, user);
    assert.equal((await reportCall(user, LOAD, 'received')).status, 403, user);
    assert.equal((await reportCsvCall(user, LOAD, 'received')).status, 403, user);
    assert.equal((await runLogCall(user, RUN1)).status, 403, user);
  }
  for (const user of ['nobody', null]) {
    const expected = user ? 403 : 401;
    assert.equal((await summaryCall(user)).status, expected, String(user));
    assert.equal((await reportCall(user, LOAD, 'received')).status, expected, String(user));
    assert.equal((await runLogCall(user, RUN1)).status, expected, String(user));
  }
});

test('a super admin passes D5 through the admin role and holds every live company without a grant', async () => {
  // boss has no UserCompanies rows: isSuperAdmin (admin role + super_admins list) widens heldCompanies
  // to the live companies S001 and S002, so the S002 record is visible to him and to nobody else here.
  const asTech = (await problemsCall('tech', RUN1, 'received')).body;
  const asBoss = (await problemsCall('boss', RUN1, 'received')).body;
  assert.ok(!asTech.records.some((r) => r.document === '4500000003'), 'tech (S001 only) never sees the S002 document');
  assert.equal(asBoss.records.filter((r) => r.company_code === 'S002').length, 1);
  assert.ok(asBoss.records.some((r) => r.document === '4500000003'));
  assert.ok(asBoss.total > asTech.total, 'boss total covers both live companies');
});

test('narrowing the D5 setting to admins only refuses a technical user', async () => {
  await setSetting(db, 'root', 'diagnostics.record_detail_roles', '["admin"]');
  try {
    assert.equal((await problemsCall('tech', RUN1, 'received')).status, 403);
    assert.equal((await reportCsvCall('tech', LOAD, 'received')).status, 403);
    assert.equal((await problemsCall('root', RUN1, 'received')).status, 200);
  } finally {
    await resetSetting(db, 'root', 'diagnostics.record_detail_roles');
  }
  assert.equal((await problemsCall('tech', RUN1, 'received')).status, 200, 'default restored');
});

test('the D5 setting can name any app role: a configured viewer or analyst gets in', async () => {
  for (const [role, other] of [['viewer', 'analyst'], ['analyst', 'viewer']]) {
    await setSetting(db, 'root', 'diagnostics.record_detail_roles', JSON.stringify([role]));
    try {
      assert.equal((await summaryCall(role)).status, 200, `${role} configured: ${role} gets in`);
      assert.equal((await summaryCall(other)).status, 403, `${role} configured: ${other} stays out`);
    } finally {
      await resetSetting(db, 'root', 'diagnostics.record_detail_roles');
    }
  }
  assert.equal((await summaryCall('viewer')).status, 403, 'default restored');
});

test('companies is validated inside the held set, and omitted means all held companies', async () => {
  assert.equal((await problemsCall('tech', RUN1, 'received', 'S002')).status, 403, 'tech asking for S002');
  assert.equal((await summaryCall('tech', 'NOPE')).status, 403, 'an unheld code');
  const onlyS001 = (await problemsCall('root', RUN1, 'received', 'S001')).body;
  assert.ok(onlyS001.records.every((r) => r.company_code === 'S001'));
  const all = (await problemsCall('root', RUN1, 'received', 'all')).body;
  assert.equal(all.records.filter((r) => r.company_code === 'S002').length, 1);
});

test('measureProblems gives the catalogue sentence, fix, owner, the true count and the first 20 records', async () => {
  const body = (await problemsCall('tech', RUN1, 'committed')).body;
  assert.deepEqual([body.run_id, body.measure, body.total], [RUN1, 'committed', 25]);
  assert.equal(body.records.length, 20);
  // seq is per run (the F2 writer continues after the received records), so committed starts at 6.
  assert.deepEqual(body.records.map((r) => r.seq), Array.from({ length: 20 }, (_, i) => i + 6));
  assert.deepEqual(body.records.map((r) => r.document), Array.from({ length: 20 }, (_, i) => `46000000${String(i).padStart(2, '0')}`));
  assert.deepEqual(Object.keys(body.records[0]).sort(),
    ['amount_document', 'code', 'company_code', 'count', 'currency_document', 'document', 'field', 'item', 'measure', 'outcome', 'run_id', 'seq', 'table_name', 'value'].sort());
  const group = body.groups.find((g) => g.code === 'no_po_rate');
  assert.equal(group.count, 25);
  assert.equal(group.records.length, 20);
  assert.deepEqual([group.plain, group.fix, group.owner], [
    problemDef('no_po_rate').plain, problemDef('no_po_rate').fix, problemDef('no_po_rate').owner,
  ]);
});

test('the summary names each failed measure of the latest run with its groups and counts', async () => {
  const body = (await summaryCall('root')).body;
  assert.deepEqual([body.run_id, body.load_id, body.status], [RUN1, LOAD, 'partial']);
  const received = body.measures.find((m) => m.measure === 'received');
  assert.equal(received.status, 'build-failed');
  assert.equal(received.total, 5, '3 LIST + 1 BUCKET + 1 STOP for root (both companies)');
  assert.ok(received.groups.some((g) => g.code === 'blank_po_currency' && g.count === 3 && g.outcome === 'LIST' && g.records.length === 0));
  assert.ok(body.measures.some((m) => m.measure === 'committed' && m.groups.some((g) => g.code === 'no_po_rate' && g.count === 25)));

  // The stored RunMeasures summary says "4 row(s) in companies S001, S002"; the summary is built
  // from the caller's own rows, never from the stored unscoped text.
  const asTech = (await summaryCall('tech')).body;
  const techReceived = asTech.measures.find((m) => m.measure === 'received');
  assert.equal(techReceived.total, 4, '2 LIST + 1 BUCKET + 1 STOP for S001 only');
  assert.ok(techReceived.problem.includes('blank_po_currency: 2 row(s) in companies S001'));
  assert.ok(techReceived.problem.includes('blank_document_currency: 1 row(s) in companies S001'));
  assert.ok(!/blank_po_currency: [34] row\(s\)/.test(techReceived.problem), 'no stored unscoped count');
  const asS002 = (await summaryCall('root', 'S002')).body;
  assert.equal(asS002.measures.find((m) => m.measure === 'received').problem, 'blank_po_currency: 1 row(s) in companies S002');
});

test('a bare error problem never names another company or document in the summary or run log', async () => {
  // F2 stores a bare Error's message unchanged (recordBoundaryProblem); core-fiscal names a company
  // and a document in it. Company scope on the records does not sanitise free text, so it is never
  // returned to a scoped caller.
  await insertMeasure(RUN1, 'fiscal', 'build-failed', 'No configured fiscal period for S002 4500000003/10');
  const asTech = (await summaryCall('tech')).body;
  assert.equal(asTech.measures.find((m) => m.measure === 'fiscal').problem, null);
  assert.ok(!JSON.stringify(asTech).includes('S002'), 'no S002 anywhere in the S001 summary');
  assert.ok(!JSON.stringify(asTech).includes('4500000003'), 'no S002 document in the S001 summary');
  assert.equal((await summaryCall('root')).body.measures.find((m) => m.measure === 'fiscal').problem, null,
    'free text is dropped even for an all-company caller: it is never returned raw');
  const log = (await runLogCall('tech', RUN1)).body;
  assert.ok(!log.includes('S002'), 'no S002 in the S001 run log');
  assert.ok(!log.includes('4500000003'), 'no S002 document in the S001 run log');
  assert.ok(!log.includes('No configured fiscal period'), 'no raw error text in the run log');
});

test('the exception report lists every LIST/BUCKET row exactly once, with DataNotes counts, scoped', async () => {
  const body = (await reportCall('root', LOAD, 'received')).body;
  assert.equal(body.load_id, LOAD);
  assert.deepEqual(body.run_ids, [RUN1]);
  assert.equal(body.total_rows, 4);
  assert.deepEqual(body.rows.map((r) => r.document).sort(), ['4500000001', '4500000002', '4500000003', '9000000001']);
  assert.ok(body.rows.every((r) => r.run_id === RUN1 && Number.isInteger(r.seq) && r.reason === problemDef(r.code).plain));
  assert.ok(body.rows.every((r) => ['LIST', 'BUCKET'].includes(r.outcome)), 'the STOP record stays out');
  const bucket = body.rows.find((r) => r.document === '9000000001');
  assert.deepEqual([bucket.table_name, bucket.field, bucket.amount_document, bucket.currency_document],
    ['BSIK', 'WAERS', '12.500000', 'EUR']);
  assert.deepEqual(body.notes.map((n) => [n.company_code, n.items]).sort(), [['S001', 2], ['S002', 1]]);
  assert.ok(body.notes.every((n) => n.plain === problemDef('blank_po_currency').plain));

  const asTech = (await reportCall('tech', LOAD, 'received')).body;
  assert.deepEqual(asTech.rows.map((r) => r.document).sort(), ['4500000001', '4500000002', '9000000001']);
  assert.deepEqual(asTech.notes.map((n) => [n.company_code, n.items]), [['S001', 2]]);
});

test('the exception CSV is complete, audited as an export, and scoped', async () => {
  const before = (await db.run(SELECT.from('jod.audit.Events').where({ action: 'export' }))).length;
  const response = await reportCsvCall('root', LOAD, 'received');
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-disposition') ?? '', /jod_exception-report-.*received\.csv/);
  assert.match(response.headers.get('cache-control') ?? '', /\bno-store\b/);
  assert.match(response.headers.get('cache-control') ?? '', /\bprivate\b/);
  assert.equal(response.headers.get('pragma'), 'no-cache');
  assert.equal(response.headers.get('expires'), '0');
  const csv = response.body;
  assert.ok(csv.startsWith('\uFEFF'));
  for (const doc of ['4500000001', '4500000002', '4500000003', '9000000001']) {
    assert.equal(occurrences(csv, doc), 1, `${doc} exactly once in the CSV`);
  }
  assert.ok(!csv.includes('7400000001'), 'STOP records are not exceptions');
  const events = await db.run(SELECT.from('jod.audit.Events').where({ action: 'export' }));
  assert.equal(events.length, before + 1);
  const event = events.at(-1);
  assert.deepEqual([event.user_id, event.subject, event.row_count], ['root', `exception-report:${RUN1}:received`, 4]);

  const asTech = await reportCsvCall('tech', LOAD, 'received');
  assert.equal(asTech.status, 200);
  assert.ok(asTech.body.includes('4500000001'));
  assert.ok(!asTech.body.includes('4500000003'), 'S001 only: no S002 document in the file');
  assert.ok(!asTech.body.includes('S002'), 'S001 only: no other company named anywhere in the file');
});

test('if the exception CSV cannot be audited, no file leaves', async () => {
  await db.run(`CREATE TRIGGER diag_audit_down BEFORE INSERT ON jod_audit_Events BEGIN SELECT RAISE(ABORT, 'audit down'); END`);
  try {
    const response = await reportCsvCall('root', LOAD, 'received');
    assert.ok(response.status >= 500, `status ${response.status}`);
    assert.equal(response.headers.get('content-disposition'), null);
    assert.ok(!String(response.body).includes('4500000001'));
  } finally {
    await db.run('DROP TRIGGER diag_audit_down');
  }
  assert.equal((await reportCsvCall('root', LOAD, 'received')).status, 200, 'works again afterwards');
});

test('a rebuild (new run, same load) still lists every exception exactly once: the latest run wins', async () => {
  await insertRun(RUN2, LOAD, '2026-12-02T09:00:00.000Z', '2026-12-02T10:00:00.000Z');
  await insertMeasure(RUN2, 'received', 'build-failed');
  await persistRunProblems(db, RUN2, 'received', receivedProblem());
  await persistRunProblems(db, RUN2, 'received', bucketProblem());
  const body = (await reportCall('root', LOAD, 'received')).body;
  assert.deepEqual(body.run_ids, [RUN2]);
  assert.equal(body.total_rows, 4);
  assert.deepEqual(body.rows.map((r) => r.document).sort(), ['4500000001', '4500000002', '4500000003', '9000000001']);
  assert.ok(body.rows.every((r) => r.run_id === RUN2), 'no row from the first run beside the rebuild');
  const csv = (await reportCsvCall('root', LOAD, 'received')).body;
  for (const doc of ['4500000001', '4500000002', '4500000003', '9000000001']) {
    assert.equal(occurrences(csv, doc), 1, `${doc} exactly once after the rebuild`);
  }
  assert.equal((await summaryCall('root')).body.run_id, RUN2, 'the summary follows the newest run');
});

test('the run-log CSV holds all six sections for the run, scoped and audited', async () => {
  const before = (await db.run(SELECT.from('jod.audit.Events').where({ action: 'export', subject: `run-log:${RUN1}` }))).length;
  const response = await runLogCall('root', RUN1);
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-disposition') ?? '', /jod_run-log-.*\.csv/);
  assert.match(response.headers.get('cache-control') ?? '', /\bno-store\b/);
  assert.match(response.headers.get('cache-control') ?? '', /\bprivate\b/);
  assert.equal(response.headers.get('pragma'), 'no-cache');
  assert.equal(response.headers.get('expires'), '0');
  const csv = response.body;
  for (const title of ['Runs', 'RunMeasures', 'LoadLog', 'LoadProgress', 'RunProblems', 'DataNotes']) {
    assert.ok(csv.includes(`# Section: ${title}`), `section ${title}`);
  }
  assert.ok(csv.includes('synthetic slice'), 'LoadLog note');
  assert.ok(csv.includes('company S001 block 1'), 'LoadProgress slice');
  assert.ok(csv.includes('4500000003'), 'root sees both companies');
  assert.ok(csv.includes(problemDef('blank_po_currency').plain), 'plain reason beside the code');
  const events = await db.run(SELECT.from('jod.audit.Events').where({ action: 'export', subject: `run-log:${RUN1}` }));
  assert.equal(events.length, before + 1, 'one new audit row for this download (earlier role checks audited theirs)');
  const event = events.at(-1);
  assert.deepEqual([event.user_id, event.action], ['root', 'export']);
  assert.ok(event.row_count > 0);

  const asTech = await runLogCall('tech', RUN1);
  assert.equal(asTech.status, 200);
  assert.ok(asTech.body.includes('4500000001'));
  assert.ok(!asTech.body.includes('4500000003'), 'S001 only in RunProblems');
  // The stored Runs/RunMeasures summary names the companies the run touched; it is narrowed to
  // the caller's, and any other free text (slice labels, load notes) cannot name S002 either.
  assert.ok(!asTech.body.includes('S002'), 'S001 only: no other company named anywhere in the file');
  assert.ok(asTech.body.includes('in companies S001'), 'the summary still names S001');
  assert.ok(asTech.body.includes('blank_po_currency: 2 row(s) in companies S001'),
    'the count is the S001 rows, not the stored unscoped 3 or 4');
  assert.ok(!/blank_po_currency: [34] row\(s\)/.test(asTech.body), 'no unscoped count survives');

  assert.equal((await runLogCall('root', '99999999-0000-4000-8000-000000000009')).status, 404, 'no such run');
});

test('the run log never shows another company\'s planner slice labels or load notes to a scoped caller', async () => {
  // Real planner labels carry document, PO and chain numbers (load/plan.ts), and the loader stores
  // them in LoadProgress.slice_label and LoadLog.note (load/loader.ts). Only a label that starts
  // with a held company (or carries no values) can be attributed to the caller.
  await db.run(INSERT.into('jod.load.LoadProgress').entries([
    { load_id: LOAD, seq: 101, table_name: 'BSEG', slice_label: 'BUKRS S002 BELNR 020000', loaded_rows: 7, seconds: '1.5', rss_mb: 512, finished_at: '2026-12-01T09:06:00.000Z' },
    { load_id: LOAD, seq: 102, table_name: 'RSEG', slice_label: 'BELNR 123456', loaded_rows: 3, seconds: '0.5', rss_mb: 512, finished_at: '2026-12-01T09:06:01.000Z' },
    { load_id: LOAD, seq: 103, table_name: 'EKPO', slice_label: 'EBELN 4500000', loaded_rows: 4, seconds: '0.6', rss_mb: 512, finished_at: '2026-12-01T09:06:02.000Z' },
    { load_id: LOAD, seq: 104, table_name: 'EKPO', slice_label: 'EBELN 4500000003..4500000009', loaded_rows: 6, seconds: '0.7', rss_mb: 512, finished_at: '2026-12-01T09:06:03.000Z' },
    { load_id: LOAD, seq: 105, table_name: 'SAPPCE_TDPC21', slice_label: 'BUKRS S002, DPCNR 9876543210', loaded_rows: 2, seconds: '0.8', rss_mb: 512, finished_at: '2026-12-01T09:06:04.000Z' },
    { load_id: LOAD, seq: 106, table_name: 'BKPF', slice_label: 'BUKRS S001 BELNR 010000', loaded_rows: 9, seconds: '0.9', rss_mb: 512, finished_at: '2026-12-01T09:06:05.000Z' },
  ]));
  await db.run(INSERT.into('jod.load.LoadLog').entries([
    {
      load_id: LOAD, table_name: 'BSEG', started_at: '2026-12-01T09:06:00.000Z', finished_at: '2026-12-01T09:07:00.000Z',
      seconds: '60.0', slices: 1, retries: 0, source_rows: 1, loaded_rows: 1, trimmed_rows: 0, status: 'failed',
      note: 'Malformed synthetic row: S002,4500000003', complete: false,
    },
    {
      load_id: LOAD, table_name: 'RSEG', started_at: '2026-12-01T09:07:00.000Z', finished_at: '2026-12-01T09:08:00.000Z',
      seconds: '60.0', slices: 1, retries: 0, source_rows: 5, loaded_rows: 3, trimmed_rows: 0, status: 'failed',
      note: 'Count differs for RSEG (BELNR 123456): source 5, loaded 3', complete: false,
    },
  ]));

  const tech = (await runLogCall('tech', RUN1)).body;
  for (const token of ['BUKRS S002 BELNR 020000', 'BELNR 123456', 'EBELN 4500000', 'EBELN 4500000003..4500000009',
    'BUKRS S002, DPCNR 9876543210', 'Malformed synthetic row']) {
    assert.ok(!tech.includes(token), `S001 only: ${token} is not in the run log`);
  }
  assert.ok(!tech.includes('9876543210') && !tech.includes('020000'), 'no chain or document value of S002');
  assert.ok(tech.includes('BUKRS S001 BELNR 010000'), 'a label of a held company is kept');
  assert.match(tech, /BSEG,\[other company\],7,1\.5,/, 'the row and its counts stay, only the label is replaced');
  assert.match(tech, /RSEG,\[not attributed\],3,0\.5,/, 'a label with no company at all is not attributed');

  const boss = (await runLogCall('boss', RUN1)).body; // super admin: holds every company
  for (const kept of ['BUKRS S002 BELNR 020000', 'BELNR 123456', 'EBELN 4500000', 'EBELN 4500000003..4500000009',
    'BUKRS S002, DPCNR 9876543210', 'Malformed synthetic row: S002,4500000003']) {
    assert.ok(boss.includes(kept), `a super admin still gets ${kept}`);
  }
});

test('the problem company list comes from the scoped rows, not from stored text', async () => {
  const RUN3 = '20000000-0000-4000-8000-000000000004';
  // Stale/tampered summary text names S001, but the only row is S002's.
  await db.run(INSERT.into('jod.load.Runs').entries({
    run_id: RUN3, started_at: '2026-11-01T09:00:00.000Z', finished_at: '2026-11-01T10:00:00.000Z',
    requested_by: 'root', year: '2025', status: 'partial', load_id: null,
    problem: 'control_mismatch: 1 row(s) in companies S001',
  }));
  await db.run(INSERT.into('jod.load.RunMeasures').entries({
    run_id: RUN3, measure: 'control', status: 'build-failed',
    problem: 'control_mismatch: 1 row(s) in companies S001',
  }));
  await db.run(INSERT.into('jod.load.RunProblems').entries({
    run_id: RUN3, seq: 1, measure: 'control', step: 'build', code: 'control_mismatch', outcome: 'STOP',
    company_code: 'S002', table_name: 'EKKO', field_name: 'MENGE', document: '7400000009', item: '10',
    value: 'differs', count: 1, created_at: '2026-11-01T09:30:00.000Z',
  }));

  const asTech = (await runLogCall('tech', RUN3)).body; // S001 only: no row backs the summary
  assert.ok(!asTech.includes('in companies S001'), 'stored text never names a company for the caller');
  assert.ok(!asTech.includes('control_mismatch'), 'no summary for a code with no scoped rows');

  const asBoss = (await runLogCall('boss', RUN3)).body; // holds both: the row names S002
  assert.ok(asBoss.includes('control_mismatch: 1 row(s) in companies S002'), 'the company list is the rows');
  assert.ok(!asBoss.includes('in companies S001'), 'the stored company name is never echoed');
});

test('if the run-log CSV cannot be audited, no file leaves', async () => {
  await db.run(`CREATE TRIGGER diag_runlog_audit_down BEFORE INSERT ON jod_audit_Events BEGIN SELECT RAISE(ABORT, 'audit down'); END`);
  try {
    const response = await runLogCall('root', RUN1);
    assert.ok(response.status >= 500, `status ${response.status}`);
    assert.equal(response.headers.get('content-disposition'), null);
    assert.ok(!String(response.body).includes('# Section: Runs'));
  } finally {
    await db.run('DROP TRIGGER diag_runlog_audit_down');
  }
  assert.equal((await runLogCall('root', RUN1)).status, 200, 'works again afterwards');
});

test('the exception report and its CSV have no 5,000-row cap', { timeout: 180_000 }, async () => {
  const BULK_RUN = '20000000-0000-4000-8000-000000000003';
  await insertRun(BULK_RUN, LOAD, '2026-12-03T09:00:00.000Z', '2026-12-03T10:00:00.000Z');
  await insertMeasure(BULK_RUN, 'bulk', 'build-failed');
  const created_at = new Date().toISOString();
  const rows = Array.from({ length: 5001 }, (_, i) => ({
    run_id: BULK_RUN, seq: i + 1, measure: 'bulk', step: 'build', code: 'orphan_item', outcome: 'LIST',
    company_code: 'S001', table_name: 'EKPO', field_name: 'EBELN', document: `BULK-${String(i).padStart(4, '0')}`,
    item: '10', value: 'x', count: 1, created_at,
  }));
  for (let start = 0; start < rows.length; start += 200) {
    await db.run(INSERT.into('jod.load.RunProblems').entries(rows.slice(start, start + 200)));
  }
  const body = (await reportCall('root', LOAD, 'bulk')).body;
  assert.equal(body.total_rows, 5001, 'every row is in the report');
  assert.equal(body.rows.length, 5001);
  assert.equal(body.rows[0].document, 'BULK-0000');
  assert.equal(body.rows.at(-1).document, 'BULK-5000');
  const csv = await reportCsvCall('root', LOAD, 'bulk');
  assert.equal(csv.status, 200);
  assert.equal(occurrences(csv.body, 'BULK-'), 5001, 'every row is in the CSV once');
  assert.ok(csv.body.includes('BULK-5000'));
});

test('the retention sweeper unrefs its timer, re-reads the setting each sweep and survives a failure', async () => {
  const realInterval = globalThis.setInterval;
  const originalLog = cds.log;
  const originalTx = db.tx;
  const lines = [];
  const agedProblem = (seq) => ({
    run_id: RUN1, seq, measure: 'received', step: 'build', code: 'orphan_item', outcome: 'STOP', company_code: 'S001',
    table_name: 'EKPO', field_name: 'EBELN', document: `SWEEP-${seq}`, item: '10', value: 'x', count: 1,
    created_at: new Date(Date.now() - 40 * 86_400_000).toISOString(),
  });
  const left = async (document) => (await db.run(SELECT.from('jod.load.RunProblems').where({ document }))).length;
  let timer;
  let stop;
  await setSetting(db, 'root', 'diagnostics.retention_days', '365');
  await db.run(INSERT.into('jod.load.RunProblems').entries([agedProblem(9101)]));
  try {
    cds.log = () => ({ info: (message) => lines.push(['info', message]), warn: () => {}, error: (message) => lines.push(['error', message]) });
    globalThis.setInterval = (fn, ms, ...rest) => (timer = realInterval(fn, ms, ...rest));
    stop = startRetentionSweeper(db, 10);
    globalThis.setInterval = realInterval;
    assert.equal(timer.hasRef(), false, 'the sweep timer never holds the process open');
    await sleep(50);
    assert.equal(await left('SWEEP-9101'), 1, 'a 40-day-old problem is kept while the setting says 365 days');

    await setSetting(db, 'root', 'diagnostics.retention_days', '30');
    await waitFor(async () => (await left('SWEEP-9101')) === 0, 'the sweep reads the new setting and removes the aged problem');
    assert.ok(lines.some(([level]) => level === 'info'), 'the removal is logged');

    // A failing sweep is logged, and the next sweep still runs.
    db.tx = () => { throw new Error('sweep down'); };
    await waitFor(() => lines.some(([level]) => level === 'error'), 'the failure is logged');
    db.tx = originalTx;
    await db.run(INSERT.into('jod.load.RunProblems').entries([agedProblem(9102)]));
    await waitFor(async () => (await left('SWEEP-9102')) === 0, 'the sweep keeps going after a failure');
  } finally {
    stop?.();
    globalThis.setInterval = realInterval;
    db.tx = originalTx;
    cds.log = originalLog;
    await resetSetting(db, 'root', 'diagnostics.retention_days');
  }
});

test('the retention sweeper never overlaps its own sweeps', async () => {
  const originalTx = db.tx;
  const releases = [];
  let calls = 0;
  db.tx = (work) => new Promise((resolve, reject) => {
    calls += 1;
    releases.push(() => originalTx.call(db, work).then(resolve, reject));
  });
  const stop = startRetentionSweeper(db, 10);
  try {
    await waitFor(() => calls === 1, 'the first sweep starts');
    await sleep(60); // several intervals pass while the first sweep is still running
    assert.equal(calls, 1, 'a sweep in flight is not started again');
    releases.shift()();
    await waitFor(() => calls === 2, 'the next sweep runs once the first finished');
    releases.shift()();
    await sleep(30);
  } finally {
    stop();
    db.tx = originalTx;
  }
  for (const release of releases.splice(0)) release();
  await sleep(30);
});

test('retention removes aged unreferenced diagnostics and keeps referenced and fresh ones', async () => {
  const OLD_LOAD = '30000000-0000-4000-8000-000000000001';
  const OLD_RUN = '40000000-0000-4000-8000-000000000001';
  const REF_LOAD = '30000000-0000-4000-8000-000000000002';
  const REF_RUN = '40000000-0000-4000-8000-000000000002';
  const FRESH_LOAD = '30000000-0000-4000-8000-000000000003';
  const FRESH_RUN = '40000000-0000-4000-8000-000000000003';
  const ORPHAN_LOAD = '30000000-0000-4000-8000-000000000004'; // log only: no run ever pointed at it
  const FRESH_ORPHAN = '30000000-0000-4000-8000-000000000005';
  const stamp = '2026-01-01T10:00:00.000Z'; // older than the 30-day cutoff at the injected clock below
  const freshStamp = '2026-02-10T10:00:00.000Z';
  const insertRetentionRun = (run_id, load_id, at) => db.run(INSERT.into('jod.load.Runs').entries({
    run_id, started_at: at, finished_at: at, requested_by: 'root', year: '2025', status: 'partial', load_id, problem: '',
  }));
  for (const [run_id, load_id, at] of [[OLD_RUN, OLD_LOAD, stamp], [REF_RUN, REF_LOAD, stamp], [FRESH_RUN, FRESH_LOAD, freshStamp]]) {
    await insertRetentionRun(run_id, load_id, at);
  }
  await db.run(INSERT.into('jod.load.RunMeasures').entries([
    { run_id: OLD_RUN, measure: 'received', status: 'build-failed', problem: '' },
    { run_id: REF_RUN, measure: 'received', status: 'published', version: 1, problem: '' },
    { run_id: FRESH_RUN, measure: 'received', status: 'published', version: 1, problem: '' },
  ]));
  const problem = (run_id, seq, created_at) => ({
    run_id, seq, measure: 'received', step: 'build', code: 'orphan_item', outcome: 'STOP',
    company_code: 'S001', table_name: 'EKPO', field_name: 'EBELN', document: `DOC-${seq}`, item: '10',
    value: 'x', count: 1, created_at,
  });
  await db.run(INSERT.into('jod.load.RunProblems').entries([
    problem(OLD_RUN, 1, stamp),
    problem(REF_RUN, 1, freshStamp), // fresh problem on an old but referenced run: kept
    problem(FRESH_RUN, 1, freshStamp),
  ]));
  for (const load_id of [OLD_LOAD, REF_LOAD, FRESH_LOAD]) {
    await db.run(INSERT.into('jod.load.LoadLog').entries({
      load_id, table_name: 'EKKO', started_at: stamp, finished_at: stamp, seconds: '1.0', slices: 1,
      source_rows: 1, loaded_rows: 1, status: 'ok', complete: true,
    }));
    await db.run(INSERT.into('jod.load.LoadProgress').entries({
      load_id, seq: 1, table_name: 'EKKO', loaded_rows: 1, finished_at: stamp,
    }));
  }
  // Logs with no run at all: the old one ages out, the fresh one is kept for the run that may come.
  for (const [load_id, at] of [[ORPHAN_LOAD, stamp], [FRESH_ORPHAN, freshStamp]]) {
    await db.run(INSERT.into('jod.load.LoadLog').entries({
      load_id, table_name: 'EKKO', started_at: at, finished_at: at, seconds: '1.0', slices: 1,
      source_rows: 1, loaded_rows: 1, status: 'ok', complete: true,
    }));
    await db.run(INSERT.into('jod.load.LoadProgress').entries({
      load_id, seq: 1, table_name: 'EKKO', loaded_rows: 1, finished_at: at,
    }));
  }
  // The referenced load stays live through a checked version, so its run and log are protected.
  await db.run(INSERT.into('jod.mart.Versions').entries({
    measure: 'received', version: 900, load_id: REF_LOAD, status: 'checked', problem: '', staged_at: stamp,
  }));

  const removed = await cleanupDiagnostics(db, new Date('2026-02-15T00:00:00.000Z'), 30);
  assert.deepEqual([removed.runs, removed.loads.sort()], [1, [OLD_LOAD, ORPHAN_LOAD].sort()]);
  const runsLeft = (await db.run(SELECT.from('jod.load.Runs').columns('run_id'))).map((r) => r.run_id);
  assert.ok(!runsLeft.includes(OLD_RUN), 'old unreferenced run deleted');
  assert.ok(runsLeft.includes(REF_RUN), 'referenced run kept');
  assert.ok(runsLeft.includes(FRESH_RUN), 'fresh run kept');
  const problemsLeft = (await db.run(SELECT.from('jod.load.RunProblems').columns('run_id', 'seq'))).map((p) => p.run_id);
  assert.ok(!problemsLeft.includes(OLD_RUN), 'its problems deleted with it');
  assert.ok(problemsLeft.includes(REF_RUN) && problemsLeft.includes(FRESH_RUN), 'kept runs keep their fresh problems');
  const measuresLeft = (await db.run(SELECT.from('jod.load.RunMeasures').columns('run_id'))).map((m) => m.run_id);
  assert.ok(measuresLeft.includes(REF_RUN) && !measuresLeft.includes(OLD_RUN), 'children before parents');
  const logsLeft = (await db.run(SELECT.from('jod.load.LoadLog').columns('load_id'))).map((l) => l.load_id);
  assert.ok(!logsLeft.includes(OLD_LOAD) && logsLeft.includes(REF_LOAD) && logsLeft.includes(FRESH_LOAD),
    'load log follows its runs: gone for the deleted load, kept for referenced and fresh');
  assert.ok(!logsLeft.includes(ORPHAN_LOAD) && logsLeft.includes(FRESH_ORPHAN),
    'an aged log with no run is removed; a fresh one is kept');
});
