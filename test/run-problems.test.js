// Diagnostics foundation (F2, docs/blank-source-values.md §10/§11.1 #4/§12): the problem catalogue is
// complete, a RunProblem is stored after its build transaction rolls back, a bare build Error is recorded
// under unclassified_fallback with its text unchanged, nothing is doubled by a rewrite or a rebuild, and
// the D5/D6 settings carry their §12 defaults. Synthetic data only.
//
// Guard honesty: the bare-Error guard covers the run boundary only — the per-measure catch in
// load/run-now.ts routes every thrown error through recordBoundaryProblem (asserted in the source below),
// and the helper's RunProblem and bare-Error paths are exercised here against a deployed in-memory db.
// It does NOT prove that measure files stop throwing bare Errors: they still do, until F4-F7 adopt
// RunProblem per measure, and errors outside the per-measure loop (load phase, planning) are not recorded.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import cds from '@sap/cds';
import { ROLES } from '../srv/access.ts';
import { REGISTRY, settingDef } from '../srv/admin-settings-registry.ts';
import { setSetting, settingValue } from '../srv/admin-settings.ts';
import { PROBLEM_CATALOGUE, PROBLEM_CODES, RunProblem, dataNotes, persistRunProblems, problemDef, problemSummary, recordBoundaryProblem } from '../srv/run-problems.ts';
import { ledgerDataNotes, persistLedgerProblems } from '../srv/po-reconciliation.ts';
import { clearUnpublished } from '../load/rebuild.ts';

const { SELECT, INSERT } = cds.ql;
const model = await cds.load('db');
const db = await cds.deploy(model).to({ kind: 'sqlite', credentials: { url: ':memory:' } });

const SEED_CODES = [
  'blank_po_currency', 'blank_document_currency', 'blank_mandatory_date', 'no_po_rate',
  'history_currency_mismatch', 'blank_amount_text', 'reference_table_incomplete', 'control_mismatch',
  'orphan_item', 'duplicate_row_key', 'company_currency_missing', 'malformed_value', 'ambiguous_rate',
  'unclassified_fallback',
];

test('every catalogue code has a plain sentence, a fix and an owner', () => {
  assert.deepEqual(new Set(PROBLEM_CODES), new Set(Object.keys(PROBLEM_CATALOGUE)));
  for (const code of SEED_CODES) assert.ok(problemDef(code), `${code} is seeded`);
  for (const def of Object.values(PROBLEM_CATALOGUE)) {
    assert.equal(def.code, def.code && Object.keys(PROBLEM_CATALOGUE).find((c) => PROBLEM_CATALOGUE[c] === def));
    assert.ok(def.plain.length >= 20 && def.plain.endsWith('.'), `${def.code} plain sentence`);
    assert.ok(def.fix.length >= 20, `${def.code} fix`);
    assert.ok(['SAP data', 'Configuration', 'The app'].includes(def.owner), `${def.code} owner: ${def.owner}`);
  }
  assert.equal(problemDef('no_such_code'), undefined);
  assert.equal(problemDef('toString'), undefined, 'inherited names are not codes');
});

test('RunProblem carries the plain sentence, validates its code and outcome, and summarises without values', () => {
  const problem = new RunProblem('blank_po_currency', [
    { company_code: 'IE01', table_name: 'EKKO', field_name: 'WAERS', document: '4500000001', item: '10', amount_document: '123.45', currency_document: 'EUR' },
    { company_code: 'IE02', document: '4500000002', count: 2 },
  ]);
  assert.equal(problem.message, problemDef('blank_po_currency').plain);
  const summary = problemSummary(problem);
  assert.equal(summary, 'blank_po_currency: 3 row(s) in companies IE01, IE02');
  assert.ok(!summary.includes('4500000001') && !summary.includes('4500000002') && !summary.includes('123.45'), 'summary is value-free');
  assert.throws(() => new RunProblem('no_such_code'), /Unknown run problem code/);
  assert.throws(() => new RunProblem('orphan_item', [], 'MAYBE'), /Unknown run problem outcome/);
  assert.throws(() => new RunProblem('orphan_item', [], 'STOP', 'everywhere'), /Unknown run problem step/);
});

test('a RunProblem thrown inside a build transaction is stored after the rollback, in its own transaction', async () => {
  const run_id = randomUUID();
  const load_id = randomUUID();
  let thrown;
  try {
    await db.tx(async (tx) => {
      // What a build might write before it spots the problem: rolled back with the transaction.
      await tx.run(INSERT.into('jod.core.DataNotes').entries({
        load_id, measure: 'received', company_code: 'IE01', table_name: 'EKKO', field_name: 'WAERS',
        reason: 'blank_po_currency', outcome: 'LIST', currency_document: '', items: 1, amount_document: null,
      }));
      throw new RunProblem('blank_po_currency', [
        { company_code: 'IE01', table_name: 'EKKO', field_name: 'WAERS', document: '4500000001', item: '10' },
        { company_code: 'IE02', table_name: 'EKKO', field_name: 'WAERS', document: '4500000002', item: '10', value: 'blank' },
      ]);
    });
  } catch (error) { thrown = error; }
  assert.ok(thrown instanceof RunProblem);
  assert.deepEqual(await db.run(SELECT.from('jod.core.DataNotes').where({ load_id })), [], 'the build write rolled back');

  const text = await recordBoundaryProblem(db, run_id, 'received', 'build', thrown);
  assert.equal(text, 'blank_po_currency: 2 row(s) in companies IE01, IE02');
  const rows = await db.run(SELECT.from('jod.load.RunProblems').where({ run_id }).orderBy('seq'));
  assert.deepEqual(rows.map((r) => [r.seq, r.measure, r.step, r.code, r.outcome, r.company_code, r.table_name, r.field_name, r.document, r.item, r.count]),
    [
      [1, 'received', 'build', 'blank_po_currency', 'STOP', 'IE01', 'EKKO', 'WAERS', '4500000001', '10', 1],
      [2, 'received', 'build', 'blank_po_currency', 'STOP', 'IE02', 'EKKO', 'WAERS', '4500000002', '10', 1],
    ]);
  assert.ok(rows.every((r) => typeof r.created_at === 'string' && r.created_at.length > 0));
});

test('a bare build Error is recorded under unclassified_fallback and its problem text is unchanged', async () => {
  const run_id = randomUUID();
  const message = 'Received company or PO currency is missing';
  const text = await recordBoundaryProblem(db, run_id, 'received', 'build', new Error(message));
  assert.equal(text, message, 'the text stored on the run is the message as before, truncated at 500');
  const rows = await db.run(SELECT.from('jod.load.RunProblems').where({ run_id }));
  assert.equal(rows.length, 1);
  assert.deepEqual([rows[0].code, rows[0].outcome, rows[0].measure, rows[0].step, rows[0].value],
    ['unclassified_fallback', 'STOP', 'received', 'build', message]);

  const long = 'x'.repeat(900);
  assert.equal(await recordBoundaryProblem(db, randomUUID(), 'paid', 'build', new Error(long)), long.slice(0, 500));
});

test('the per-measure boundary in run-now routes every thrown error through the recorder', () => {
  const source = readFileSync(new URL('../load/run-now.ts', import.meta.url), 'utf8');
  assert.match(source, /done\.problem = await recordBoundaryProblem\(db, run_id, job\.measure, 'build', error\)/);
});

test('writing the same run batch twice replaces it; a second run writes its own rows beside the first', async () => {
  const problem = new RunProblem('duplicate_row_key', [
    { company_code: 'S001', table_name: 'EKPO', document: '4500000009', item: '10', value: '4500000009/10' },
  ]);
  const first = randomUUID();
  assert.equal(await persistRunProblems(db, first, 'paid', problem), 1);
  assert.equal(await persistRunProblems(db, first, 'paid', problem), 1, 'the same batch again');
  assert.equal((await db.run(SELECT.from('jod.load.RunProblems').where({ run_id: first }))).length, 1, 'not doubled');

  const second = randomUUID();
  await persistRunProblems(db, second, 'paid', problem);
  assert.equal((await db.run(SELECT.from('jod.load.RunProblems').where({ run_id: first }))).length, 1, 'first run untouched by a rebuild');
  assert.equal((await db.run(SELECT.from('jod.load.RunProblems').where({ run_id: second }))).length, 1);
});

test('every record handed to the writer is stored, with no cap', async () => {
  const run_id = randomUUID();
  const records = Array.from({ length: 1200 }, (_, i) => ({ company_code: 'S001', document: `450000${String(i).padStart(4, '0')}` }));
  assert.equal(await persistRunProblems(db, run_id, 'committed', new RunProblem('blank_po_currency', records, 'LIST')), 1200);
  assert.equal((await db.run(SELECT.from('jod.load.RunProblems').where({ run_id }))).length, 1200);
});

test('DataNotes aggregates counts and amounts per group, and refuses STOP and unknown codes', () => {
  const rows = dataNotes(randomUUID(), 'received', 'blank_po_currency', 'LIST', [
    { company_code: 'IE01', table_name: 'EKKO', field_name: 'WAERS', amount_document: '10.50', currency_document: 'EUR' },
    { company_code: 'IE01', table_name: 'EKKO', field_name: 'WAERS', amount_document: '2.5', currency_document: 'EUR' },
    { company_code: 'IE01', table_name: 'EKKO', field_name: 'WAERS', amount_document: '7', currency_document: 'USD' },
    { company_code: 'IE01', field_name: 'LIFNR', outcome: 'BUCKET' },
  ]);
  const byKey = (r) => `${r.company_code}|${r.table_name}|${r.field_name}|${r.outcome}|${r.currency_document}`;
  assert.deepEqual(rows.map(byKey).sort(), [
    'IE01|EKKO|WAERS|LIST|EUR', 'IE01|EKKO|WAERS|LIST|USD', 'IE01||LIFNR|BUCKET|',
  ]);
  const eur = rows.find((r) => r.currency_document === 'EUR');
  assert.deepEqual([eur.reason, eur.items, eur.amount_document], ['blank_po_currency', 2, '13.00']);
  const bucket = rows.find((r) => r.outcome === 'BUCKET');
  assert.deepEqual([bucket.items, bucket.amount_document], [1, null], 'no amount known: none invented');
  assert.throws(() => dataNotes(randomUUID(), 'received', 'no_such_code', 'LIST', []), /Unknown run problem code/);
  assert.throws(() => dataNotes(randomUUID(), 'received', 'blank_po_currency', 'LIST', [{ outcome: 'STOP' }]), /LIST and BUCKET rows only/);
});

test('a rebuild clean-up clears a measure\'s DataNotes for the load and leaves other measures alone', async () => {
  const load_id = randomUUID();
  const rowsFor = (measure) => dataNotes(load_id, measure, 'blank_po_currency', 'LIST', [
    { company_code: 'IE01', table_name: 'EKKO', field_name: 'WAERS' },
  ]);
  await db.run(INSERT.into('jod.core.DataNotes').entries([...rowsFor('invoiced'), ...rowsFor('received')]));
  assert.equal((await clearUnpublished(db, load_id, 'invoiced')).cleared, true);
  assert.deepEqual((await db.run(SELECT.from('jod.core.DataNotes').where({ load_id }))).map((r) => r.measure), ['received']);
});

test('a rebuild clears each ledger measure\'s DataNotes once, and a run keeps one problem per code', async () => {
  const load_id = randomUUID();
  const measures = ['po-counts', 'commitment-ageing', 'lifecycle', 'allocation'];
  const listed = (document_key, reason) => ({ company_code: 'S001', document_key, line_key: '00010', reason,
    period: '2026-01', document: { currency: 'EUR', net: '10.00' } });
  const exclusions = [listed('1', 'unknown category'), listed('2', 'negative net'), listed('3', 'unknown category')];

  // The build writes the counts with the rows it lists: two unknown-category lines and one negative net, per measure.
  await db.run(INSERT.into('jod.core.DataNotes').entries([
    ...measures.flatMap((measure) => ledgerDataNotes(load_id, measure, exclusions)),
    ...dataNotes(load_id, 'invoiced', 'blank_po_currency', 'LIST', [{ company_code: 'S001', table_name: 'EKKO', field_name: 'WAERS' }]),
  ]));
  const notes = () => db.run(SELECT.from('jod.core.DataNotes').where({ load_id }));
  const items = (rows, measure, reason) => rows.filter((row) => row.measure === measure && row.reason === reason)
    .reduce((n, row) => n + row.items, 0);
  const before = await notes();
  assert.deepEqual(measures.map((measure) => [items(before, measure, 'unknown_category'), items(before, measure, 'negative_net')]),
    measures.map(() => [2, 1]), 'each measure counts its own listed lines');

  // A rebuild clears only the measure it rebuilds: the other measures' notes (and a non-ledger measure's) stay.
  for (const measure of measures) {
    assert.equal((await clearUnpublished(db, load_id, measure)).cleared, true, measure);
    const left = new Set((await notes()).map((row) => row.measure));
    assert.ok(!left.has(measure), `${measure} is cleared`);
    assert.ok(left.has('invoiced'), 'another measure is left alone');
    assert.deepEqual([...left].filter((name) => measures.includes(name)).sort(), measures.slice(measures.indexOf(measure) + 1).sort(),
      'only the measures not rebuilt yet remain');
  }

  // One run, each measure written twice (a retried step): one problem row set per run id, never doubled.
  const run_id = randomUUID();
  for (const measure of measures) {
    await persistLedgerProblems(db, run_id, measure, exclusions);
    await persistLedgerProblems(db, run_id, measure, exclusions);
  }
  const problems = await db.run(SELECT.from('jod.load.RunProblems').where({ run_id }));
  assert.deepEqual(measures.map((measure) => problems.filter((row) => row.measure === measure).length), [3, 3, 3, 3]);
  assert.deepEqual(problems.filter((row) => row.measure === 'po-counts' && row.code === 'unknown_category').map((row) => row.document).sort(),
    ['1', '3'], 'one record per listed line, under its catalogue code');
  // A second run has its own rows; the first run's are untouched.
  const next = randomUUID();
  await persistLedgerProblems(db, next, 'po-counts', exclusions);
  assert.equal((await db.run(SELECT.from('jod.load.RunProblems').where({ run_id }))).length, 12);
  assert.equal((await db.run(SELECT.from('jod.load.RunProblems').where({ run_id: next }))).length, 3);
});

test('D5/D6 settings carry the §12 defaults, in the repo\'s own role names', async () => {
  const roles = settingDef('diagnostics.record_detail_roles');
  const retention = settingDef('diagnostics.retention_days');
  assert.ok(roles && retention, 'both settings are registered');
  assert.deepEqual(roles.check(roles.default), roles.default);
  for (const role of roles.default) assert.ok(ROLES.includes(role), `${role} is an app role`);
  assert.deepEqual([...roles.default].sort(), ['admin', 'technical'], 'admins (including super admins) and technical roles');
  assert.ok(!roles.default.includes('viewer') && !roles.default.includes('analyst'));
  assert.match(roles.help, /super admins/, 'the help says super admins come through the admin role');
  assert.deepEqual(await settingValue(db, 'diagnostics.record_detail_roles'), ['technical', 'admin']);
  assert.equal(retention.default, 30);
  assert.deepEqual(retention.check(retention.default), 30);
  assert.equal(await settingValue(db, 'diagnostics.retention_days'), 30);
  for (const bad of [0, -1, 1.5, '30', 366, null, undefined]) assert.throws(() => retention.check(bad), String(bad));
  for (const bad of [[], ['boss'], ['admin', 'admin'], 'admin', null]) assert.throws(() => roles.check(bad), JSON.stringify(bad));
});

test('a D5/D6 change is stored in canonical form and read back', async () => {
  await setSetting(db, 'root', 'diagnostics.record_detail_roles', '["admin","technical"]'); // the default, other order: nothing stored
  assert.deepEqual(await db.run(SELECT.from('jod.settings.Values').where({ name: 'diagnostics.record_detail_roles' })), []);
  await setSetting(db, 'root', 'diagnostics.record_detail_roles', '["admin"]');
  assert.deepEqual(await settingValue(db, 'diagnostics.record_detail_roles'), ['admin']);
  await setSetting(db, 'root', 'diagnostics.retention_days', '90');
  assert.equal(await settingValue(db, 'diagnostics.retention_days'), 90);
  assert.ok(REGISTRY.every((def) => def.check(def.default) !== undefined));
});
