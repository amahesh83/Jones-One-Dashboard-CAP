// F4 Received end to end on the shared blank-field pack (docs/blank-source-values.md §11.2 F4, §12 D1-D4):
// blank PO currency, no PO rate, history currency, the VGABE=2 invoice D3 ruling, negative-net lines, the
// pre-exclusion control reconciliation with its UNVALUED marker and last-good hold, and exactly-once
// DataNotes/RunProblems after a rebuild. Synthetic data only, UUID load/run ids.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import cds from '@sap/cds';
import { loadSynthetic } from '../load/synthetic.ts';
import { clearUnpublished } from '../load/rebuild.ts';
import { buildReceived, receivedTotals } from '../srv/core-received.ts';
import { poLedger } from '../srv/po-ledger.ts';
import { activeVersion, publishMeasure } from '../srv/publish.ts';
import { recordReceivedExceptions, stageReceived } from '../srv/received-publish.ts';

const model = await cds.load('db');
const { SELECT, INSERT, DELETE, UPDATE } = cds.ql;
const base = { source: 'synthetic', MANDT: '300' };
const receiptDefaults = {
  EBELP: '00010', ZEKKN: '00', VGABE: '1', GJAHR: '2026', BUZEI: '0001', SHKZG: 'S', BUDAT: '20260120',
  WAERS: 'BHD', WRBTR: '0.00', DMBTR: '0.00', HSWAE: 'JPY', BPMNG: '1.000', MENGE: '1.000',
};

async function emptyDb() {
  const db = await cds.deploy(model).to({ kind: 'sqlite', credentials: { url: ':memory:' } });
  db.model = cds.compile.for.nodejs(model);
  return db;
}

const insert = (db, load_id, table, rows) =>
  db.run(INSERT.into(table).entries(rows.map((row) => ({ ...base, load_id, ...row }))));

// The shared blank-fields pack as RAW, with the two in-test adjustments F4 needs (the pack itself is
// never edited):
// - EKPO 4500000026's planted blank NETWR is a STOP for the F7 slice; it is given a value so F4 can build.
// - the pack's own receipts are replaced when a test passes `receipts`: its EKBE only holds the control
//   PO and the HSWAE-mismatch PO, and a test needs exactly the receipts it is about.
async function loadPack(db, { receipts } = {}) {
  const load_id = await loadSynthetic(db, 'blank-fields');
  await db.run(UPDATE('jod.raw.EKPO').set({ NETWR: '100.00' }).where({ load_id, EBELN: '4500000026' }));
  if (receipts) {
    await db.run(DELETE.from('jod.raw.EKBE').where({ load_id }));
    if (receipts.length) {
      await db.run(INSERT.into('jod.raw.EKBE').entries(receipts.map((row) => ({ ...base, load_id, ...receiptDefaults, ...row }))));
    }
  }
  return load_id;
}

const total = (basis, currency, lines, amount, company_code = 'S001') =>
  ({ company_code, period: '2026-01', basis, currency, lines, total: amount });

test('a blank PO currency receipt is listed, never valued: UNVALUED marker, DataNote, no CORE row', async () => {
  const db = await emptyDb();
  const load_id = await loadPack(db, { receipts: [
    { EBELN: '4500000020', BELNR: '5000000040', BPMNG: '10.000' },
    { EBELN: '4500000020', EBELP: '00020', BELNR: '5000000043', BPMNG: '10.000' },
    { EBELN: '4500000021', BELNR: '5000000050', BPMNG: '2.000' },
  ] });
  const built = await buildReceived(db, load_id);
  assert.deepEqual(built.exceptions.map((e) => [e.code, e.document_key, e.receipt_key, e.amount_document]),
    [['blank_po_currency', '4500000021', '5000000050', undefined]]);
  const core = await db.run(SELECT.from('jod.core.ReceivedEvents').where({ load_id }));
  assert.equal(core.length, 2);
  assert.ok(!core.some((row) => row.receipt_key === '5000000050'), 'a blank-currency receipt is never valued');
  const notes = await db.run(SELECT.from('jod.core.DataNotes').where({ load_id }));
  assert.deepEqual(notes.map((n) => [n.reason, n.outcome, n.items, n.currency_document, n.amount_document]),
    [['blank_po_currency', 'LIST', 1, '', null]]);
  // The marker is exchanged on both sides, so the listed receipt's company/month still matches.
  const staged = await stageReceived(db, load_id,
    [total('DOCUMENT', 'BHD', 2, '15.000'), total('LOCAL', 'JPY', 2, '150')], { exceptions: built.exceptions });
  assert.deepEqual([staged.status, staged.problem], ['checked', '']);
  await publishMeasure(db, 'received', staged.version);
  assert.equal(await activeVersion(db, 'received'), staged.version);
});

test('a foreign PO with no rate lists its receipts: DOCUMENT is subtracted, LOCAL keeps its line-only money', async () => {
  const db = await emptyDb();
  const load_id = await loadPack(db, { receipts: [
    { EBELN: '4500000030', BELNR: '5000000060', BPMNG: '2.000' },
    { EBELN: '4500000030', BELNR: '5000000061', BPMNG: '3.000' },
  ] });
  // WKURS is a Decimal column, so a blank rate is seeded as null (sapBlank treats it as blank).
  await insert(db, load_id, 'jod.raw.EKKO', [{ EBELN: '4500000030', BUKRS: 'S001', BSTYP: 'F', WAERS: 'USD', BEDAT: '20260110', WKURS: null }]);
  await insert(db, load_id, 'jod.raw.EKPO', [{ EBELN: '4500000030', EBELP: '00010', NETWR: '100.00', NETPR: '10.00', PEINH: 1 }]);
  const built = await buildReceived(db, load_id);
  assert.deepEqual(built.exceptions.map((e) => [e.code, e.receipt_key, e.amount_document]),
    [['no_po_rate', '5000000060', '20.00'], ['no_po_rate', '5000000061', '30.00']]);
  assert.deepEqual(await db.run(SELECT.from('jod.core.ReceivedEvents').where({ load_id })), []);
  // Source pre-exclusion totals: the DOCUMENT group is subtracted to nothing, the LOCAL lines leave
  // but their money is never fabricated away, so the version is held.
  const staged = await stageReceived(db, load_id,
    [total('DOCUMENT', 'USD', 2, '50.00'), total('LOCAL', 'JPY', 2, '300')], { exceptions: built.exceptions });
  assert.equal(staged.status, 'failed');
  assert.match(staged.problem, /Control totals differ: S001 2026-01 LOCAL JPY/);
  assert.doesNotMatch(staged.problem, /DOCUMENT USD/, 'the DOCUMENT group reconciled');
  assert.equal(await activeVersion(db, 'received'), null);
});

test('a VGABE=2 invoice in another currency does not drop the line: its good VGABE=1 receipt still counts (D3)', async () => {
  const db = await emptyDb();
  const load_id = await loadPack(db, { receipts: [
    { EBELN: '4500000020', BELNR: '5000000040', BPMNG: '10.000' },
    { EBELN: '4500000020', BELNR: '5000000070', BUZEI: '0002', VGABE: '2', WAERS: 'EUR', BPMNG: '0.000' },
  ] });
  const ledger = await poLedger(db, load_id);
  assert.deepEqual(ledger.excluded.filter((line) => line.document_key === '4500000020').map((line) => [line.line_key, line.reason]),
    [['00010', 'history currency']], 'the ledger lists the line for its invoice history currency');
  const built = await buildReceived(db, load_id);
  assert.deepEqual(built.exceptions, [], 'the good receipt is not listed for the invoice currency');
  const core = await db.run(SELECT.from('jod.core.ReceivedEvents').where({ load_id }));
  assert.deepEqual(core.map((row) => row.receipt_key), ['5000000040'], 'the good VGABE=1 receipt is still valued');
});

test('a receipt on a negative-net PO line still counts: Received values from NETPR x BPMNG, never the line net', async () => {
  const db = await emptyDb();
  const load_id = await loadPack(db, { receipts: [
    { EBELN: '4500000020', EBELP: '00030', BELNR: '5000000080', BPMNG: '1.000' },
  ] });
  await insert(db, load_id, 'jod.raw.EKPO', [{ EBELN: '4500000020', EBELP: '00030', NETWR: '-100.00', NETPR: '10.00', PEINH: 1 }]);
  const ledger = await poLedger(db, load_id);
  assert.deepEqual(ledger.excluded.filter((line) => line.line_key === '00030').map((line) => line.reason), ['negative net']);
  const built = await buildReceived(db, load_id);
  assert.deepEqual(built.exceptions, []);
  const core = await db.run(SELECT.from('jod.core.ReceivedEvents').where({ load_id }));
  assert.deepEqual(core.map((row) => [row.receipt_key, row.amount_document, row.amount_local]),
    [['5000000080', '1.000000', '10.000000']]);
});

test('a company and month whose receipts are all listed stays publishable through the UNVALUED marker', async () => {
  const db = await emptyDb();
  const now = new Date().toISOString();
  const publishLoad = async (load_id, controls) => {
    const built = await buildReceived(db, load_id);
    const staged = await stageReceived(db, load_id, controls, { exceptions: built.exceptions });
    assert.deepEqual([staged.status, staged.problem], ['checked', '']);
    await publishMeasure(db, 'received', staged.version);
    return staged.version;
  };
  // First load: a valued receipt in S002/2026-01, published, so that company/month is live.
  const first = randomUUID();
  await db.run(INSERT.into('jod.raw.Loads').entries({ load_id: first, source: 'synthetic', client: '300', loaded_at: now }));
  await insert(db, first, 'jod.raw.T001', [{ BUKRS: 'S002', WAERS: 'BHD', BUTXT: 'Synthetic' }]);
  await insert(db, first, 'jod.raw.TCURX', [{ CURRKEY: 'BHD', CURRDEC: 3 }]);
  await db.run(INSERT.into('jod.load.LoadLog').entries({
    load_id: first, table_name: 'TCURX', started_at: now, finished_at: now, seconds: 0, slices: 1,
    retries: 0, source_rows: 1, loaded_rows: 1, trimmed_rows: 0, status: 'ok', note: 'synthetic load', complete: true,
  }));
  await insert(db, first, 'jod.raw.EKKO', [{ EBELN: '4500000040', BUKRS: 'S002', BSTYP: 'F', WAERS: 'BHD', BEDAT: '20260110', WKURS: '10.00000' }]);
  await insert(db, first, 'jod.raw.EKPO', [{ EBELN: '4500000040', EBELP: '00010', NETWR: '100.00', NETPR: '10.00', PEINH: 1 }]);
  await insert(db, first, 'jod.raw.EKBE', [{ ...receiptDefaults, EBELN: '4500000040', BELNR: '5000000090', BUDAT: '20260115', HSWAE: 'BHD', BPMNG: '10.000' }]);
  assert.equal(await publishLoad(first, [total('DOCUMENT', 'BHD', 1, '10.000', 'S002'), total('LOCAL', 'BHD', 1, '10.000', 'S002')]), 1);

  // Second load: the S002 receipt is now listed (blank PO currency), the pack's S001 receipt still counted.
  const second = await loadPack(db, { receipts: [{ EBELN: '4500000020', BELNR: '5000000040', BPMNG: '10.000' }] });
  await insert(db, second, 'jod.raw.EKKO', [{ EBELN: '4500000040', BUKRS: 'S002', BSTYP: 'F', WAERS: '', BEDAT: '20260110', WKURS: '10.00000' }]);
  await insert(db, second, 'jod.raw.EKPO', [{ EBELN: '4500000040', EBELP: '00010', NETWR: '100.00', NETPR: '10.00', PEINH: 1 }]);
  await insert(db, second, 'jod.raw.EKBE', [{ ...receiptDefaults, EBELN: '4500000040', BELNR: '5000000091', BUDAT: '20260120', HSWAE: 'BHD', BPMNG: '1.000' }]);
  const version = await publishLoad(second, [total('DOCUMENT', 'BHD', 1, '10.000'), total('LOCAL', 'JPY', 1, '100')]);
  assert.equal(version, 2, 'the publish guard did not drop the all-listed company/month');
  const groups = await db.run(SELECT.from('jod.mart.ControlTotals').where({ measure: 'received', version }));
  assert.ok(groups.some((g) => g.company_code === 'S002' && g.period === '2026-01'
    && g.basis === 'UNVALUED' && g.currency === 'XXX' && g.lines === 1), 'the marker is the S002 group');
});

test('a repeated source control group refuses the stage: no version is written, nothing publishes', async () => {
  const db = await emptyDb();
  const load_id = await loadPack(db, { receipts: [{ EBELN: '4500000020', BELNR: '5000000040', BPMNG: '10.000' }] });
  await buildReceived(db, load_id);
  const actual = receivedTotals(await db.run(SELECT.from('jod.core.ReceivedEvents').where({ load_id })));
  await assert.rejects(stageReceived(db, load_id, [actual[0], actual[0]]),
    /refused: the source repeats control group/);
  assert.deepEqual(await db.run(SELECT.from('jod.mart.Versions').where({ measure: 'received' })), [], 'nothing staged');
  assert.equal(await activeVersion(db, 'received'), null);
});

test('a source control group that arrived at zero fails the stage instead of being removed', async () => {
  const db = await emptyDb();
  const load_id = await loadPack(db, { receipts: [{ EBELN: '4500000020', BELNR: '5000000040', BPMNG: '10.000' }] });
  await buildReceived(db, load_id);
  const actual = receivedTotals(await db.run(SELECT.from('jod.core.ReceivedEvents').where({ load_id })));
  const staged = await stageReceived(db, load_id, [...actual.map((row) => ({ ...row })), total('DOCUMENT', 'EUR', 0, '0')]);
  assert.equal(staged.status, 'failed');
  assert.match(staged.problem, /Control totals differ: S001 2026-01 DOCUMENT EUR/);
  await assert.rejects(publishMeasure(db, 'received', staged.version), /Only a checked version can go live/);
  assert.equal(await activeVersion(db, 'received'), null);
});

test('a control group emptied by listed-receipt subtraction is removed, so the version checks and publishes', async () => {
  const db = await emptyDb();
  const load_id = await loadPack(db, { receipts: [
    { EBELN: '4500000020', BELNR: '5000000040', BPMNG: '10.000' },
    { EBELN: '4500000030', BELNR: '5000000060', BPMNG: '2.000' },
  ] });
  await insert(db, load_id, 'jod.raw.EKKO', [{ EBELN: '4500000030', BUKRS: 'S001', BSTYP: 'F', WAERS: 'USD', BEDAT: '20260110', WKURS: null }]);
  await insert(db, load_id, 'jod.raw.EKPO', [{ EBELN: '4500000030', EBELP: '00010', NETWR: '100.00', NETPR: '10.00', PEINH: 1 }]);
  const built = await buildReceived(db, load_id);
  const listed = built.exceptions.find((e) => e.code === 'no_po_rate');
  assert.ok(listed, 'the foreign receipt with no rate is listed');
  const actual = receivedTotals(await db.run(SELECT.from('jod.core.ReceivedEvents').where({ load_id })));
  // The source holds every receipt: one extra LOCAL line for the listed receipt (its local money is
  // never subtracted), and its DOCUMENT group is exactly what the subtraction empties.
  const controls = actual.map((row) => ({ ...row }))
    .map((row) => (row.basis === 'LOCAL' && row.currency === listed.currency_local ? { ...row, lines: row.lines + 1 } : row))
    .concat([{
      company_code: listed.company_code, period: listed.posting_date.slice(0, 7), basis: 'DOCUMENT',
      currency: listed.currency_document, lines: 1, total: listed.amount_document,
    }]);
  const staged = await stageReceived(db, load_id, controls, { exceptions: built.exceptions });
  assert.deepEqual([staged.status, staged.problem], ['checked', '']);
  await publishMeasure(db, 'received', staged.version);
  assert.equal(await activeVersion(db, 'received'), staged.version);
});

test('a malformed pricing input is a named STOP that leaves no partial CORE or DataNotes', async () => {
  const db = await emptyDb();
  const load_id = await loadPack(db, { receipts: [
    { EBELN: '4500000020', BELNR: '5000000040', BPMNG: '10.000' },
    { EBELN: '4500000020', EBELP: '00020', BELNR: '5000000043', BPMNG: '10.000' },
  ] });
  await db.run(UPDATE('jod.raw.EKPO').set({ PEINH: 0 }).where({ load_id, EBELN: '4500000020', EBELP: '00010' }));
  await assert.rejects(buildReceived(db, load_id), /Received input rejected: positive PEINH price unit required/);
  assert.deepEqual(await db.run(SELECT.from('jod.core.ReceivedEvents').where({ load_id })), [], 'no partial CORE');
  assert.deepEqual(await db.run(SELECT.from('jod.core.DataNotes').where({ load_id })), [], 'no partial DataNotes');
});

// STOP hardening from review: each validation STOP on the Received path is atomic at the Received
// level too, leaving no CORE row and no DataNote. An ambiguous TCURF is not here: the RAW key includes
// GDATU, so a duplicate rate date cannot be seeded through the loader (the build's check stays).
for (const [label, patch, pattern] of [
  // F7: each of these is now a named STOP (code checked, not the old bare sentence).
  ['a blank NETWR', async (db, load_id) => db.run(UPDATE('jod.raw.EKPO').set({ NETWR: null }).where({ load_id, EBELN: '4500000020', EBELP: '00010' })),
    (error) => error.code === 'blank_amount_text' && error.records[0].table_name === 'EKPO' && error.records[0].field_name === 'NETWR'],
  ['a malformed SHKZG', async (db, load_id) => db.run(UPDATE('jod.raw.EKBE').set({ SHKZG: 'X' }).where({ load_id, EBELN: '4500000020', BELNR: '5000000040' })),
    (error) => error.code === 'unknown_code' && error.records[0].field_name === 'SHKZG' && error.records[0].value === 'X'],
  ['a company missing from T001', async (db, load_id) => db.run(DELETE.from('jod.raw.T001').where({ load_id })),
    (error) => error.code === 'company_currency_missing' && error.records[0].table_name === 'T001' && error.records[0].field_name === 'WAERS'],
  ['an incomplete TCURX extract', async (db, load_id) => {
    await db.run(DELETE.from('jod.raw.TCURX').where({ load_id, CURRKEY: 'BHD' }));
    await db.run(UPDATE('jod.load.LoadLog').set({ status: 'error' }).where({ load_id, table_name: 'TCURX' }));
  }, (error) => error.code === 'reference_table_incomplete' && error.records[0].table_name === 'TCURX'],
]) {
  test(`a Received STOP on ${label} leaves no partial CORE or DataNotes`, async () => {
    const db = await emptyDb();
    const load_id = await loadPack(db, { receipts: [{ EBELN: '4500000020', BELNR: '5000000040', BPMNG: '10.000' }] });
    await patch(db, load_id);
    await assert.rejects(buildReceived(db, load_id), pattern);
    assert.deepEqual(await db.run(SELECT.from('jod.core.ReceivedEvents').where({ load_id })), [], 'no partial CORE');
    assert.deepEqual(await db.run(SELECT.from('jod.core.DataNotes').where({ load_id })), [], 'no partial DataNotes');
  });
}

test('a listed history-currency receipt is valued on the LOCAL basis, so the pre-exclusion control reconciles and publishes', async () => {
  const db = await emptyDb();
  const first = await loadPack(db, { receipts: [{ EBELN: '4500000020', BELNR: '5000000040', BPMNG: '10.000' }] });
  const goodBuilt = await buildReceived(db, first);
  assert.deepEqual(goodBuilt.exceptions, []);
  const good = await stageReceived(db, first, [total('DOCUMENT', 'BHD', 1, '10.000'), total('LOCAL', 'JPY', 1, '100')]);
  assert.equal(good.status, 'checked');
  await publishMeasure(db, 'received', good.version);

  const second = await loadPack(db, { receipts: [
    { EBELN: '4500000020', BELNR: '5000000040', BPMNG: '10.000' },
    { EBELN: '4500000027', BELNR: '5000000041', HSWAE: '', BPMNG: '10.000' },
  ] });
  const built = await buildReceived(db, second);
  assert.deepEqual(built.exceptions.map((e) => [e.code, e.amount_document, e.amount_local]),
    [['history_currency_mismatch', '10.000', '100']]);
  // Source pre-exclusion: both receipts, so its LOCAL total holds the listed receipt's local leg (100)
  // as well as the counted one (100). Subtracting both legs reconciles and the new version publishes.
  const staged = await stageReceived(db, second,
    [total('DOCUMENT', 'BHD', 2, '20.000'), total('LOCAL', 'JPY', 2, '200')], { exceptions: built.exceptions });
  assert.deepEqual([staged.status, staged.problem], ['checked', '']);
  await publishMeasure(db, 'received', staged.version);
  assert.equal(await activeVersion(db, 'received'), staged.version);
});

// Handover §4 P1.2/P1.5: the control is re-aggregated at company/month/basis/currency only AFTER the
// app's effective category selection. A control that mixes a non-selected category must not leak.
test('a control that mixes a non-selected PO category fails against the PO-only build', async () => {
  const receipts = [{ EBELN: '4500000020', BELNR: '5000000040', BPMNG: '10.000' }];
  const addContract = async (db, load_id) => {
    await insert(db, load_id, 'jod.raw.EKKO', [{ EBELN: '4500000050', BUKRS: 'S001', BSTYP: 'K', WAERS: 'BHD', BEDAT: '20260110', WKURS: '10.00000' }]);
    await insert(db, load_id, 'jod.raw.EKPO', [{ EBELN: '4500000050', EBELP: '00010', NETWR: '100.00', NETPR: '10.00', PEINH: 1 }]);
    await insert(db, load_id, 'jod.raw.EKBE', [{ ...receiptDefaults, EBELN: '4500000050', BELNR: '5000000100', BPMNG: '10.000' }]);
  };
  const totals = async (db, load_id) => receivedTotals(await db.run(SELECT.from('jod.core.ReceivedEvents').where({ load_id })));

  // A K-inclusive build produces exactly the mixed numbers: if categories were silently mixed, the
  // PO-only stage below would match.
  const mixedDb = await emptyDb();
  const mixedLoad = await loadPack(mixedDb, { receipts });
  await addContract(mixedDb, mixedLoad);
  await buildReceived(mixedDb, mixedLoad, ['F', 'K']);
  const mixed = await totals(mixedDb, mixedLoad);
  assert.deepEqual(mixed.map((row) => [row.company_code, row.period, row.basis, row.currency, row.lines]), [
    ['S001', '2026-01', 'DOCUMENT', 'BHD', 2], ['S001', '2026-01', 'LOCAL', 'JPY', 2],
  ], 'the mixed aggregate is what a category-mixing build would count');

  const db = await emptyDb();
  const load_id = await loadPack(db, { receipts });
  await addContract(db, load_id);
  const built = await buildReceived(db, load_id); // default ['F']: the PO category only
  assert.deepEqual(built.exceptions, []);
  assert.deepEqual((await db.run(SELECT.from('jod.core.ReceivedEvents').where({ load_id }))).map((row) => row.receipt_key),
    ['5000000040'], 'the contract receipt is out of the PO-only build');
  const staged = await stageReceived(db, load_id, mixed, { exceptions: built.exceptions });
  assert.equal(staged.status, 'failed');
  assert.match(staged.problem, /Control totals differ: S001 2026-01 DOCUMENT BHD/);
  assert.match(staged.problem, /S001 2026-01 LOCAL JPY/);
  assert.equal(await activeVersion(db, 'received'), null);
});

// Handover §4 P1.4/P1.5: a listed receipt whose excluded LOCAL contribution is exactly zero leaves no
// residual, so the pre-exclusion control reconciles and the version publishes.
test('a pre-exclusion control with a listed zero-local receipt reconciles and publishes', async () => {
  const db = await emptyDb();
  const load_id = await loadPack(db, { receipts: [
    { EBELN: '4500000020', BELNR: '5000000040', BPMNG: '10.000' },
    { EBELN: '4500000027', BELNR: '5000000041', HSWAE: '', BPMNG: '0.000' },
  ] });
  const built = await buildReceived(db, load_id);
  assert.deepEqual(built.exceptions.map((e) => [e.code, e.receipt_key, e.amount_document]),
    [['history_currency_mismatch', '5000000041', '0']]);
  // Source pre-exclusion: both receipts. The listed receipt's legs are zero, so one line leaves each
  // basis and no money: the result equals the counted rows.
  const staged = await stageReceived(db, load_id,
    [total('DOCUMENT', 'BHD', 2, '10.000'), total('LOCAL', 'JPY', 2, '100')], { exceptions: built.exceptions });
  assert.deepEqual([staged.status, staged.problem], ['checked', '']);
  await publishMeasure(db, 'received', staged.version);
  assert.equal(await activeVersion(db, 'received'), staged.version);
});

// Issue #58 shape on synthetic data (invented company/PO/receipt keys, no real documents): 7
// pre-exclusion receipts for DOCUMENT GBP / LOCAL SAR: 5 listed history-currency receipts and 2
// counted. The five listed receipts are subtracted once each, including their local leg valued by
// the same PO rate/TCURF rule; an unexplained DOCUMENT money residual is not hidden and holds the stage.
test('issue #58 shape: 5 listed of 7 receipts subtract once; DOCUMENT and LOCAL reconcile exactly', async () => {
  const db = await emptyDb();
  const load_id = await loadPack(db, { receipts: [
    { EBELN: '4900000058', EBELP: '00030', BELNR: '5100000001', BUZEI: '0003', HSWAE: 'GBP', BPMNG: '1.000' },
    { EBELN: '4900000058', EBELP: '00030', BELNR: '5100000002', BUZEI: '0001', HSWAE: 'GBP', BPMNG: '2.000' },
    { EBELN: '4900000058', EBELP: '00030', BELNR: '5100000003', BUZEI: '0002', HSWAE: 'GBP', BPMNG: '3.000' },
    { EBELN: '4900000058', EBELP: '00030', BELNR: '5100000004', BUZEI: '0004', HSWAE: 'GBP', BPMNG: '4.000' },
    { EBELN: '4900000058', EBELP: '00030', BELNR: '5100000005', BUZEI: '0005', HSWAE: 'GBP', BPMNG: '5.000' },
    { EBELN: '4900000058', EBELP: '00030', BELNR: '5100000006', BUZEI: '0006', HSWAE: 'SAR', BPMNG: '0.500' },
    { EBELN: '4900000058', EBELP: '00030', BELNR: '5100000007', BUZEI: '0007', HSWAE: 'SAR', BPMNG: '0.250' },
  ] });
  await insert(db, load_id, 'jod.raw.T001', [{ BUKRS: 'Z001', WAERS: 'SAR', BUTXT: 'Synthetic Z001' }]);
  await insert(db, load_id, 'jod.raw.EKKO', [{
    EBELN: '4900000058', BUKRS: 'Z001', BSTYP: 'F', WAERS: 'GBP', BEDAT: '20260110', WKURS: '10.00000',
  }]);
  await insert(db, load_id, 'jod.raw.EKPO', [{
    EBELN: '4900000058', EBELP: '00030', NETWR: '155.00', NETPR: '10.00', PEINH: 1,
  }]);
  await insert(db, load_id, 'jod.raw.TCURF', [{
    KURST: 'M', FCURR: 'GBP', TCURR: 'SAR', GDATU: '79739889', FFACT: 1, TFACT: 1,
  }]);
  const built = await buildReceived(db, load_id);
  assert.equal(built.exceptions.length, 5);
  assert.ok(built.exceptions.every((e) => e.code === 'history_currency_mismatch' && e.currency_document === 'GBP'
    && e.currency_local === 'SAR' && e.company_code === 'Z001' && e.line_key === '00030'), JSON.stringify(built.exceptions));
  const core = await db.run(SELECT.from('jod.core.ReceivedEvents').where({ load_id }));
  assert.equal(core.length, 2);

  // Source pre-exclusion totals: all 7 receipts. DOCUMENT = 5 listed documents (150.00) + counted (7.50);
  // LOCAL = listed local legs (1500.00) + counted (75.00), valued by the same PO rate/TCURF rule.
  const source = [
    total('DOCUMENT', 'GBP', 7, '157.50', 'Z001'),
    total('LOCAL', 'SAR', 7, '1575.00', 'Z001'),
  ].map((row) => ({ ...row, period: '2026-01' }));
  const staged = await stageReceived(db, load_id, source, { exceptions: built.exceptions });
  assert.deepEqual([staged.status, staged.problem], ['checked', ''],
    'the five listed DOCUMENT and LOCAL legs are subtracted once each');
  await publishMeasure(db, 'received', staged.version);
  assert.equal(await activeVersion(db, 'received'), staged.version);

  // An unexplained DOCUMENT source residual (the issue #58 money mismatch) is not hidden: the DOCUMENT
  // group is named and the stage holds, while the LOCAL basis reconciles with its listed local leg.
  const db2 = await emptyDb();
  const load2 = await loadPack(db2, { receipts: [
    { EBELN: '4900000058', EBELP: '00030', BELNR: '5100000001', BUZEI: '0003', HSWAE: 'GBP', BPMNG: '1.000' },
    { EBELN: '4900000058', EBELP: '00030', BELNR: '5100000006', BUZEI: '0006', HSWAE: 'SAR', BPMNG: '0.500' },
  ] });
  await insert(db2, load2, 'jod.raw.T001', [{ BUKRS: 'Z001', WAERS: 'SAR', BUTXT: 'Synthetic Z001' }]);
  await insert(db2, load2, 'jod.raw.EKKO', [{
    EBELN: '4900000058', BUKRS: 'Z001', BSTYP: 'F', WAERS: 'GBP', BEDAT: '20260110', WKURS: '10.00000',
  }]);
  await insert(db2, load2, 'jod.raw.EKPO', [{
    EBELN: '4900000058', EBELP: '00030', NETWR: '15.00', NETPR: '10.00', PEINH: 1,
  }]);
  await insert(db2, load2, 'jod.raw.TCURF', [{
    KURST: 'M', FCURR: 'GBP', TCURR: 'SAR', GDATU: '79739889', FFACT: 1, TFACT: 1,
  }]);
  const built2 = await buildReceived(db2, load2);
  assert.equal(built2.exceptions.length, 1);
  // Source DOCUMENT is 0.01 above the app valuation of the two receipts: after subtracting the listed
  // document amount the expected DOCUMENT money still differs from the counted rows.
  const held = await stageReceived(db2, load2, [
    { ...total('DOCUMENT', 'GBP', 2, '15.01', 'Z001'), period: '2026-01' },
    { ...total('LOCAL', 'SAR', 2, '150.00', 'Z001'), period: '2026-01' },
  ], { exceptions: built2.exceptions });
  assert.equal(held.status, 'failed');
  assert.match(held.problem, /Control totals differ: .*DOCUMENT GBP/);
  assert.doesNotMatch(held.problem, /LOCAL SAR/, 'the LOCAL basis reconciled');
  assert.equal(await activeVersion(db2, 'received'), null);
});

// Handover §4 P1.4-P1.5: the listed receipt's LOCAL leg is subtracted when valued, so a source LOCAL
// total that does not include that leg leaves a residual, the stage holds, and the last-good stays live.
test('a source LOCAL total missing the listed local leg holds the stage and keeps the active version', async () => {
  const db = await emptyDb();
  const first = await loadPack(db, { receipts: [{ EBELN: '4500000020', BELNR: '5000000040', BPMNG: '10.000' }] });
  const goodBuilt = await buildReceived(db, first);
  assert.deepEqual(goodBuilt.exceptions, []);
  const good = await stageReceived(db, first,
    [total('DOCUMENT', 'BHD', 1, '10.000'), total('LOCAL', 'JPY', 1, '100')], { exceptions: goodBuilt.exceptions });
  assert.deepEqual([good.status, good.problem], ['checked', '']);
  await publishMeasure(db, 'received', good.version);

  const second = await loadPack(db, { receipts: [
    { EBELN: '4500000020', BELNR: '5000000040', BPMNG: '10.000' },
    { EBELN: '4500000027', BELNR: '5000000041', HSWAE: '', BPMNG: '5.000' },
  ] });
  const built = await buildReceived(db, second);
  assert.deepEqual(built.exceptions.map((e) => [e.code, e.amount_document, e.amount_local]),
    [['history_currency_mismatch', '5.000', '50']]);
  // The DOCUMENT source holds both documents (10 + 5) and reconciles; the LOCAL source holds only the
  // counted 100, so subtracting the listed local leg (50) leaves a residual and the stage fails.
  const held = await stageReceived(db, second,
    [total('DOCUMENT', 'BHD', 2, '15.000'), total('LOCAL', 'JPY', 2, '100')], { exceptions: built.exceptions });
  assert.equal(held.status, 'failed');
  assert.match(held.problem, /Control totals differ: S001 2026-01 LOCAL JPY/);
  assert.doesNotMatch(held.problem, /DOCUMENT BHD/, 'the DOCUMENT group reconciled');
  assert.equal(await activeVersion(db, 'received'), good.version, 'the last good version stays live');
});

test('a rebuild writes DataNotes once and a re-recorded run keeps one RunProblems row per code', async () => {
  const db = await emptyDb();
  const load_id = await loadPack(db, { receipts: [
    { EBELN: '4500000021', BELNR: '5000000050', BPMNG: '2.000' },
    { EBELN: '4500000027', BELNR: '5000000041', HSWAE: 'BHD', BPMNG: '10.000' },
  ] });
  const run_id = randomUUID();
  const notes = () => db.run(SELECT.from('jod.core.DataNotes').where({ load_id, measure: 'received' }));
  const problems = async () => (await db.run(SELECT.from('jod.load.RunProblems').where({ run_id }).orderBy('seq'))).map((p) => p.code);

  const first = await buildReceived(db, load_id);
  assert.deepEqual(first.exceptions.map((e) => e.code), ['blank_po_currency', 'history_currency_mismatch']);
  assert.equal((await notes()).length, 2);
  await recordReceivedExceptions(db, run_id, first.exceptions);
  assert.deepEqual(await problems(), ['blank_po_currency', 'history_currency_mismatch']);
  await recordReceivedExceptions(db, run_id, first.exceptions);
  assert.deepEqual(await problems(), ['blank_po_currency', 'history_currency_mismatch'], 're-recording replaces, never doubles');

  assert.equal((await clearUnpublished(db, load_id, 'received')).cleared, true);
  assert.equal((await notes()).length, 0, 'a rebuild starts from no DataNotes');
  const again = await buildReceived(db, load_id);
  assert.deepEqual(again.exceptions.map((e) => e.code), ['blank_po_currency', 'history_currency_mismatch']);
  assert.equal((await notes()).length, 2, 'the rebuild writes each note once');
  await recordReceivedExceptions(db, run_id, again.exceptions);
  assert.deepEqual(await problems(), ['blank_po_currency', 'history_currency_mismatch'], 'still one per code for the run');
});
