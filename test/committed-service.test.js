import assert from 'node:assert/strict';
import test from 'node:test';
import cds from '@sap/cds';
import { clearUnpublished } from '../load/rebuild.ts';
import { loadSynthetic } from '../load/synthetic.ts';
import { buildCommitted } from '../srv/core-committed.ts';
import { activeVersion, publishMeasure, stageCommitted } from '../srv/publish.ts';
import { grant, startServer } from './server.js';

const totals = [
  { company_code: 'S003', period: '2026-01', basis: 'DOCUMENT', currency: 'EUR', lines: 2, total: '10' },
  { company_code: 'S003', period: '2026-01', basis: 'LOCAL', currency: 'EUR', lines: 2, total: '10' },
  { company_code: 'S004', period: '2026-01', basis: 'DOCUMENT', currency: 'EUR', lines: 1, total: '27.50' },
  { company_code: 'S004', period: '2026-01', basis: 'LOCAL', currency: 'EUR', lines: 1, total: '27.50' },
];

test('Committed reads and export enforce company scope and publish through the shared seam', async (t) => {
  const app = await startServer({ viewer: { roles: ['DASH_Viewer'] } });
  t.after(app.stop);
  await grant(app.db, 'viewer', 'S003');
  const load_id = await loadSynthetic(app.db, 'committed');
  const controls = [
    { basis: 'DOCUMENT', company_code: 'S003', currency: 'EUR', count: 2, total: '20.00' },
    { basis: 'LOCAL', company_code: 'S003', currency: 'EUR', count: 2, total: '20.00' },
    { basis: 'DOCUMENT', company_code: 'S004', currency: 'EUR', count: 1, total: '27.50' },
    { basis: 'LOCAL', company_code: 'S004', currency: 'EUR', count: 1, total: '27.50' },
  ];
  await buildCommitted(app.db, load_id, controls);
  const staged = await stageCommitted(app.db, load_id, totals);
  assert.equal(staged.status, 'checked');
  await publishMeasure(app.db, 'committed', staged.version);

  assert.equal((await app.call('viewer', 'committed/Lines?companies=S003')).status, 200);
  assert.equal((await app.call('viewer', 'committed/Lines?companies=S004')).status, 403);
  assert.equal((await app.call('viewer', "committed/exportLines(companies='S003',format='csv',expected_version=1)?$format=json")).status, 200);
  assert.equal((await app.call('viewer', "committed/exportLines(companies='S004',format='csv',expected_version=1)?$format=json")).status, 403);
});

test('Committed reconciles a listed PO line out of the source totals, keeps the last good version on a counted mismatch, and a rebuild clears its notes but not the run problems', async (t) => {
  const app = await startServer({ viewer: { roles: ['DASH_Viewer'] } });
  t.after(app.stop);
  const { SELECT, UPDATE } = cds.ql;
  const buildControls = [
    { basis: 'DOCUMENT', company_code: 'S003', currency: 'EUR', count: 2, total: '20.00' },
    { basis: 'LOCAL', company_code: 'S003', currency: 'EUR', count: 2, total: '20.00' },
    { basis: 'DOCUMENT', company_code: 'S004', currency: 'EUR', count: 1, total: '27.50' },
    { basis: 'LOCAL', company_code: 'S004', currency: 'EUR', count: 1, total: '27.50' },
  ];
  const listS004 = async (load_id, values = { BSTYP: 'X' }) =>
    app.db.run(UPDATE('jod.raw.EKKO').set(values).where({ load_id, MANDT: '300', EBELN: '4500000092' }));

  // The source totals still hold S004's line; after the listed line is taken out, both controls match.
  const listedLoad = await loadSynthetic(app.db, 'committed');
  await listS004(listedLoad);
  const listed = await buildCommitted(app.db, listedLoad, buildControls, { year: '2026', run_id: 'run-listed' });
  assert.deepEqual(listed.excluded.map((row) => [row.document_key, row.reason, row.period, row.document?.net]),
    [['4500000092', 'unknown category', '2026-01', '27.50']]);
  const staged = await stageCommitted(app.db, listedLoad, totals, listed);
  assert.deepEqual([staged.status, staged.problem], ['checked', '']);
  await publishMeasure(app.db, 'committed', staged.version);
  assert.equal(await activeVersion(app.db, 'committed'), staged.version);
  // The exception report: one record-level row for the run, and one counted note for the load.
  const problems = await app.db.run(SELECT.from('jod.load.RunProblems').where({ run_id: 'run-listed' }));
  assert.deepEqual(problems.map((row) => [row.measure, row.code, row.document, row.item, row.value]),
    [['committed', 'unknown_category', '4500000092', '00010', 'unknown category']]);
  const notes = await app.db.run(SELECT.from('jod.core.DataNotes').where({ load_id: listedLoad, measure: 'committed' }));
  assert.deepEqual(notes.map((row) => [row.company_code, row.table_name, row.field_name, row.reason, row.outcome, row.items, row.amount_document]),
    [['S004', 'EKKO', 'BSTYP', 'unknown_category', 'LIST', 1, '27.500000']]);

  // A counted total that still differs by one after the subtraction: the version fails, the live one stays.
  const wrongLoad = await loadSynthetic(app.db, 'committed');
  await listS004(wrongLoad);
  const wrong = await buildCommitted(app.db, wrongLoad, buildControls, { year: '2026', run_id: 'run-wrong' });
  const off = totals.map((row) => (row.company_code === 'S004' && row.basis === 'DOCUMENT' ? { ...row, total: '28.50' } : row));
  const failed = await stageCommitted(app.db, wrongLoad, off, wrong);
  assert.equal(failed.status, 'failed');
  assert.match(failed.problem, /Control totals differ: S004 2026-01 DOCUMENT EUR/);
  assert.equal(await activeVersion(app.db, 'committed'), staged.version, 'last good stays live');
  // The rebuild's clean-up removes the failed attempt's notes (shared CORE tables, by measure), not the run's problems.
  assert.deepEqual([(await clearUnpublished(app.db, wrongLoad, 'committed')).cleared], [true]);
  assert.deepEqual(await app.db.run(SELECT.from('jod.core.DataNotes').where({ load_id: wrongLoad })), []);
  assert.equal((await app.db.run(SELECT.from('jod.load.RunProblems').where({ run_id: 'run-wrong' }))).length, 1, 'one row per listed line, once');

  // A line with no known currency group is exchanged as a count-only UNVALUED/XXX marker on both sides.
  const markerLoad = await loadSynthetic(app.db, 'committed');
  await listS004(markerLoad, { WAERS: '' });
  const sourceWithoutS004 = { committed: totals.filter((row) => row.company_code !== 'S004'),
    committed_build: buildControls.filter((row) => row.company_code !== 'S004') };
  const marker = await buildCommitted(app.db, markerLoad, sourceWithoutS004.committed_build, { year: '2026', run_id: 'run-marker' });
  assert.deepEqual(marker.excluded.map((row) => [row.document_key, row.reason, row.document, row.local]),
    [['4500000092', 'blank PO currency', undefined, undefined]]);
  const markerStaged = await stageCommitted(app.db, markerLoad, sourceWithoutS004.committed, marker);
  assert.deepEqual([markerStaged.status, markerStaged.problem], ['checked', '']);
  const controlRows = await app.db.run(SELECT.from('jod.mart.ControlTotals').where({ measure: 'committed', version: markerStaged.version }));
  assert.deepEqual(controlRows.filter((row) => row.basis === 'UNVALUED').map((row) => [row.company_code, row.period, row.currency, row.lines, row.total]),
    [['S004', '2026-01', 'XXX', 1, '0.000000']]);
});

test('Committed subtracts a listed return with a negative net at its signed contribution, never the unsigned net', async (t) => {
  const app = await startServer({ viewer: { roles: ['DASH_Viewer'] } });
  t.after(app.stop);
  const { SELECT, UPDATE } = cds.ql;
  const load_id = await loadSynthetic(app.db, 'committed');
  // 4500000091/00020 is a return item: a negative net lists it as 'negative net'.
  await app.db.run(UPDATE('jod.raw.EKPO').set({ NETWR: '-5.00' }).where({ load_id, EBELN: '4500000091', EBELP: '00020' }));
  // The source's build control still holds the listed line at its stored net (-5): 15 + (-5) = 10.
  const buildControls = [
    { basis: 'DOCUMENT', company_code: 'S003', currency: 'EUR', count: 2, total: '10.00' },
    { basis: 'LOCAL', company_code: 'S003', currency: 'EUR', count: 2, total: '10.00' },
    { basis: 'DOCUMENT', company_code: 'S004', currency: 'EUR', count: 1, total: '27.50' },
    { basis: 'LOCAL', company_code: 'S004', currency: 'EUR', count: 1, total: '27.50' },
  ];
  const listed = await buildCommitted(app.db, load_id, buildControls, { year: '2026', run_id: 'run-return' });
  assert.deepEqual(listed.excluded.map((row) => [row.document_key, row.line_key, row.reason, row.document?.net, row.document?.committed]),
    [['4500000091', '00020', 'negative net', '-5.00', '5.00']]);
  // The source's Committed month still holds the return turned (+5): 15 + 5 = 20, two lines.
  const stageTotals = [
    { company_code: 'S003', period: '2026-01', basis: 'DOCUMENT', currency: 'EUR', lines: 2, total: '20' },
    { company_code: 'S003', period: '2026-01', basis: 'LOCAL', currency: 'EUR', lines: 2, total: '20' },
    { company_code: 'S004', period: '2026-01', basis: 'DOCUMENT', currency: 'EUR', lines: 1, total: '27.50' },
    { company_code: 'S004', period: '2026-01', basis: 'LOCAL', currency: 'EUR', lines: 1, total: '27.50' },
  ];
  const staged = await stageCommitted(app.db, load_id, stageTotals, listed);
  assert.deepEqual([staged.status, staged.problem], ['checked', '']);
  // Subtracting the unsigned net (-5) would give 25, not the built 15: that source is refused.
  const wrongLoad = await loadSynthetic(app.db, 'committed');
  await app.db.run(UPDATE('jod.raw.EKPO').set({ NETWR: '-5.00' }).where({ load_id: wrongLoad, EBELN: '4500000091', EBELP: '00020' }));
  const wrongListed = await buildCommitted(app.db, wrongLoad, buildControls, { year: '2026' });
  const wrong = await stageCommitted(app.db, wrongLoad, stageTotals.map((row) => (row.company_code === 'S003' ? { ...row, total: '25' } : row)), wrongListed);
  assert.equal(wrong.status, 'failed');
  assert.match(wrong.problem, /Control totals differ: S003 2026-01 DOCUMENT EUR/);
  // The exception report keeps the negative net's own catalogue code.
  const problems = await app.db.run(SELECT.from('jod.load.RunProblems').where({ run_id: 'run-return' }));
  assert.deepEqual(problems.map((row) => [row.measure, row.code, row.outcome]), [['committed', 'negative_net', 'LIST']]);
});

test('an all-listed population publishes when the listed rows explain the empty valued ledger', async (t) => {
  const app = await startServer({ viewer: { roles: ['DASH_Viewer'] } });
  t.after(app.stop);
  const { UPDATE } = cds.ql;
  const load_id = await loadSynthetic(app.db, 'committed');
  // Every PO line is listed (an unknown category), so the valued ledger is empty.
  await app.db.run(UPDATE('jod.raw.EKKO').set({ BSTYP: 'X' }).where({ load_id }));
  const buildControls = [
    { basis: 'DOCUMENT', company_code: 'S003', currency: 'EUR', count: 2, total: '20.00' },
    { basis: 'LOCAL', company_code: 'S003', currency: 'EUR', count: 2, total: '20.00' },
    { basis: 'DOCUMENT', company_code: 'S004', currency: 'EUR', count: 1, total: '27.50' },
    { basis: 'LOCAL', company_code: 'S004', currency: 'EUR', count: 1, total: '27.50' },
  ];
  const listed = await buildCommitted(app.db, load_id, buildControls, { year: '2026' });
  assert.equal(listed.empty_explained, true);
  assert.deepEqual(listed.excluded.length, 3);
  // The source's signed Committed months: S003 15 + (-5) = 10 over two lines; S004 27.50.
  const stageTotals = [
    { company_code: 'S003', period: '2026-01', basis: 'DOCUMENT', currency: 'EUR', lines: 2, total: '10' },
    { company_code: 'S003', period: '2026-01', basis: 'LOCAL', currency: 'EUR', lines: 2, total: '10' },
    { company_code: 'S004', period: '2026-01', basis: 'DOCUMENT', currency: 'EUR', lines: 1, total: '27.50' },
    { company_code: 'S004', period: '2026-01', basis: 'LOCAL', currency: 'EUR', lines: 1, total: '27.50' },
  ];
  const staged = await stageCommitted(app.db, load_id, stageTotals, listed);
  assert.deepEqual([staged.status, staged.problem], ['checked', '']);
  await publishMeasure(app.db, 'committed', staged.version);
  assert.equal(await activeVersion(app.db, 'committed'), staged.version);
  // An all-listed population with no source totals at all is explained too, but a genuinely empty one still refuses.
  const emptyLoad = await loadSynthetic(app.db, 'committed');
  await app.db.run(UPDATE('jod.raw.EKKO').set({ BSTYP: 'X' }).where({ load_id: emptyLoad }));
  const emptyListed = await buildCommitted(app.db, emptyLoad, [], { year: '2026' });
  const emptyStaged = await stageCommitted(app.db, emptyLoad, [], emptyListed);
  assert.deepEqual([emptyStaged.status, emptyStaged.problem], ['checked', '']);
  const untouched = await loadSynthetic(app.db, 'committed');
  await assert.rejects(buildCommitted(app.db, untouched, [], { year: '2026' }), /control totals required/);
});
