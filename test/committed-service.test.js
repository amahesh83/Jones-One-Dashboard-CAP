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
    [['committed', 'unclassified_fallback', '4500000092', '00010', 'unknown category']]);
  const notes = await app.db.run(SELECT.from('jod.core.DataNotes').where({ load_id: listedLoad, measure: 'committed' }));
  assert.deepEqual(notes.map((row) => [row.company_code, row.table_name, row.field_name, row.reason, row.outcome, row.items, row.amount_document]),
    [['S004', 'EKKO', 'BSTYP', 'unclassified_fallback', 'LIST', 1, '27.500000']]);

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
