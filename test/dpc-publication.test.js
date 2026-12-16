import assert from 'node:assert/strict';
import test from 'node:test';
import cds from '@sap/cds';
import { loadSynthetic } from '../load/synthetic.ts';
import { buildDpc } from '../srv/core-dpc.ts';
import { publishDpc, stageDpc } from '../srv/dpc-publish.ts';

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
