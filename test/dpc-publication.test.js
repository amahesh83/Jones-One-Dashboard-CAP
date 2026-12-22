import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import cds from '@sap/cds';
import { loadSynthetic } from '../load/synthetic.ts';
import { JOBS } from '../load/run-now.ts';
import { sink } from '../load/events.ts';
import { buildDpc, canonicalDpcSegment } from '../srv/core-dpc.ts';
import { compareRows, publishDpc, stageDpc } from '../srv/dpc-publish.ts';
import { activeVersion } from '../srv/publish.ts';
import { calculateDownPaymentChains, DPC_CARD_TEXT } from '../srv/measures/downPaymentChains.ts';
import { entryFor } from '../app/dashboard/registry.js';

const model = await cds.load(['db', 'srv']);
async function database(t) {
  const db = await cds.deploy(model).to({ kind: 'sqlite', credentials: { url: ':memory:' } });
  db.model = cds.compile.for.nodejs(model);
  t.after(() => db.disconnect());
  return db;
}
const source_counts = [{ company_code: 'S003', chain_rows: 2, document_rows: 8, segment_rows: 16 }];
const windows = {
  period: { from: '2025-01-01', through: '2025-01-31' },
  running_total: { from: '2025-01-01', through: '2025-01-31' },
};

const fi_controls = [
  { BUKRS: 'S003', CURRENCY: 'EUR', POSTING_KEY: '39', SP_GL_IND: 'K', SHKZG: 'H', AMT_DOCCUR_NET: '1.00' },
  { BUKRS: 'S003', CURRENCY: 'EUR', POSTING_KEY: '39', SP_GL_IND: 'K', SHKZG: 'S', AMT_DOCCUR_NET: '0.25' },
  { BUKRS: 'S003', CURRENCY: 'EUR', POSTING_KEY: '39', SP_GL_IND: 'J', SHKZG: 'H', AMT_DOCCUR_NET: '5.50' },
];
test('synthetic DPC build stages and publishes separate groups and chains', async (t) => {
  const db = await database(t);
  const load_id = await loadSynthetic(db, 'down-payments');
  const calculated = await buildDpc(db, load_id, { windows, source_counts, fi_controls });
  const expected = { ...calculated, windows, source_counts };
  const staged = await stageDpc(db, load_id, expected);
  assert.deepEqual(staged, { version: 1, status: 'checked', problem: '' });
  await publishDpc(db, staged.version);

  const coverage = await db.run(cds.ql.SELECT.from('jod.mart.DpcCoverage'));
  const groups = await db.run(cds.ql.SELECT.from('jod.mart.DpcGroups'));
  const chains = await db.run(cds.ql.SELECT.from('jod.mart.DpcChains').orderBy('chain_id'));
  assert.equal(coverage.length, 1);
  assert.equal(String(coverage[0].period_from).slice(0, 10), '2025-01-01');
  assert.equal(Number(coverage[0].segment_rows), 16);
  assert.equal(groups.length, 1);
  assert.equal(String(groups[0].certified_period), '2000.000000');
  assert.equal(String(groups[0].certified_running_total), '2000.000000');
  assert.equal(groups[0].reconciliation_verdict, 'mismatch');
  assert.equal(String(groups[0].awaiting_control), '0.750000');
  assert.equal(groups[0].awaiting_verdict, 'mismatch');
  assert.equal(chains.length, 2);
  assert.equal(chains[0].chain_id, '10');
  assert.equal(String(chains[0].certified_period), '1000.000000');
  assert.equal(String(chains[0].paid), '950.000000');
  assert.equal(JSON.parse(chains[0].contributing_row_keys).length > 0, true);
});

test('a listed J segment persists the adjusted retention view: a raw reconciled line cannot publish a bare mismatch', async (t) => {
  const db = await database(t);
  const load_id = await loadSynthetic(db, 'down-payments');
  // One certified segment short: chain 11 no longer balances, so it is zeroed and its 50 J segment is listed.
  await db.run(cds.ql.UPDATE('jod.raw.SAPPCE_TDPC21').set({ AMT_DOCCUR_NET: '900.00' }).where({
    load_id, MANDT: '300', BUKRS: 'S003', DPCNR: '11', DCPNR: '0000000001', DPNRS: '0001',
  }));
  // The FI J control holds what the zeroed ledger still shows (chain 10's 50), so the raw line passes on its own.
  const controls = [
    { BUKRS: 'S003', CURRENCY: 'EUR', POSTING_KEY: '39', SP_GL_IND: 'K', SHKZG: 'H', AMT_DOCCUR_NET: '1.00' },
    { BUKRS: 'S003', CURRENCY: 'EUR', POSTING_KEY: '39', SP_GL_IND: 'K', SHKZG: 'S', AMT_DOCCUR_NET: '0.25' },
    { BUKRS: 'S003', CURRENCY: 'EUR', POSTING_KEY: '39', SP_GL_IND: 'J', SHKZG: 'H', AMT_DOCCUR_NET: '50.00' },
  ];
  const calculated = await buildDpc(db, load_id, { windows, source_counts, fi_controls: controls });
  const staged = await stageDpc(db, load_id, { ...calculated, windows, source_counts });
  assert.equal(staged.status, 'checked');
  await publishDpc(db, staged.version);
  const [group] = await db.run(cds.ql.SELECT.from('jod.mart.DpcGroups'));
  // The raw FI line is reconciled, but the verdict is judged on the adjusted view: the zeroed chain's 50 J segment is listed.
  assert.deepEqual([String(group.retention_control), String(group.retention_difference), group.retention_verdict],
    ['50.000000', '0.000000', 'reconciled']);
  assert.deepEqual([String(group.retention_adjustment), String(group.retention_adjusted_control),
    String(group.retention_adjusted_difference), group.retention_adjusted_verdict],
  ['50.000000', '0.000000', '50.000000', 'mismatch']);
  assert.equal(group.reconciliation_verdict, 'mismatch');
  const adjusted = calculated.adjusted_controls.find((row) => row.account === 'retention_held');
  assert.equal(Number(group.retention_adjusted_control), Number(adjusted.adjusted_control),
    'the published figure is the one the verdict came from');
  assert.equal(Number(group.retention_adjustment), Number(adjusted.adjustment));
});

test('verified source coverage can publish an empty selected period without inventing zero groups', async (t) => {
  const db = await database(t);
  const load_id = await loadSynthetic(db, 'down-payments');
  const emptyWindow = {
    period: { from: '2026-01-01', through: '2026-01-31' },
    running_total: { from: '2025-01-01', through: '2026-01-31' },
  };
  const calculated = await buildDpc(db, load_id, { windows: emptyWindow, source_counts, fi_controls: [] });
  assert.deepEqual(calculated.groups, []);
  assert.deepEqual(calculated.chains, []);
  const staged = await stageDpc(db, load_id, { ...calculated, windows: emptyWindow, source_counts });
  assert.equal(staged.status, 'checked');
  await publishDpc(db, staged.version);
  assert.equal((await db.run(cds.ql.SELECT.from('jod.mart.DpcGroups'))).length, 0);
  assert.equal((await db.run(cds.ql.SELECT.from('jod.core.DpcCoverage').where({ load_id }))).length, 1);
  const coverage = await db.run(cds.ql.SELECT.from('jod.mart.DpcCoverage'));
  assert.equal(String(coverage[0].period_from).slice(0, 10), '2026-01-01');
});

test('DPC RAW amounts are shifted by TCURX before exact calculation', async (t) => {
  const db = await database(t);
  const load_id = await loadSynthetic(db, 'down-payments');
  await db.run(cds.ql.UPDATE('jod.raw.SAPPCE_TDPC01').set({ WAERS: 'JPY' }).where({ load_id, MANDT: '300', BUKRS: 'S003' }));
  await db.run(cds.ql.UPDATE('jod.raw.SAPPCE_TDPC21').set({ CURRENCY: 'JPY' }).where({ load_id, MANDT: '300', BUKRS: 'S003' }));
  await db.run(cds.ql.UPDATE('jod.raw.TCURX').set({ CURRDEC: 0 }).where({ load_id, CURRKEY: 'JPY' }));
  const result = await buildDpc(db, load_id, { windows, source_counts, fi_controls: [] });
  assert.equal(result.groups[0].currency, 'JPY');
  assert.equal(result.groups[0].certified_period, '200000');
});

test('DPC canonicalizes gross with the same TCURX shift as net and keeps a missing gross missing', async (t) => {
  const db = await database(t);
  const load_id = await loadSynthetic(db, 'down-payments');
  const [bhd] = await db.run(cds.ql.SELECT.from('jod.raw.TCURX').where({ load_id, CURRKEY: 'BHD' }));
  assert.equal(Number(bhd.CURRDEC), 3, 'BHD is the existing three-decimal test currency');
  const [segment] = await db.run(cds.ql.SELECT.from('jod.raw.SAPPCE_TDPC21').where({
    load_id, MANDT: '300', BUKRS: 'S003', DPCNR: '10', DCPNR: '0000000001', DPNRB: '0001', DPNRS: '0002',
  }));
  assert.equal(segment.AMT_DOCCUR_GROSS, '1234.56');
  const context = (field) => ({ company_code: 'S003', table_name: 'SAPPCE_TDPC21', field_name: field,
    document: '0000000001', item: '0002' });
  const canonical = canonicalDpcSegment(segment, Number(bhd.CURRDEC), context);
  assert.equal(canonical.AMT_DOCCUR_NET, '100.000');
  assert.equal(canonical.AMT_DOCCUR_GROSS, '123.456');

  const [certified] = await db.run(cds.ql.SELECT.from('jod.raw.SAPPCE_TDPC21').where({
    load_id, MANDT: '300', BUKRS: 'S003', DPCNR: '10', DCPNR: '0000000001', DPNRB: '0001', DPNRS: '0001',
  }));
  const missing = canonicalDpcSegment(certified, Number(bhd.CURRDEC), (field) => ({ ...context(field), item: '0001' }));
  assert.equal(missing.AMT_DOCCUR_GROSS, null, 'missing gross stays missing, never 0');
});

test('DPC keeps parked NULL amounts excluded and still refuses selected NULL amounts', async (t) => {
  const db = await database(t);
  const load_id = await loadSynthetic(db, 'down-payments');
  await db.run(cds.ql.UPDATE('jod.raw.SAPPCE_TDPC21').set({ AMT_DOCCUR_NET: null }).where({
    load_id, MANDT: '300', BUKRS: 'S003', DPCNR: '11', DCPNR: '0000000005',
  }));
  const result = await buildDpc(db, load_id, { windows, source_counts, fi_controls: [] });
  assert.equal(result.groups[0].certified_period, '2000.00');

  const selectedLoad = await loadSynthetic(db, 'down-payments');
  await db.run(cds.ql.UPDATE('jod.raw.SAPPCE_TDPC21').set({ AMT_DOCCUR_NET: null }).where({
    load_id: selectedLoad, MANDT: '300', BUKRS: 'S003', DPCNR: '10', DCPNR: '0000000001', DPNRS: '0001',
  }));
  await assert.rejects(buildDpc(db, selectedLoad, { windows, source_counts, fi_controls: [] }), (error) =>
    error.code === 'blank_amount_text' && error.records[0].field_name === 'AMT_DOCCUR_NET');
});
test('DPC refuses a malformed TCURX row instead of coercing it to zero decimals', async (t) => {
  const db = await database(t);
  const load_id = await loadSynthetic(db, 'down-payments');
  await db.run(cds.ql.INSERT.into('jod.raw.TCURX').entries({ load_id, source: 'synthetic', CURRKEY: 'EUR', CURRDEC: null }));
  await assert.rejects(buildDpc(db, load_id, { windows, source_counts, fi_controls: [] }), (error) =>
    error.code === 'malformed_value' && error.records[0].table_name === 'TCURX' && error.records[0].field_name === 'CURRDEC');
});

test('DPC ignores TCURX rows for keys it does not use (QAS has keys 11 to 14 with 11 to 14 places) but refuses a used currency with unusable places', async (t) => {
  const db = await database(t);
  const load_id = await loadSynthetic(db, 'down-payments');
  const expected = await buildDpc(db, load_id, { windows, source_counts, fi_controls: [] });
  const other = await loadSynthetic(db, 'down-payments');
  await db.run(cds.ql.INSERT.into('jod.raw.TCURX').entries([
    { load_id: other, source: 'synthetic', CURRKEY: '14', CURRDEC: 14 }, { load_id: other, source: 'synthetic', CURRKEY: '11', CURRDEC: '11' },
  ]));
  const withJunk = await buildDpc(db, other, { windows, source_counts, fi_controls: [] });
  assert.deepEqual(withJunk.groups, expected.groups);
  const third = await loadSynthetic(db, 'down-payments');
  await db.run(cds.ql.INSERT.into('jod.raw.TCURX').entries({ load_id: third, source: 'synthetic', CURRKEY: 'EUR', CURRDEC: 7 }));
  await assert.rejects(buildDpc(db, third, { windows, source_counts, fi_controls: [] }), (error) =>
    error.code === 'malformed_value' && error.records[0].table_name === 'TCURX' && error.records[0].field_name === 'CURRDEC');
});

test('DPC refuses FI diagnostics that exceed the export currency precision', async (t) => {
  const db = await database(t);
  const load_id = await loadSynthetic(db, 'down-payments');
  const controls = [{ BUKRS: 'S003', CURRENCY: 'EUR', POSTING_KEY: '39', SP_GL_IND: 'K',
    SHKZG: 'H', AMT_DOCCUR_NET: '1.001' }];
  await assert.rejects(buildDpc(db, load_id, { windows, source_counts, fi_controls: controls }), /precision/);
  assert.equal((await db.run(cds.ql.SELECT.from('jod.core.DpcCoverage').where({ load_id }))).length, 0);
});
test('DPC refuses input counts that do not cover each source table exactly', async (t) => {
  const db = await database(t);
  const load_id = await loadSynthetic(db, 'down-payments');
  await assert.rejects(buildDpc(db, load_id, {
    windows, source_counts: [{ ...source_counts[0], segment_rows: 15 }], fi_controls: [],
  }), /source coverage/);
  assert.equal((await db.run(cds.ql.SELECT.from('jod.core.DpcCoverage').where({ load_id }))).length, 0);
});

test('DPC preflight lists blank counted fields, keeps parked rows out, and stops on malformed or missing configuration', async (t) => {
  const db = await database(t);
  const load_id = await loadSynthetic(db, 'down-payments');
  await db.run(cds.ql.UPDATE('jod.raw.SAPPCE_TDPC21').set({ CURRENCY: '' }).where({
    load_id, MANDT: '300', BUKRS: 'S003', DPCNR: '10', DCPNR: '0000000001', DPNRS: '0001',
  }));
  const result = await buildDpc(db, load_id, { windows, source_counts, fi_controls: [] });
  const blankCurrency = result.exceptions.find((exception) => exception.code === 'blank_document_currency');
  assert.equal(blankCurrency?.record.field_name, 'CURRENCY');
  assert.equal(blankCurrency?.contributions[0].basis, 'UNVALUED');
  // Listed rows exchange a count-only marker on both sides; the raw source coverage is untouched and still stages.
  const staged = await stageDpc(db, load_id, { ...result, windows, source_counts });
  assert.equal(staged.status, 'checked');
  const coverage = await db.run(cds.ql.SELECT.from('jod.core.DpcCoverage').where({ load_id }));
  assert.equal(Number(coverage[0].segment_rows), 16);
  const markers = await db.run(cds.ql.SELECT.from('jod.mart.ControlTotals').where({ measure: 'down-payment-chains', version: staged.version, basis: 'UNVALUED' }));
  assert.equal(markers.length > 0, true, 'the listed row is in the control equation as a marker');

  const dated = await loadSynthetic(db, 'down-payments');
  await db.run(cds.ql.UPDATE('jod.raw.SAPPCE_TDPC20').set({ PSTNG_DATE: '00000000' }).where({
    load_id: dated, MANDT: '300', BUKRS: 'S003', DPCNR: '11', DCPNR: '0000000003',
  }));
  const blankDate = await buildDpc(db, dated, { windows, source_counts, fi_controls: [] });
  assert.equal(blankDate.exceptions.some((exception) => exception.code === 'blank_mandatory_date'), true, 'no RangeError for 00000000');

  const yearZero = await loadSynthetic(db, 'down-payments');
  await db.run(cds.ql.UPDATE('jod.raw.SAPPCE_TDPC20').set({ PSTNG_DATE: '00000101' }).where({
    load_id: yearZero, MANDT: '300', BUKRS: 'S003', DPCNR: '10', DCPNR: '0000000001',
  }));
  // A present date in year 0000 is malformed: it must stop, never leave every window without a record.
  await assert.rejects(buildDpc(db, yearZero, { windows, source_counts, fi_controls: [] }), (error) =>
    error.code === 'malformed_value' && error.records[0].table_name === 'SAPPCE_TDPC20'
    && error.records[0].field_name === 'PSTNG_DATE' && error.records[0].value === '00000101'
    && error.records[0].document === '0000000001' && error.records[0].item === '0001');
  assert.equal((await db.run(cds.ql.SELECT.from('jod.core.DpcCoverage').where({ load_id: yearZero }))).length, 0);

  const parked = await loadSynthetic(db, 'down-payments');
  await db.run(cds.ql.UPDATE('jod.raw.SAPPCE_TDPC20').set({ PSTNG_DATE: '00000000' }).where({
    load_id: parked, MANDT: '300', BUKRS: 'S003', DPCNR: '11', DCPNR: '0000000005',
  }));
  const parkedResult = await buildDpc(db, parked, { windows, source_counts, fi_controls: [] });
  assert.equal(parkedResult.exceptions.some((exception) => exception.code === 'status_2_excluded'), true);
  assert.equal(parkedResult.exceptions.some((exception) => exception.code === 'blank_mandatory_date'), false, 'status 2 is skipped before the date is parsed');

  const malformed = await loadSynthetic(db, 'down-payments');
  await db.run(cds.ql.UPDATE('jod.raw.SAPPCE_TDPC21').set({ CURRENCY: 'EU' }).where({
    load_id: malformed, MANDT: '300', BUKRS: 'S003', DPCNR: '10', DCPNR: '0000000001', DPNRS: '0001',
  }));
  await assert.rejects(buildDpc(db, malformed, { windows, source_counts, fi_controls: [] }), (error) =>
    error.code === 'malformed_value' && error.records[0].field_name === 'CURRENCY' && error.records[0].value === 'EU');

  const noCurrency = await loadSynthetic(db, 'down-payments');
  await db.run(cds.ql.UPDATE('jod.raw.T001').set({ WAERS: '' }).where({ load_id: noCurrency, BUKRS: 'S003' }));
  await assert.rejects(buildDpc(db, noCurrency, { windows, source_counts, fi_controls: [] }), (error) =>
    error.code === 'company_currency_missing' && error.records[0].company_code === 'S003');
});

test('DPC staging rejects altered persisted measures', async (t) => {
  const db = await database(t);
  const load_id = await loadSynthetic(db, 'down-payments');
  const calculated = await buildDpc(db, load_id, { windows, source_counts, fi_controls });
  await db.run(cds.ql.UPDATE('jod.core.DpcGroups').set({ certified_period: '2601.00' }).where({ load_id, company_code: 'S003', currency: 'EUR' }));
  await assert.rejects(stageDpc(db, load_id, { ...calculated, windows, source_counts }), /groups or reconciliation/);
});

// --- Control-view contract (docs/test-evidence/sql/dpc-control-views.sql): the DPC job in load/run-now.ts:207-225 ---
// The full-run shapes already pinned in test/run-now.test.js:509-561 (no relations at all, wrong counts, no FI
// relation, an uncovered counts company, a wrong FI total on a qas-extract load) are cited, not duplicated. What
// follows pins the zero-vs-missing distinctions and the synthetic/non-synthetic FI split at the job/build seam.
const dpcJob = JOBS.find((job) => job.measure === 'down-payment-chains');
const jobCtx = (db, load_id) => ({ db, load_id, year: '2025', client: '300' });
const jobControls = (counts, fi) => ({ read: async (name) => (name === 'dpc_counts' ? counts : name === 'dpc_fi' ? fi : []) });
// Gross FI totals that reconcile with the synthetic scenario's gross bridge (awaiting 0.00 after H/S signing,
// retention 61.73 + 61.73 = 123.46). The net dashboard ledger is 100.00, a basis difference, not a gross verdict.
const reconciledFi = [
  { BUKRS: 'S003', CURRENCY: 'EUR', POSTING_KEY: '39', SP_GL_IND: 'K', SHKZG: 'H', AMT_DOCCUR_NET: '0.75' },
  { BUKRS: 'S003', CURRENCY: 'EUR', POSTING_KEY: '39', SP_GL_IND: 'K', SHKZG: 'S', AMT_DOCCUR_NET: '0.75' },
  { BUKRS: 'S003', CURRENCY: 'EUR', POSTING_KEY: '39', SP_GL_IND: 'J', SHKZG: 'H', AMT_DOCCUR_NET: '123.46' },
];
const wrongFi = reconciledFi.map((row) => (row.SP_GL_IND === 'J' ? { ...row, AMT_DOCCUR_NET: '123.47' } : row));
// S004 is a masters company (load/synthetic/masters/T001.csv) with no down-payment rows in the scenario.
const zeroCountsS004 = { company_code: 'S004', chain_rows: 0, document_rows: 0, segment_rows: 0 };
const zeroFiS004 = { BUKRS: 'S004', CURRENCY: 'EUR', POSTING_KEY: '39', SP_GL_IND: 'K', SHKZG: 'H', AMT_DOCCUR_NET: '0.00' };

test('DPC job refuses a missing counts relation, then a missing FI relation (absent is not zero)', async (t) => {
  const db = await database(t);
  const load_id = await loadSynthetic(db, 'down-payments');
  // No relation configured for either set: configuredControls returns [] for an unmapped set (load/controls.ts:101-104).
  await assert.rejects(dpcJob.run(db, load_id, jobControls([], []), jobCtx(db, load_id)),
    /No source row counts for down-payment chains/);
  await assert.rejects(dpcJob.run(db, load_id, jobControls(source_counts, []), jobCtx(db, load_id)),
    /No FI totals for down-payment chains/);
  assert.equal((await db.run(cds.ql.SELECT.from('jod.core.DpcCoverage').where({ load_id }))).length, 0);
});

test('DPC job names a counts company with no FI row, and the build refuses a counts company unknown to T001', async (t) => {
  const db = await database(t);
  const load_id = await loadSynthetic(db, 'down-payments');
  await assert.rejects(dpcJob.run(db, load_id, jobControls([...source_counts, zeroCountsS004], reconciledFi), jobCtx(db, load_id)),
    /No FI totals for company: S004/);
  assert.equal((await db.run(cds.ql.SELECT.from('jod.core.DpcCoverage').where({ load_id }))).length, 0);
  // A company in the counts that T001 does not know is missing from the universe, not a verified zero.
  await assert.rejects(buildDpc(db, load_id, {
    windows, source_counts: [...source_counts, { company_code: 'S009', chain_rows: 0, document_rows: 0, segment_rows: 0 }], fi_controls: reconciledFi,
  }), /names an unknown company/);
});

test('independently verified zero (explicit counts row plus explicit FI zero row) proceeds; the same company without the FI row refuses', async (t) => {
  const db = await database(t);
  const load_id = await loadSynthetic(db, 'down-payments');
  const staged = await dpcJob.run(db, load_id,
    jobControls([...source_counts, zeroCountsS004], [...reconciledFi, zeroFiS004]), jobCtx(db, load_id));
  assert.equal(staged.status, 'checked', 'correct counts plus correct FI proceeds on the synthetic path');
  const coverage = await db.run(cds.ql.SELECT.from('jod.core.DpcCoverage').where({ load_id }));
  assert.deepEqual(coverage.map((row) => [row.company_code, Number(row.chain_rows), Number(row.document_rows), Number(row.segment_rows)]).sort(),
    [['S003', 2, 8, 16], ['S004', 0, 0, 0]], 'the verified zero is in coverage as an explicit row');
  const [group] = await db.run(cds.ql.SELECT.from('jod.core.DpcGroups').where({ load_id }));
  assert.equal(group.company_code, 'S003');
  // The net dashboard ledger (100.00) differs from the gross FI control (123.46): persisted net reconciliation stays
  // mismatch; staging checked is the gross bridge certifying publication.
  assert.equal(group.reconciliation_verdict, 'mismatch', 'the net basis difference remains visible; the zero company invents no group');

  const missing = await loadSynthetic(db, 'down-payments');
  await assert.rejects(dpcJob.run(db, missing, jobControls([...source_counts, zeroCountsS004], reconciledFi), jobCtx(db, missing)),
    /No FI totals for company: S004/, 'without its FI row the same zero counts row is missing, not verified');
  assert.equal((await db.run(cds.ql.SELECT.from('jod.core.DpcCoverage').where({ load_id: missing }))).length, 0);
});

test('false FI match (totals present but wrong) refuses on a non-synthetic load and only shows on a synthetic one', async (t) => {
  const db = await database(t);
  // The synthetic path: a present-but-wrong FI total stages checked and shows the mismatch (load/run-now.ts:220-224).
  const syntheticLoad = await loadSynthetic(db, 'down-payments');
  const staged = await dpcJob.run(db, syntheticLoad, jobControls(source_counts, wrongFi), jobCtx(db, syntheticLoad));
  assert.equal(staged.status, 'checked');
  const [shown] = await db.run(cds.ql.SELECT.from('jod.core.DpcGroups').where({ load_id: syntheticLoad }));
  assert.equal(shown.reconciliation_verdict, 'mismatch');

  // The same fixture under a real source label (pattern of test/real-source.test.js): the job refuses, naming the group.
  const realLoad = await loadSynthetic(db, 'down-payments');
  const rawTables = Object.entries(model.definitions)
    .filter(([name, def]) => name.startsWith('jod.raw.') && def.kind === 'entity' && name !== 'jod.raw.Loads').map(([name]) => name);
  for (const table of rawTables) await db.run(cds.ql.UPDATE(table).set({ source: 'qas-extract' }).where({ load_id: realLoad }));
  await db.run(cds.ql.UPDATE('jod.raw.Loads').set({ source: 'qas-extract' }).where({ load_id: realLoad }));
  await assert.rejects(dpcJob.run(db, realLoad, jobControls(source_counts, wrongFi), jobCtx(db, realLoad)),
    /DPC gross FI totals differ for: S003\/EUR\/retention_held \(J\)/);
});

test('all-listed shape stages, and a zero-company-only shape is a named unavailable refusal, not a silent empty publish', async (t) => {
  const db = await database(t);
  // Every document parked (DOC_STAT 2): every segment is listed as status_2_excluded, nothing counts.
  const load_id = await loadSynthetic(db, 'down-payments');
  await db.run(cds.ql.UPDATE('jod.raw.SAPPCE_TDPC20').set({ DOC_STAT: '2' }).where({ load_id, MANDT: '300', BUKRS: 'S003' }));
  const calculated = await buildDpc(db, load_id, { windows, source_counts, fi_controls: [] });
  assert.deepEqual(calculated.groups, []);
  assert.equal(calculated.exceptions.length, 16, 'every segment is listed, none counted');
  assert.equal(calculated.exceptions.every((exception) => exception.code === 'status_2_excluded'), true);
  const staged = await stageDpc(db, load_id, { ...calculated, windows, source_counts });
  assert.equal(staged.status, 'checked');

  // A load whose ONLY counts company is an explicit verified zero has no down-payment inputs at all: the
  // calculator refuses it by name ("unavailable, not zero", srv/measures/downPaymentChains.ts:229) and nothing
  // is written. (Paired with a real company, the same zero row stages as coverage in the test above.)
  const zeroLoad = await loadSynthetic(db, 'down-payments');
  await assert.rejects(dpcJob.run(db, zeroLoad, jobControls([zeroCountsS004], [zeroFiS004]), jobCtx(db, zeroLoad)),
    /Down-payment inputs are unavailable, not zero/);
  assert.equal((await db.run(cds.ql.SELECT.from('jod.core.DpcCoverage').where({ load_id: zeroLoad }))).length, 0);
  assert.equal((await db.run(cds.ql.SELECT.from('jod.core.DpcGroups').where({ load_id: zeroLoad }))).length, 0);
});

// --- FI control gaps on a real source (load/run-now.ts DPC job + fiControlGaps): a missing K or J control
// is refused before staging, an explicit zero passes, and FI money outside every group is refused.
const rawTables = Object.entries(model.definitions)
  .filter(([name, def]) => name.startsWith('jod.raw.') && def.kind === 'entity' && name !== 'jod.raw.Loads').map(([name]) => name);
async function realSource(db, load_id) {
  for (const table of rawTables) await db.run(cds.ql.UPDATE(table).set({ source: 'qas-extract' }).where({ load_id }));
  await db.run(cds.ql.UPDATE('jod.raw.Loads').set({ source: 'qas-extract' }).where({ load_id }));
}
const versionsFor = (db, load_id) => db.run(cds.ql.SELECT.from('jod.mart.Versions').where({ measure: 'down-payment-chains', load_id }));

test('real-source DPC with matching K and J FI controls stages checked and publishes version 1', async (t) => {
  const db = await database(t);
  const load_id = await loadSynthetic(db, 'down-payments');
  await realSource(db, load_id);
  const staged = await dpcJob.run(db, load_id, jobControls(source_counts, reconciledFi), jobCtx(db, load_id));
  assert.deepEqual(staged, { version: 1, status: 'checked', problem: '' });
  await publishDpc(db, staged.version);
  assert.equal(await activeVersion(db, 'down-payment-chains'), 1);
});

test('real-source DPC refuses a group whose J (retention) control is missing and leaves the active version alone', async (t) => {
  const db = await database(t);
  const first = await loadSynthetic(db, 'down-payments');
  await realSource(db, first);
  const published = await dpcJob.run(db, first, jobControls(source_counts, reconciledFi), jobCtx(db, first));
  await publishDpc(db, published.version);
  assert.equal(await activeVersion(db, 'down-payment-chains'), 1);

  const noJ = await loadSynthetic(db, 'down-payments');
  await realSource(db, noJ);
  const fiWithoutJ = reconciledFi.filter((row) => row.SP_GL_IND !== 'J');
  await assert.rejects(dpcJob.run(db, noJ, jobControls(source_counts, fiWithoutJ), jobCtx(db, noJ)),
    /No FI control for down-payment chains: S003\/EUR\/retention_held/);
  assert.equal((await versionsFor(db, noJ)).length, 0, 'nothing is staged for the refused load');
  assert.equal(await activeVersion(db, 'down-payment-chains'), 1, 'the active version did not move');
});

test('real-source DPC refuses a group whose K (awaiting release) control is missing', async (t) => {
  const db = await database(t);
  const load_id = await loadSynthetic(db, 'down-payments');
  await realSource(db, load_id);
  const fiWithoutK = reconciledFi.filter((row) => row.SP_GL_IND !== 'K');
  await assert.rejects(dpcJob.run(db, load_id, jobControls(source_counts, fiWithoutK), jobCtx(db, load_id)),
    /No FI control for down-payment chains: S003\/EUR\/awaiting_release/);
  assert.equal((await versionsFor(db, load_id)).length, 0);
});

test('real-source DPC accepts an explicit zero K control but refuses the same fixture without K rows', async (t) => {
  const db = await database(t);
  const explicitZeroK = { BUKRS: 'S003', CURRENCY: 'EUR', POSTING_KEY: '39', SP_GL_IND: 'K', SHKZG: 'H', AMT_DOCCUR_NET: '0.00' };
  const retentionOnly = { BUKRS: 'S003', CURRENCY: 'EUR', POSTING_KEY: '39', SP_GL_IND: 'J', SHKZG: 'H', AMT_DOCCUR_NET: '123.46' };
  const passLoad = await loadSynthetic(db, 'down-payments');
  await realSource(db, passLoad);
  const staged = await dpcJob.run(db, passLoad, jobControls(source_counts, [explicitZeroK, retentionOnly]), jobCtx(db, passLoad));
  assert.deepEqual(staged, { version: 1, status: 'checked', problem: '' });
  const [group] = await db.run(cds.ql.SELECT.from('jod.core.DpcGroups').where({ load_id: passLoad }));
  assert.equal(Number(group.awaiting_control), 0);
  assert.equal(group.awaiting_verdict, 'reconciled');
  // Net retention (100.00) against gross FI (123.46) is a basis difference; the gross bridge certifies the stage.
  assert.equal(group.retention_verdict, 'mismatch');

  const absentLoad = await loadSynthetic(db, 'down-payments');
  await realSource(db, absentLoad);
  await assert.rejects(dpcJob.run(db, absentLoad, jobControls(source_counts, [retentionOnly]), jobCtx(db, absentLoad)),
    /No FI control for down-payment chains: S003\/EUR\/awaiting_release/);
  assert.equal((await versionsFor(db, absentLoad)).length, 0);
});

test('real-source DPC refuses FI money outside every down-payment group, and accepts an explicit zero for an empty company', async (t) => {
  const db = await database(t);
  const extraMoney = { BUKRS: 'S004', CURRENCY: 'EUR', POSTING_KEY: '39', SP_GL_IND: 'K', SHKZG: 'H', AMT_DOCCUR_NET: '5.00' };
  const withMoney = await loadSynthetic(db, 'down-payments');
  await realSource(db, withMoney);
  await assert.rejects(dpcJob.run(db, withMoney, jobControls(source_counts, [...reconciledFi, extraMoney]), jobCtx(db, withMoney)),
    /FI control has money with no down-payment group: S004\/EUR\/awaiting_release/);
  assert.equal((await versionsFor(db, withMoney)).length, 0);

  const zeroOnly = await loadSynthetic(db, 'down-payments');
  await realSource(db, zeroOnly);
  const staged = await dpcJob.run(db, zeroOnly,
    jobControls([...source_counts, zeroCountsS004], [...reconciledFi, zeroFiS004]), jobCtx(db, zeroOnly));
  assert.equal(staged.status, 'checked');
  const [group] = await db.run(cds.ql.SELECT.from('jod.core.DpcGroups').where({ load_id: zeroOnly }));
  assert.equal(group.company_code, 'S003');
});

test('real-source DPC controls for one currency cannot satisfy a group in another currency', async (t) => {
  const db = await database(t);
  const load_id = await loadSynthetic(db, 'down-payments');
  await realSource(db, load_id);
  const movedCurrency = reconciledFi.map((row) => ({ ...row, CURRENCY: 'USD' }));
  await assert.rejects(dpcJob.run(db, load_id, jobControls(source_counts, movedCurrency), jobCtx(db, load_id)),
    (error) => /No FI control for down-payment chains: S003\/EUR\/awaiting_release, S003\/EUR\/retention_held/.test(error.message)
      && /FI control has money with no down-payment group: S003\/USD\/retention_held/.test(error.message));
  assert.equal((await versionsFor(db, load_id)).length, 0);
});

// --- FY2025 activity meaning and the 39 + 29 FI activity control (owner decision; QAS IE01 FY2025 aggregate evidence) ---
const activityWindows = {
  period: { from: '2025-01-01', through: '2025-12-31' },
  running_total: { from: '2025-01-01', through: '2025-12-31' },
};
function activityInputs({ company = 'C1', currency = 'EUR', certified = '105.00', awaiting = '100.00', retention = '5.00',
  grossAwaiting, grossRetention } = {}) {
  const base = { BUKRS: company, DPCNR: '10', DCPNR: '0000000001', DPNRB: '0001' };
  return {
    chains: [{ BUKRS: company, DPCNR: '10', KOART: 'K', DPCTP: 'SUBC', EBELN: '8000000010', EBELP: '00010', LIFNR: '0000000010', WAERS: currency }],
    documents: [{ ...base, DOC_STAT: '1', PSTNG_DATE: '2025-06-15' }],
    segments: [
      { ...base, DPNRS: '0001', DPCPT: '1', SHKZG: 'H', CURRENCY: currency, AMT_DOCCUR_NET: certified },
      { ...base, DPNRS: '0002', DPCPT: 'G', SHKZG: 'H', SP_GL_IND: 'K', CURRENCY: currency, AMT_DOCCUR_NET: awaiting, AMT_DOCCUR_GROSS: grossAwaiting ?? awaiting },
      { ...base, DPNRS: '0003', DPCPT: 'F', SHKZG: 'H', SP_GL_IND: 'J', CURRENCY: currency, AMT_DOCCUR_NET: retention, AMT_DOCCUR_GROSS: grossRetention ?? retention },
    ],
  };
}
const fiRow = (company, currency, postingKey, indicator, debitCredit, amount) => ({
  BUKRS: company, CURRENCY: currency, POSTING_KEY: postingKey, SP_GL_IND: indicator, SHKZG: debitCredit, AMT_DOCCUR_NET: amount,
});
const activityGroups = (data, controls) => calculateDownPaymentChains(data.chains, data.documents, data.segments, activityWindows, controls).groups;

test('FY2025 activity FI control reconciles posting keys 39 H and 29 S together', () => {
  const data = activityInputs();
  const controls = [
    fiRow('C1', 'EUR', '39', 'K', 'H', '150.00'),
    fiRow('C1', 'EUR', '29', 'K', 'S', '50.00'),
    fiRow('C1', 'EUR', '39', 'J', 'H', '5.00'),
  ];
  const [group] = activityGroups(data, controls);
  assert.deepEqual(group.reconciliation.awaiting_release,
    { ledger: '100.00', control: '100.00', difference: '0.00', verdict: 'reconciled' });
  assert.equal(group.reconciliation.verdict, 'reconciled');
});

test('FY2025 activity FI control with only the 39 half leaves the 29 half unmatched: mismatch', () => {
  const data = activityInputs();
  const controls = [
    fiRow('C1', 'EUR', '39', 'K', 'H', '150.00'),
    fiRow('C1', 'EUR', '39', 'J', 'H', '5.00'),
  ];
  const [group] = activityGroups(data, controls);
  assert.deepEqual(group.reconciliation.awaiting_release,
    { ledger: '100.00', control: '150.00', difference: '-50.00', verdict: 'mismatch' });
  assert.equal(group.reconciliation.verdict, 'mismatch');
});

test('FY2025 activity FI control with only the 29 half is a signed control and mismatches: no silent absence', () => {
  const data = activityInputs();
  const controls = [
    fiRow('C1', 'EUR', '29', 'K', 'S', '50.00'),
    fiRow('C1', 'EUR', '39', 'J', 'H', '5.00'),
  ];
  const [group] = activityGroups(data, controls);
  assert.deepEqual(group.reconciliation.awaiting_release,
    { ledger: '100.00', control: '-50.00', difference: '150.00', verdict: 'mismatch' });
  assert.equal(group.reconciliation.verdict, 'mismatch');
});

test('FY2025 activity FI control: an explicit 39/29 zero passes; an absent control stays not_available, never zero', () => {
  const data = activityInputs({ certified: '5.00', awaiting: '0.00', retention: '5.00' });
  const explicitZero = [
    fiRow('C1', 'EUR', '39', 'K', 'H', '25.00'),
    fiRow('C1', 'EUR', '29', 'K', 'S', '25.00'),
    fiRow('C1', 'EUR', '39', 'J', 'H', '5.00'),
  ];
  const [reconciled] = activityGroups(data, explicitZero);
  assert.deepEqual(reconciled.reconciliation.awaiting_release,
    { ledger: '0.00', control: '0.00', difference: '0.00', verdict: 'reconciled' });
  assert.equal(reconciled.reconciliation.verdict, 'reconciled');
  const [absent] = activityGroups(data, [fiRow('C1', 'EUR', '39', 'J', 'H', '5.00')]);
  assert.deepEqual(absent.reconciliation.awaiting_release,
    { ledger: '0.00', control: null, difference: null, verdict: 'not_available' });
  assert.equal(absent.reconciliation.verdict, 'not_available');
});

test('FY2025 activity FI control: one company and currency cannot satisfy another', () => {
  const c1 = activityInputs({ company: 'C1' });
  const c2 = activityInputs({ company: 'C2', certified: '55.00', awaiting: '50.00' });
  const both = {
    chains: [...c1.chains, ...c2.chains],
    documents: [...c1.documents, ...c2.documents],
    segments: [...c1.segments, ...c2.segments],
  };
  const controls = [
    fiRow('C1', 'EUR', '39', 'K', 'H', '150.00'), fiRow('C1', 'EUR', '29', 'K', 'S', '50.00'), fiRow('C1', 'EUR', '39', 'J', 'H', '5.00'),
    fiRow('C2', 'EUR', '39', 'K', 'H', '80.00'), fiRow('C2', 'EUR', '29', 'K', 'S', '30.00'), fiRow('C2', 'EUR', '39', 'J', 'H', '5.00'),
  ];
  const groups = activityGroups(both, controls);
  assert.deepEqual(groups.map((group) => [group.company, group.awaiting_release, group.reconciliation.awaiting_release.control, group.reconciliation.verdict]), [
    ['C1', '100.00', '100.00', 'reconciled'],
    ['C2', '50.00', '50.00', 'reconciled'],
  ]);
  // Money posted under another company does not reconcile C1 and is named as unmatched.
  const controlsForC2Only = [
    fiRow('C2', 'EUR', '39', 'K', 'H', '150.00'), fiRow('C2', 'EUR', '29', 'K', 'S', '50.00'), fiRow('C2', 'EUR', '39', 'J', 'H', '5.00'),
  ];
  const [c1Group] = activityGroups(c1, controlsForC2Only);
  assert.deepEqual(c1Group.reconciliation.awaiting_release,
    { ledger: '100.00', control: null, difference: null, verdict: 'not_available' });
  assert.equal(c1Group.reconciliation.verdict, 'not_available');
});

test('DPC report contract names FY2025 activity and does not claim a 31 December 2025 balance', () => {
  const entry = entryFor('down-payment-summary');
  assert.ok(entry);
  assert.equal(entry.path, '#/report/down-payment-summary');
  assert.match(entry.label, /FY2025 activity/i);
  assert.doesNotMatch(entry.label, /balance/i);
  assert.match(entry.asOf ?? '', /not a balance at 31 December/i);
  assert.match(DPC_CARD_TEXT, /FY2025 activity/i);
  assert.match(DPC_CARD_TEXT, /1 January to 31 December 2025/);
  assert.match(DPC_CARD_TEXT, /not a balance at 31 December 2025/i);
  assert.match(DPC_CARD_TEXT, /opening balance/i);
  assert.match(DPC_CARD_TEXT, /posting keys 39 and 29/);
  assert.doesNotMatch(DPC_CARD_TEXT, /^\*\*Title:\*\*\s*Balance at/m);
});

// --- Corrected CTL_DPC_FI contract (docs/test-evidence/sql/dpc-control-views.sql; analysis
// docs/test-evidence/dpc-fi-recon-analysis.md). The view is contract SQL, not applied by the app; the
// text test pins the corrected population and zero spine, and the synthetic tests pin the grains it emits.
test('corrected CTL_DPC_FI contract aligns the FI population to the ledger and mints explicit K and J zeros', () => {
  const text = readFileSync(new URL('../docs/test-evidence/sql/dpc-control-views.sql', import.meta.url), 'utf8');
  const sql = text.replace(/^\s*--.*$/gm, '');
  const start = sql.indexOf('CREATE VIEW <REF>.CTL_DPC_FI AS (');
  assert.notEqual(start, -1, 'CTL_DPC_FI contract view is present');
  const end = sql.indexOf('\n);', start);
  assert.notEqual(end, -1, 'CTL_DPC_FI contract view closes');
  const view = sql.slice(start, end + 2);
  assert.doesNotMatch(view, /<UNVERIFIED_|TODO/);
  // Population aligned to the ledger: counting statuses, chainInScope, non-housekeeping, OBJ_TYPE link, year bound.
  assert.match(view, /p\.DOC_STAT IN \('1', '3', '4'\)/);
  assert.match(view, /TRIM\(p\.OBJ_KEY\) NOT LIKE '0100%'/);
  assert.match(view, /REPLACE\(REPLACE\(TRIM\(c\.EBELN\), '0', ''\), ' ', ''\) = ''/);
  assert.match(view, /TRIM\(c\.EBELN\) LIKE '8%'/);
  assert.match(view, /h\.AWTYP = d\.OBJ_TYPE/);
  assert.match(view, /h\.GJAHR = '<YEAR>'/);
  assert.equal((view.match(/b\.GJAHR = '<YEAR>'/g) ?? []).length, 2,
    'both BSIK and BSAK reads keep the load-year bound');
  assert.match(view, /JOIN <SRC>\.TDPC01 c/);
  // 39 and 29, K and J only, unsigned per sign, from deduped BSIK + BSAK with trimmed currency.
  assert.equal((view.match(/b\.BSCHL IN \('39', '29'\) AND b\.UMSKZ IN \('K', 'J'\)/g) ?? []).length, 2);
  assert.match(view, /COALESCE\(NULLIF\(TRIM\(b\.WAERS\), ''\), 'XXX'\) AS CURRENCY/);
  assert.match(view, /SELECT 1 FROM <SRC>\.BSIK k/);
  assert.match(view, /k\.BUZEI = b\.BUZEI/);
  // Zero spine: counts-population company/currency plus T001 zero companies, both accounts, one zero row only
  // where GRP has no grain for that account.
  assert.match(view, /"POP" AS/);
  assert.match(view, /JOIN <SRC>\.TDPC21 s/);
  assert.match(view, /'K' AS SP_GL_IND/);
  assert.match(view, /'J' AS SP_GL_IND/);
  assert.match(view, /g\.SP_GL_IND = 'K'/);
  assert.match(view, /g\.SP_GL_IND = 'J'/);
  assert.match(view, /NOT EXISTS \(SELECT 1 FROM "POP" p WHERE p\.BUKRS = t\.BUKRS\)/);
  const open = [...view].filter((ch) => ch === '(').length;
  const close = [...view].filter((ch) => ch === ')').length;
  assert.equal(open, close, 'CTL_DPC_FI parentheses are balanced');
});

test('explicit zero K and J FI rows reconcile a zero-retention group; an absent J row is still refused', async (t) => {
  const db = await database(t);
  const zeroRetentionLoad = async () => {
    const id = await loadSynthetic(db, 'down-payments');
    // Keep the chain identity (certified 1000 = awaiting 0 + released 1000) with payable 1000 and retention 0.
    await db.run(cds.ql.UPDATE('jod.raw.SAPPCE_TDPC21').set({ AMT_DOCCUR_NET: '1000.00' })
      .where({ load_id: id, MANDT: '300', BUKRS: 'S003', DPCPT: 'B', SHKZG: 'H' }));
    await db.run(cds.ql.UPDATE('jod.raw.SAPPCE_TDPC21').set({ AMT_DOCCUR_NET: '0.00', AMT_DOCCUR_GROSS: '0.00' })
      .where({ load_id: id, MANDT: '300', BUKRS: 'S003', DPCPT: 'F', SP_GL_IND: 'J', SHKZG: 'H' }));
    await realSource(db, id);
    return id;
  };
  const zeroK = { BUKRS: 'S003', CURRENCY: 'EUR', POSTING_KEY: '39', SP_GL_IND: 'K', SHKZG: 'H', AMT_DOCCUR_NET: '0.00' };
  const zeroJ = { ...zeroK, SP_GL_IND: 'J' };
  const missingLoad = await zeroRetentionLoad();
  await assert.rejects(dpcJob.run(db, missingLoad, jobControls(source_counts, [zeroK]), jobCtx(db, missingLoad)),
    /No FI control for down-payment chains: S003\/EUR\/retention_held/);
  assert.equal((await versionsFor(db, missingLoad)).length, 0);
  const passLoad = await zeroRetentionLoad();
  const staged = await dpcJob.run(db, passLoad, jobControls(source_counts, [zeroK, zeroJ]), jobCtx(db, passLoad));
  assert.deepEqual(staged, { version: 1, status: 'checked', problem: '' });
  const [group] = await db.run(cds.ql.SELECT.from('jod.core.DpcGroups').where({ load_id: passLoad }));
  assert.equal(String(group.awaiting_control), '0.000000');
  assert.equal(String(group.retention_control), '0.000000');
  assert.equal(group.reconciliation_verdict, 'reconciled');
});

test('a T001 zero company is accepted with the two explicit zero grains the corrected view mints (K and J)', async (t) => {
  const db = await database(t);
  const load_id = await loadSynthetic(db, 'down-payments');
  const zeroJ = { ...zeroFiS004, SP_GL_IND: 'J' };
  const staged = await dpcJob.run(db, load_id,
    jobControls([...source_counts, zeroCountsS004], [...reconciledFi, zeroFiS004, zeroJ]), jobCtx(db, load_id));
  assert.equal(staged.status, 'checked');
  const coverage = await db.run(cds.ql.SELECT.from('jod.core.DpcCoverage').where({ load_id }));
  assert.deepEqual(coverage.map((row) => [row.company_code, Number(row.segment_rows)]).sort(),
    [['S003', 16], ['S004', 0]]);
});

// --- Separate gross K/J bridge against the independent FI gross control (signed BSIK/BSAK.WBRTR) ---
test('net differs from gross with exact gross FI parity: measures stay net, gross reconciles while net reports mismatch', () => {
  const data = activityInputs({ certified: '105.00', awaiting: '100.00', retention: '5.00', grossAwaiting: '125.00', grossRetention: '6.25' });
  const controls = [
    fiRow('C1', 'EUR', '39', 'K', 'H', '150.00'),
    fiRow('C1', 'EUR', '29', 'K', 'S', '25.00'),
    fiRow('C1', 'EUR', '39', 'J', 'H', '6.25'),
  ];
  const result = calculateDownPaymentChains(data.chains, data.documents, data.segments, activityWindows, controls);
  const [group] = result.groups;
  assert.equal(group.awaiting_release, '100.00', 'the dashboard measure stays net');
  assert.equal(group.retention_held, '5.00', 'the dashboard measure stays net');
  assert.equal(group.reconciliation.verdict, 'mismatch', 'net ledger against gross FI control stays the net basis difference');
  assert.deepEqual(group.reconciliation.awaiting_release,
    { ledger: '100.00', control: '125.00', difference: '-25.00', verdict: 'mismatch' });
  assert.deepEqual(group.gross_reconciliation, {
    verdict: 'reconciled',
    awaiting_release: { ledger: '125.00', control: '125.00', difference: '0.00', verdict: 'reconciled' },
    retention_held: { ledger: '6.25', control: '6.25', difference: '0.00', verdict: 'reconciled' },
  });
  assert.deepEqual(result.gross_adjusted_controls.map((row) => [row.account, row.ledger, row.adjusted_control, row.verdict]), [
    ['awaiting_release', '125.00', '125.00', 'reconciled'], ['retention_held', '6.25', '6.25', 'reconciled'],
  ]);
});

test('real-source DPC with exact gross FI parity publishes when net differs, logging an uncertified net diagnostic without amounts', async (t) => {
  const db = await database(t);
  const load_id = await loadSynthetic(db, 'down-payments');
  await realSource(db, load_id);
  const lines = [];
  const was = sink.write;
  sink.write = (line) => lines.push(JSON.parse(line));
  let staged;
  try {
    staged = await dpcJob.run(db, load_id, jobControls(source_counts, reconciledFi), { ...jobCtx(db, load_id), run_id: 'run-dpc-net' });
  } finally { sink.write = was; }
  assert.deepEqual(staged, { version: 1, status: 'checked', problem: '' });
  await publishDpc(db, staged.version);
  assert.equal(await activeVersion(db, 'down-payment-chains'), 1);
  const [group] = await db.run(cds.ql.SELECT.from('jod.core.DpcGroups').where({ load_id }));
  assert.equal(group.reconciliation_verdict, 'mismatch', 'the net basis difference stays visible');
  assert.equal(String(group.retention_ledger), '100.000000');
  assert.equal(String(group.retention_control), '123.460000', 'the control is the independent gross FI control');

  const diagnostic = lines.find((line) => line.jod_event === 'run.dpc_net_uncertified');
  assert.ok(diagnostic, 'a named non-blocking net diagnostic is logged');
  assert.equal(diagnostic.run_id, 'run-dpc-net');
  assert.equal(diagnostic.measure, 'down-payment-chains');
  assert.deepEqual(diagnostic.groups, ['S003/EUR'], 'company/currency only');
  assert.equal(diagnostic.status, 'uncertified');
  assert.doesNotMatch(JSON.stringify(diagnostic), /100\.00|123\.46|100\.000000|123\.460000/, 'no amounts in the diagnostic');
});

test('real-source DPC refuses a gross difference of one minor unit and leaves the active version alone', async (t) => {
  const db = await database(t);
  const good = await loadSynthetic(db, 'down-payments');
  await realSource(db, good);
  const published = await dpcJob.run(db, good, jobControls(source_counts, reconciledFi), jobCtx(db, good));
  await publishDpc(db, published.version);
  assert.equal(await activeVersion(db, 'down-payment-chains'), 1);

  const offByOne = await loadSynthetic(db, 'down-payments');
  await realSource(db, offByOne);
  const fiOff = reconciledFi.map((row) => (row.SP_GL_IND === 'J' ? { ...row, AMT_DOCCUR_NET: '123.45' } : row));
  await assert.rejects(dpcJob.run(db, offByOne, jobControls(source_counts, fiOff), jobCtx(db, offByOne)),
    /DPC gross FI totals differ for: S003\/EUR\/retention_held \(J\)/);
  assert.equal((await versionsFor(db, offByOne)).length, 0, 'nothing is staged for the refused load');
  assert.equal(await activeVersion(db, 'down-payment-chains'), 1, 'the active version did not move');
});

test('real-source DPC refuses an identity-break adjusted gross mismatch when raw gross lines reconcile, and leaves the active version alone', async (t) => {
  const db = await database(t);
  const good = await loadSynthetic(db, 'down-payments');
  await realSource(db, good);
  const published = await dpcJob.run(db, good, jobControls(source_counts, reconciledFi), jobCtx(db, good));
  await publishDpc(db, published.version);
  assert.equal(await activeVersion(db, 'down-payment-chains'), 1);

  const bad = await loadSynthetic(db, 'down-payments');
  // Chain 11 stays healthy with zero gross for its K and J segments, so the raw gross ledger is zero for both accounts.
  await db.run(cds.ql.UPDATE('jod.raw.SAPPCE_TDPC21').set({ AMT_DOCCUR_GROSS: '0.00' }).where({
    load_id: bad, MANDT: '300', BUKRS: 'S003', DPCNR: '11', DPCPT: 'G', SP_GL_IND: 'K',
  }));
  await db.run(cds.ql.UPDATE('jod.raw.SAPPCE_TDPC21').set({ AMT_DOCCUR_GROSS: '0.00' }).where({
    load_id: bad, MANDT: '300', BUKRS: 'S003', DPCNR: '11', DPCPT: 'F', SP_GL_IND: 'J',
  }));
  // Break chain 10 (certified 900 != awaiting 0 + released 1000): it is zeroed and its J gross 61.73 is listed.
  await db.run(cds.ql.UPDATE('jod.raw.SAPPCE_TDPC21').set({ AMT_DOCCUR_NET: '900.00' }).where({
    load_id: bad, MANDT: '300', BUKRS: 'S003', DPCNR: '10', DCPNR: '0000000001', DPNRB: '0001', DPNRS: '0001',
  }));
  await realSource(db, bad);
  const zeroK = { BUKRS: 'S003', CURRENCY: 'EUR', POSTING_KEY: '39', SP_GL_IND: 'K', SHKZG: 'H', AMT_DOCCUR_NET: '0.00' };
  const zeroJ = { ...zeroK, SP_GL_IND: 'J' };
  await assert.rejects(dpcJob.run(db, bad, jobControls(source_counts, [zeroK, zeroJ]), jobCtx(db, bad)),
    /DPC gross FI totals differ for: S003\/EUR\/retention_held \(J\)/);
  assert.equal((await versionsFor(db, bad)).length, 0, 'nothing is staged for the refused load');
  assert.equal(await activeVersion(db, 'down-payment-chains'), 1, 'the active version did not move');
});

test('a missing gross on an eligible K or J segment is an error, never zero', () => {
  for (const measureCode of ['G', 'F']) {
    const data = activityInputs();
    const segments = data.segments.map((row) => (row.DPCPT === measureCode ? { ...row, AMT_DOCCUR_GROSS: undefined } : row));
    assert.throws(() => calculateDownPaymentChains(data.chains, data.documents, segments, activityWindows, []),
      /AMT_DOCCUR_GROSS/, measureCode);
  }
});

test('a listed K and J segment of an identity-broken chain adjusts the gross control exactly once and matching gross publishes', async (t) => {
  // Direct basis: certified 104 != awaiting 100 + released 5 breaks the chain; both K and J gross are listed.
  const data = activityInputs({ certified: '104.00', awaiting: '100.00', retention: '5.00', grossAwaiting: '120.00', grossRetention: '6.00' });
  const controls = [fiRow('C1', 'EUR', '39', 'K', 'H', '120.00'), fiRow('C1', 'EUR', '39', 'J', 'H', '6.00')];
  const result = calculateDownPaymentChains(data.chains, data.documents, data.segments, activityWindows, controls);
  const [brokenGroup] = result.groups;
  assert.equal(brokenGroup.reconciliation.verdict, 'mismatch');
  assert.deepEqual(result.gross_fi_adjustments, [
    { company: 'C1', currency: 'EUR', account: 'awaiting_release', amount: '120.00' },
    { company: 'C1', currency: 'EUR', account: 'retention_held', amount: '6.00' },
  ]);
  assert.deepEqual(result.gross_adjusted_controls.map((row) => [row.account, row.ledger, row.control, row.adjustment, row.adjusted_control, row.adjusted_difference, row.verdict]), [
    ['awaiting_release', '0', '120.00', '120.00', '0.00', '0.00', 'reconciled'],
    ['retention_held', '0', '6.00', '6.00', '0.00', '0.00', 'reconciled'],
  ], 'gross control is reduced once by the listed gross segment, never twice');
  assert.equal(brokenGroup.gross_reconciliation.verdict, 'reconciled');

  // End to end on a real-labelled load: break chain 10 (certified still 1000, awaiting becomes 1000 because the
  // credit 1000 K segment is removed from its pair), so its listed K gross 1234.56 and J gross 61.73 adjust the
  // FI controls exactly once and the matching gross bridge publishes.
  const db = await database(t);
  const load_id = await loadSynthetic(db, 'down-payments');
  await db.run(cds.ql.UPDATE('jod.raw.SAPPCE_TDPC21').set({ AMT_DOCCUR_NET: '0.00', AMT_DOCCUR_GROSS: '0.00' }).where({
    load_id, MANDT: '300', BUKRS: 'S003', DPCNR: '10', DCPNR: '0000000002', DPNRB: '0001', DPNRS: '0001',
  }));
  await realSource(db, load_id);
  const grossFi = [
    { BUKRS: 'S003', CURRENCY: 'EUR', POSTING_KEY: '39', SP_GL_IND: 'K', SHKZG: 'H', AMT_DOCCUR_NET: '1234.56' },
    { BUKRS: 'S003', CURRENCY: 'EUR', POSTING_KEY: '39', SP_GL_IND: 'J', SHKZG: 'H', AMT_DOCCUR_NET: '123.46' },
  ];
  const staged = await dpcJob.run(db, load_id, jobControls(source_counts, grossFi), jobCtx(db, load_id));
  assert.deepEqual(staged, { version: 1, status: 'checked', problem: '' });
  await publishDpc(db, staged.version);
  assert.equal(await activeVersion(db, 'down-payment-chains'), 1);
});

test('a group with only the 39 half or only the 29 half of the FI control is a gross mismatch, never silently absent', () => {
  const data = activityInputs({ certified: '105.00', awaiting: '100.00', retention: '5.00', grossAwaiting: '120.00', grossRetention: '6.00' });
  const only39 = [fiRow('C1', 'EUR', '39', 'K', 'H', '150.00'), fiRow('C1', 'EUR', '39', 'J', 'H', '6.00')];
  const [half39] = activityGroups(data, only39);
  assert.deepEqual(half39.gross_reconciliation.awaiting_release,
    { ledger: '120.00', control: '150.00', difference: '-30.00', verdict: 'mismatch' });
  assert.equal(half39.gross_reconciliation.verdict, 'mismatch');

  const only29 = [fiRow('C1', 'EUR', '29', 'K', 'S', '50.00'), fiRow('C1', 'EUR', '39', 'J', 'H', '6.00')];
  const [half29] = activityGroups(data, only29);
  assert.deepEqual(half29.gross_reconciliation.awaiting_release,
    { ledger: '120.00', control: '-50.00', difference: '170.00', verdict: 'mismatch' });
  assert.equal(half29.gross_reconciliation.verdict, 'mismatch');
});

test('DPC staging compares rows by key fields, not column order, and never prints amounts', () => {
  const expected = [
    { load_id: 'L', company_code: 'S001', currency: 'EUR', awaiting_release: '10.00', awaiting_verdict: 'reconciled' },
    { load_id: 'L', company_code: 'S002', currency: 'USD', awaiting_release: '20.00', awaiting_verdict: 'mismatch' },
  ];
  // HANA may return the same columns in another order; a JSON sort would swap these two rows and fail.
  const reordered = expected.map(({ load_id, awaiting_release, awaiting_verdict, company_code, currency }) => ({
    awaiting_verdict, currency, company_code, awaiting_release, load_id,
  }));
  assert.equal(compareRows(reordered, expected, ['awaiting_release'], ['company_code', 'currency']), null);
  const differing = reordered.map((row, index) => index === 0 ? { ...row, awaiting_release: '10.01' } : row);
  const problem = compareRows(differing, expected, ['awaiting_release'], ['company_code', 'currency']);
  assert.match(problem, /fields differ: awaiting_release \(1\)/);
  assert.doesNotMatch(problem, /10\.0|10\.01|20\.00/);
  assert.match(compareRows([], expected, ['awaiting_release'], ['company_code', 'currency']), /row count differs \(stored 0, calculated 2\)/);
  assert.match(compareRows([reordered[0], { ...reordered[0] }], expected, ['awaiting_release'], ['company_code', 'currency']), /duplicate stored row for S001\/EUR/);
  assert.match(compareRows([reordered[1], { ...reordered[1] }], expected, ['awaiting_release'], ['company_code', 'currency']), /duplicate stored row for S002\/USD/);
  assert.match(compareRows([reordered[0]], expected, ['awaiting_release'], ['company_code', 'currency']), /row count differs/);
});
