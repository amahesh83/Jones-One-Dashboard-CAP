// F7 named STOPs end to end on synthetic RAW loads (docs/blank-source-values.md §3 STOP row, §9
// DQ-9/12/13/16/17/18/21, §11.2 F7, §12): every caller family refuses a bad value with the same
// named RunProblem instead of a technical sentence, keeps the raw value in its record (never in the
// message or the summary), caps offender lists at 20 named records plus one aggregate, and splits a
// TCURX failure into `reference_table_incomplete` (extract not known complete) and `malformed_value`
// (unusable CURRDEC). Synthetic data only. Assertions check the problem's code and record fields,
// never the catalogue's sentence text.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import cds from '@sap/cds';
import { loadSynthetic } from '../load/synthetic.ts';
import { poLedger } from '../srv/po-ledger.ts';
import { buildReceived } from '../srv/core-received.ts';
import { buildPaid } from '../srv/core-paid.ts';
import { buildInvoiced } from '../srv/core-invoiced.ts';
import { buildDpc } from '../srv/core-dpc.ts';
import { buildAllocationFromLoad } from '../srv/core-allocation.ts';
import { buildCommitted } from '../srv/core-committed.ts';
import { persistMeasureExceptions } from '../srv/measure-exceptions.ts';
import { ambiguousTcurfRecord, stopped } from '../srv/problem-values.ts';
import { RunProblem, problemSummary } from '../srv/run-problems.ts';

const model = await cds.load(['db', 'srv']);
const { INSERT, UPDATE, SELECT } = cds.ql;
const base = { source: 'synthetic', MANDT: '300' };

async function database(t) {
  const db = await cds.deploy(model).to({ kind: 'sqlite', credentials: { url: ':memory:' } });
  db.model = cds.compile.for.nodejs(model);
  t.after(() => db.disconnect());
  return db;
}

/** Loads a scenario into a fresh database, with the optional LoadHeader window year. */
async function scenario(t, name, options = {}) {
  const db = await database(t);
  const load_id = await loadSynthetic(db, name, undefined, options);
  return { db, load_id };
}

const insert = (db, load_id, table, row) => db.run(INSERT.into(`jod.raw.${table}`).entries({ ...base, load_id, ...row }));

/** Runs `promise` expecting a RunProblem and returns it; fails when it resolves or throws something else. */
async function problemOf(promise) {
  try {
    await promise;
  } catch (error) {
    assert.ok(error instanceof RunProblem, `expected a RunProblem, got ${error?.name}: ${error?.message}`);
    return error;
  }
  return assert.fail('expected a RunProblem');
}

/** One offender record with the given fields, and no aggregate count (a single record is never capped). */
function oneRecord(problem, expected) {
  assert.equal(problem.outcome, 'STOP');
  assert.equal(problem.records.length, 1);
  const [record] = problem.records;
  for (const [field, value] of Object.entries(expected)) assert.equal(record[field], value, field);
  assert.equal(record.count, undefined, 'a single offender carries no aggregate count');
  return record;
}

// The DPC build needs the source coverage of the scenario and its windows (dpc-publication.test.js).
const dpcInputs = {
  source_counts: [{ company_code: 'S003', chain_rows: 2, document_rows: 8, segment_rows: 16 }],
  windows: {
    period: { from: '2025-01-01', through: '2025-01-31' },
    running_total: { from: '2025-01-01', through: '2025-01-31' },
  },
};

// --- Blank amounts, one caller family each ------------------------------------------------

test('po-ledger: a blank EKPO net is blank_amount_text naming EKPO/NETWR, company and keys', async (t) => {
  const { db, load_id } = await scenario(t, 'purchasing');
  await db.run(UPDATE('jod.raw.EKPO').set({ NETWR: null })
    .where({ load_id, MANDT: '300', EBELN: '4500000001', EBELP: '00010' }));
  const problem = await problemOf(poLedger(db, load_id, '2026'));
  assert.equal(problem.code, 'blank_amount_text');
  oneRecord(problem, {
    company_code: 'S001', table_name: 'EKPO', field_name: 'NETWR', document: '4500000001', item: '00010',
    currency_document: 'BHD', value: 'blank', amount_document: undefined,
  });
});

test('po-ledger: a blank EKBE invoice amount is blank_amount_text naming EKBE/WRBTR', async (t) => {
  const { db, load_id } = await scenario(t, 'purchasing');
  await insert(db, load_id, 'TCURF', { KURST: 'M', FCURR: 'BHD', TCURR: 'JPY', GDATU: '79739898', FFACT: 1, TFACT: 1 });
  await db.run(UPDATE('jod.raw.EKBE').set({ WRBTR: null })
    .where({ load_id, MANDT: '300', EBELN: '4500000001', BELNR: '5100000101', VGABE: '2' }));
  const problem = await problemOf(poLedger(db, load_id, '2026'));
  assert.equal(problem.code, 'blank_amount_text');
  oneRecord(problem, {
    company_code: 'S001', table_name: 'EKBE', field_name: 'WRBTR', document: '4500000001', item: '00010',
    currency_document: 'BHD', value: 'blank',
  });
});

test('core-received: a blank EKPO net price is blank_amount_text naming EKPO/NETPR', async (t) => {
  const { db, load_id } = await scenario(t, 'purchasing');
  await insert(db, load_id, 'TCURF', { KURST: 'M', FCURR: 'BHD', TCURR: 'JPY', GDATU: '79739898', FFACT: 1, TFACT: 1 });
  // A negative net lists the line in the ledger before it parses NETPR, so the STOP below is
  // Received's own check (the ledger alone must not throw for this load).
  await db.run(UPDATE('jod.raw.EKPO').set({ NETWR: '-100', NETPR: null })
    .where({ load_id, MANDT: '300', EBELN: '4500000001', EBELP: '00010' }));
  const ledger = await poLedger(db, load_id);
  assert.deepEqual(ledger.excluded.filter((row) => row.document_key === '4500000001' && row.line_key === '00010')
    .map((row) => row.reason), ['negative net']);
  const problem = await problemOf(buildReceived(db, load_id));
  assert.equal(problem.code, 'blank_amount_text');
  oneRecord(problem, {
    company_code: 'S001', table_name: 'EKPO', field_name: 'NETPR', document: '4500000001', item: '00010',
    currency_document: 'BHD', value: 'blank',
  });
});

test('core-paid: a blank BSIK/BSAK amount is blank_amount_text naming the vendor table and field', async (t) => {
  const { db, load_id } = await scenario(t, 'paid');
  await db.run(UPDATE('jod.raw.BSAK').set({ WRBTR: null })
    .where({ load_id, MANDT: '300', BUKRS: 'S001', BELNR: '1500000001', BUZEI: '001' }));
  const problem = await problemOf(buildPaid(db, load_id));
  assert.equal(problem.code, 'blank_amount_text');
  oneRecord(problem, {
    company_code: 'S001', table_name: 'BSIK/BSAK', field_name: 'WRBTR', document: '1500000001', item: '001',
    currency_document: 'BHD', value: 'blank',
  });
});

test('core-dpc: a blank selected segment amount stops; a parked segment amount is never parsed', async (t) => {
  const { db, load_id } = await scenario(t, 'down-payments');
  await db.run(UPDATE('jod.raw.SAPPCE_TDPC21').set({ AMT_DOCCUR_NET: null }).where({
    load_id, MANDT: '300', BUKRS: 'S003', DPCNR: '10', DCPNR: '0000000001', DPNRS: '0001',
  }));
  const problem = await problemOf(buildDpc(db, load_id, { ...dpcInputs, fi_controls: [] }));
  assert.equal(problem.code, 'blank_amount_text');
  oneRecord(problem, {
    company_code: 'S003', table_name: 'SAPPCE_TDPC21', field_name: 'AMT_DOCCUR_NET',
    document: '0000000001', item: '0001', currency_document: 'EUR', value: 'blank',
  });

  // Status 2 is parked: excluded before any parse (§12 D1), so the same blank does not stop a build.
  const parked = await scenario(t, 'down-payments');
  await parked.db.run(UPDATE('jod.raw.SAPPCE_TDPC21').set({ AMT_DOCCUR_NET: null }).where({
    load_id: parked.load_id, MANDT: '300', BUKRS: 'S003', DPCNR: '11', DCPNR: '0000000005',
  }));
  const built = await buildDpc(parked.db, parked.load_id, { ...dpcInputs, fi_controls: [] });
  assert.ok(Array.isArray(built.groups), 'the parked blank is skipped, not refused');
});

test('core-dpc: a blank gross on an eligible K or J segment is a named STOP naming SAPPCE_TDPC21/AMT_DOCCUR_GROSS', async (t) => {
  for (const [label, where] of [
    ['K', { DPCNR: '10', DCPNR: '0000000001', DPNRS: '0002' }],
    ['J', { DPCNR: '10', DCPNR: '0000000002', DPNRS: '0003' }],
  ]) {
    const { db, load_id } = await scenario(t, 'down-payments');
    await db.run(UPDATE('jod.raw.SAPPCE_TDPC21').set({ AMT_DOCCUR_GROSS: null })
      .where({ load_id, MANDT: '300', BUKRS: 'S003', DPNRB: '0001', ...where }));
    const problem = await problemOf(buildDpc(db, load_id, { ...dpcInputs, fi_controls: [] }));
    assert.equal(problem.code, 'blank_amount_text', label);
    oneRecord(problem, {
      company_code: 'S003', table_name: 'SAPPCE_TDPC21', field_name: 'AMT_DOCCUR_GROSS',
      document: where.DCPNR, item: where.DPNRS, currency_document: 'EUR', value: 'blank',
    });
  }
});

test('core-dpc: a parked or excluded segment with blank gross does not stop', async (t) => {
  const { db, load_id } = await scenario(t, 'down-payments');
  // Status 2 parked, a rule-excluded segment and a certified segment (gross is not required for any of them).
  await db.run(UPDATE('jod.raw.SAPPCE_TDPC21').set({ AMT_DOCCUR_GROSS: null }).where({
    load_id, MANDT: '300', BUKRS: 'S003', DPCNR: '11', DCPNR: '0000000005', DPNRB: '0001', DPNRS: '0001',
  }));
  await db.run(UPDATE('jod.raw.SAPPCE_TDPC21').set({ AMT_DOCCUR_GROSS: null })
    .where({ load_id, MANDT: '300', BUKRS: 'S003', DPCNR: '10', DCPNR: '0000000001', DPNRB: '0001', DPNRS: '0001' }));
  await db.run(UPDATE('jod.raw.SAPPCE_TDPC21').set({ DPCPT: 'X', AMT_DOCCUR_GROSS: null }).where({
    load_id, MANDT: '300', BUKRS: 'S003', DPCNR: '11', DCPNR: '0000000003', DPNRB: '0001', DPNRS: '0002',
  }));
  const built = await buildDpc(db, load_id, { ...dpcInputs, fi_controls: [] });
  assert.ok(Array.isArray(built.groups), 'blank gross on parked, excluded and non-gross segments is skipped');
});

test('core-invoiced: raw amounts are prevalidated, and a null tax keeps its SAP default of zero', async (t) => {
  const { db, load_id } = await scenario(t, 'invoiced');
  // A null tax is the one null-only default kept: the build succeeds, the line is counted.
  await db.run(UPDATE('jod.raw.BSIK').set({ WMWST: null })
    .where({ load_id, MANDT: '300', BELNR: '5000000001', BUZEI: '001' }));
  await buildInvoiced(db, load_id);
  assert.ok((await db.run(SELECT.from('jod.core.InvoiceLines').where({ load_id }))).length > 0);
  // (A present-but-blank tax cannot be stored in a RAW Amount column: the exact SQLite driver
  // accepts only null or plain decimal text, and SAP's '' already arrives as null.)

  // The EKBE document amount of a PO invoice receipt is checked the same way.
  const ekbe = await scenario(t, 'invoiced');
  await ekbe.db.run(UPDATE('jod.raw.EKBE').set({ WRBTR: null })
    .where({ load_id: ekbe.load_id, MANDT: '300', EBELN: '4500000001', BELNR: '5100000001', VGABE: '2' }));
  const ekbeProblem = await problemOf(buildInvoiced(ekbe.db, ekbe.load_id));
  assert.equal(ekbeProblem.code, 'blank_amount_text');
  oneRecord(ekbeProblem, {
    company_code: 'S001', table_name: 'EKBE', field_name: 'WRBTR', document: 'MM-2026-5100000001',
    item: '4500000001-00010-00-2-000001', currency_document: 'BHD', value: 'blank',
  });
});

test('core-allocation: a blank EKKN share candidate is blank_amount_text naming EKKN and its line', async (t) => {
  const { db, load_id } = await scenario(t, 'purchasing');
  // The BHD PO lines must be valued (the rate exists) for their EKKN rows to be read at all.
  await insert(db, load_id, 'TCURF', { KURST: 'M', FCURR: 'BHD', TCURR: 'JPY', GDATU: '79739898', FFACT: 1, TFACT: 1 });
  // 4500000001/00010 has three account lines with VPROZ 0 and MENGE 33.375 each: the split is by
  // quantity, and a blank quantity is absent from the sum but never silently dropped from a share.
  const changed = await db.run(UPDATE('jod.raw.EKKN').set({ MENGE: null })
    .where({ load_id, MANDT: '300', EBELN: '4500000001', EBELP: '00010', ZEKKN: '01' }));
  assert.equal(changed, 1, 'the account line was updated');
  const problem = await problemOf(buildAllocationFromLoad(db, load_id, '2026', [], []));
  assert.equal(problem.code, 'blank_amount_text');
  oneRecord(problem, {
    company_code: 'S001', table_name: 'EKKN', field_name: 'MENGE', document: '4500000001', item: '00010-01',
    value: 'blank',
  });
});

// --- Malformed currency and date ----------------------------------------------------------

test('po-ledger: a malformed TCURF valid-from date is malformed_value naming TCURF/GDATU', async (t) => {
  const { db, load_id } = await scenario(t, 'purchasing');
  // The factor the BHD PO lines use (added as the test setup does), with an unreadable date.
  await insert(db, load_id, 'TCURF', { KURST: 'M', FCURR: 'BHD', TCURR: 'JPY', GDATU: '2026-01-01', FFACT: 1, TFACT: 1 });
  const problem = await problemOf(poLedger(db, load_id, '2026'));
  assert.equal(problem.code, 'malformed_value');
  assert.equal(problem.records[0].table_name, 'TCURF');
  assert.equal(problem.records[0].field_name, 'GDATU');
  assert.equal(problem.records[0].company_code, 'S001');
  assert.equal(problem.records[0].document, '4500000001');
  assert.equal(problem.records[0].item, '00010');
  assert.equal(problem.records[0].value, '2026-01-01', 'the raw value is kept verbatim');
});

test('core-dpc: a malformed currency code is malformed_value naming SAPPCE_TDPC21/CURRENCY', async (t) => {
  const { db, load_id } = await scenario(t, 'down-payments');
  await db.run(UPDATE('jod.raw.SAPPCE_TDPC21').set({ CURRENCY: 'EU' }).where({
    load_id, MANDT: '300', BUKRS: 'S003', DPCNR: '10', DCPNR: '0000000001', DPNRS: '0001',
  }));
  const problem = await problemOf(buildDpc(db, load_id, { ...dpcInputs, fi_controls: [] }));
  assert.equal(problem.code, 'malformed_value');
  assert.equal(problem.records[0].table_name, 'SAPPCE_TDPC21');
  assert.equal(problem.records[0].field_name, 'CURRENCY');
  assert.equal(problem.records[0].company_code, 'S003');
  assert.equal(problem.records[0].document, '0000000001');
  assert.equal(problem.records[0].item, '0001');
  assert.equal(problem.records[0].value, 'EU');
});

// --- Ambiguous TCURF rates (DQ-21) --------------------------------------------------------

// The TCURF key is (MANDT, KURST, FCURR, TCURR, GDATU), so a load can never hold two rows with
// the same GDATU, and factorDate is injective over its 8-digit dates: a real collision cannot be
// loaded. The record content and the cap are therefore tested on the helper both callers
// (po-ledger and core-received) build their STOP from.
test('ambiguous TCURF rates: the record names the pair, the date and both factors, and is capped at 20+total', () => {
  const first = { FFACT: 100, TFACT: 1, GDATU: '79739898' };
  const second = { FFACT: 10, TFACT: 1, GDATU: '79739898' };
  const record = ambiguousTcurfRecord({ company_code: 'S001', table_name: 'TCURF', field_name: 'GDATU',
    document: '4500000001', item: '00010' }, 'BHD/JPY', '2026-01-01', [first, second]);
  assert.equal(record.company_code, 'S001');
  assert.equal(record.table_name, 'TCURF');
  assert.equal(record.field_name, 'GDATU');
  assert.equal(record.document, '4500000001');
  assert.equal(record.item, '00010');
  // compositeValue: v1|pair|valid date|ffact|tfact|gdatu|ffact2|tfact2|gdatu2
  assert.deepEqual(record.value.split('|'), ['v1', 'BHD/JPY', '2026-01-01', '100', '1', '79739898', '10', '1', '79739898']);

  const problem = stopped('ambiguous_rate', Array.from({ length: 25 }, (_, index) => ambiguousTcurfRecord(
    { company_code: 'S001', table_name: 'TCURF', field_name: 'GDATU', document: String(4500000000 + index), item: '00010' },
    'BHD/JPY', '2026-01-01', [first, second])));
  assert.equal(problem.code, 'ambiguous_rate');
  assert.equal(problem.outcome, 'STOP');
  assert.equal(problem.records.length, 21, '20 named records plus one aggregate');
  assert.equal(problem.records[20].count, 5);
  assert.equal(problem.records[20].value, '+5 more');
  assert.equal(problemSummary(problem), 'ambiguous_rate: 25 row(s) in companies S001');
});

// --- Window orphans (DQ-18) ---------------------------------------------------------------

test('po-ledger: an EKPO orphan with only other-year EKBE evidence is listed, in-year evidence stops', async (t) => {
  const { db, load_id } = await scenario(t, 'purchasing');
  const [item] = await db.run(SELECT.from('jod.raw.EKPO').where({ load_id, MANDT: '300', EBELN: '4500000001', EBELP: '00010' }));
  const [history] = await db.run(SELECT.from('jod.raw.EKBE').where({ load_id, MANDT: '300', VGABE: '1' }).limit(1));
  await insert(db, load_id, 'EKPO', { ...item, EBELN: '4599999999' });
  await insert(db, load_id, 'EKBE', { ...history, EBELN: '4599999999', GJAHR: '2025' });
  const listed = await poLedger(db, load_id, '2026');
  assert.deepEqual(listed.orphanRecords, [{
    table_name: 'EKPO', field_name: 'EBELN', document: '4599999999', item: '00010', value: 'v1|blank|yes',
  }]);

  // The same orphan with history in the load year proves the parent belongs to this window: STOP.
  await db.run(UPDATE('jod.raw.EKBE').set({ GJAHR: '2026' }).where({ load_id, EBELN: '4599999999' }));
  const problem = await problemOf(poLedger(db, load_id, '2026'));
  assert.equal(problem.code, 'orphan_item');
  assert.equal(problem.outcome, 'STOP');
  assert.deepEqual(problem.records.map(({ table_name, field_name, document, item, value }) => ({ table_name, field_name, document, item, value })),
    [{ table_name: 'EKPO', field_name: 'EBELN', document: '4599999999', item: '00010', value: 'v1|2026|yes' }]);
});

test('po-ledger: LoadHeader.year decides the window, so the same orphan lists under a different year', async (t) => {
  const { db, load_id } = await scenario(t, 'purchasing', { year: '2025' });
  const [item] = await db.run(SELECT.from('jod.raw.EKPO').where({ load_id, MANDT: '300', EBELN: '4500000001', EBELP: '00010' }));
  const [history] = await db.run(SELECT.from('jod.raw.EKBE').where({ load_id, MANDT: '300', VGABE: '1' }).limit(1));
  await insert(db, load_id, 'EKPO', { ...item, EBELN: '4599999999' });
  await insert(db, load_id, 'EKBE', { ...history, EBELN: '4599999999', GJAHR: '2026' });
  // EKBE says 2026, the load window says 2025: the parent sits in another year's slice, so LIST.
  const ledger = await poLedger(db, load_id, '2025');
  assert.equal(ledger.orphanRecords.length, 1);
  assert.equal(ledger.orphanRecords[0].value, 'v1|blank|yes');
  // No LoadHeader year to judge by: the same orphan STOPs.
  await db.run(UPDATE('jod.load.LoadHeader').set({ year: '' }).where({ load_id }));
  const problem = await problemOf(poLedger(db, load_id, '2025'));
  assert.equal(problem.code, 'orphan_item');
});

test('core-received: a receipt without its PO header lists in another year and stops in the load year', async (t) => {
  const { db, load_id } = await scenario(t, 'purchasing');
  const [history] = await db.run(SELECT.from('jod.raw.EKBE').where({ load_id, MANDT: '300', VGABE: '1' }).limit(1));
  const historyFields = { ...history };
  delete historyFields.load_id;
  delete historyFields.source;
  const receipt = { ...historyFields, EBELN: '4599999998', BELNR: '5999999999', GJAHR: '2025' };
  await insert(db, load_id, 'EKBE', receipt);
  const listed = await buildReceived(db, load_id);
  const own = listed.orphanRecords.filter((row) => row.document === '5999999999');
  assert.deepEqual(own, [{ table_name: 'EKBE', field_name: 'EBELN', document: '5999999999', item: '0001', value: 'v1|4599999998|00010|2025' }]);
  const notes = await db.run(SELECT.from('jod.core.DataNotes').where({ load_id, reason: 'orphan_item' }));
  assert.equal(notes.length, 1);
  assert.equal(notes[0].outcome, 'LIST');
  assert.equal(notes[0].items, 1);

  const stopped = await scenario(t, 'purchasing');
  await insert(stopped.db, stopped.load_id, 'EKBE', { ...receipt, GJAHR: '2026' });
  const problem = await problemOf(buildReceived(stopped.db, stopped.load_id));
  assert.equal(problem.code, 'orphan_item');
  assert.deepEqual(problem.records.map(({ table_name, field_name, document, item, value }) => ({ table_name, field_name, document, item, value })),
    [{ table_name: 'EKBE', field_name: 'EBELN', document: '5999999999', item: '0001', value: 'v1|4599999998|00010|2026' }]);
});

// --- Unknown indicator codes --------------------------------------------------------------

test('po-ledger: an unknown LOEKZ is unknown_code, never a silent state', async (t) => {
  const { db, load_id } = await scenario(t, 'purchasing');
  await db.run(UPDATE('jod.raw.EKPO').set({ LOEKZ: 'X' })
    .where({ load_id, MANDT: '300', EBELN: '4500000001', EBELP: '00010' }));
  const problem = await problemOf(poLedger(db, load_id, '2026'));
  assert.equal(problem.code, 'unknown_code');
  oneRecord(problem, {
    company_code: 'S001', table_name: 'EKPO', field_name: 'LOEKZ', document: '4500000001', item: '00010', value: 'X',
  });
});

test('po-ledger: an unknown EKBE debit/credit indicator is unknown_code', async (t) => {
  const { db, load_id } = await scenario(t, 'purchasing');
  await insert(db, load_id, 'TCURF', { KURST: 'M', FCURR: 'BHD', TCURR: 'JPY', GDATU: '79739898', FFACT: 1, TFACT: 1 });
  await db.run(UPDATE('jod.raw.EKBE').set({ SHKZG: 'X' })
    .where({ load_id, MANDT: '300', EBELN: '4500000001', BELNR: '5000000100', VGABE: '1' }));
  const problem = await problemOf(poLedger(db, load_id, '2026'));
  assert.equal(problem.code, 'unknown_code');
  oneRecord(problem, {
    company_code: 'S001', table_name: 'EKBE', field_name: 'SHKZG', document: '4500000001', item: '00010', value: 'X',
  });
});

test('core-dpc: a blank SHKZG on a counted segment is unknown_code with the blank marker', async (t) => {
  const { db, load_id } = await scenario(t, 'down-payments');
  await db.run(UPDATE('jod.raw.SAPPCE_TDPC21').set({ SHKZG: '' }).where({
    load_id, MANDT: '300', BUKRS: 'S003', DPCNR: '10', DCPNR: '0000000001', DPNRS: '0001',
  }));
  const problem = await problemOf(buildDpc(db, load_id, { ...dpcInputs, fi_controls: [] }));
  assert.equal(problem.code, 'unknown_code');
  oneRecord(problem, {
    company_code: 'S003', table_name: 'SAPPCE_TDPC21', field_name: 'SHKZG', document: '0000000001', item: '0001',
    value: '(blank)',
  });
});

// --- TCURX split --------------------------------------------------------------------------

test('TCURX: an incomplete extract is reference_table_incomplete, an unusable CURRDEC is malformed_value', async (t) => {
  const incomplete = await scenario(t, 'purchasing');
  // The extract is no longer known complete (the loader writes this row; a failed slice is not complete).
  await incomplete.db.run(UPDATE('jod.load.LoadLog').set({ status: 'error' })
    .where({ load_id: incomplete.load_id, table_name: 'TCURX' }));
  // 4500000010 is an EUR PO and the extract has no EUR row: with an incomplete extract that is a STOP.
  const missing = await problemOf(poLedger(incomplete.db, incomplete.load_id, '2026'));
  assert.equal(missing.code, 'reference_table_incomplete');
  oneRecord(missing, {
    company_code: 'S001', table_name: 'TCURX', field_name: 'CURRDEC', document: '4500000010', item: '00010', value: 'EUR',
  });

  const unusable = await scenario(t, 'purchasing');
  await insert(unusable.db, unusable.load_id, 'TCURX', { CURRKEY: 'EUR', CURRDEC: 9 });
  const malformed = await problemOf(poLedger(unusable.db, unusable.load_id, '2026'));
  assert.equal(malformed.code, 'malformed_value');
  oneRecord(malformed, {
    company_code: 'S001', table_name: 'TCURX', field_name: 'CURRDEC', document: '4500000010', item: '00010', value: 'EUR',
  });
});

// --- Data-value dates, structural keys and currencies (DQ-16/DQ-12, review of b369ce5) -------
// These were bare Errors allowlisted by the old guard: a malformed PO date escaped through the
// bare `sapDate` helper, receipt dates and identity keys through local bare throws, a missing or
// malformed company/PO currency through bare sentences, and a Paid posting date the same way.
// Every one is now a named STOP with table/field/document/company and the raw value in its record.

test('po-ledger: a malformed PO date is malformed_value naming EKKO/BEDAT, never the bare sapDate sentence', async (t) => {
  const { db, load_id } = await scenario(t, 'purchasing');
  await db.run(UPDATE('jod.raw.EKKO').set({ BEDAT: '20261340' }).where({ load_id, MANDT: '300', EBELN: '4500000001' }));
  const problem = await problemOf(poLedger(db, load_id, '2026'));
  assert.equal(problem.code, 'malformed_value');
  oneRecord(problem, {
    company_code: 'S001', table_name: 'EKKO', field_name: 'BEDAT', document: '4500000001', value: '20261340',
  });
});

test('po-ledger: a malformed PO currency is malformed_value naming EKKO/WAERS and the raw code', async (t) => {
  const { db, load_id } = await scenario(t, 'purchasing');
  await db.run(UPDATE('jod.raw.EKKO').set({ WAERS: 'EU' }).where({ load_id, MANDT: '300', EBELN: '4500000001' }));
  const problem = await problemOf(poLedger(db, load_id, '2026'));
  assert.equal(problem.code, 'malformed_value');
  const [record] = problem.records;
  assert.deepEqual(
    [record.company_code, record.table_name, record.field_name, record.document, record.value],
    ['S001', 'EKKO', 'WAERS', '4500000001', 'EU']);
  assert.ok(record.item, 'the record names the PO line');
});

test('po-ledger: a company missing from T001 or with a blank currency is company_currency_missing; a malformed one is malformed_value', async (t) => {
  const missing = await scenario(t, 'purchasing');
  await missing.db.run(UPDATE('jod.raw.EKKO').set({ BUKRS: 'ZZ99' }).where({ load_id: missing.load_id, EBELN: '4500000001' }));
  const missingProblem = await problemOf(poLedger(missing.db, missing.load_id, '2026'));
  assert.equal(missingProblem.code, 'company_currency_missing');
  const [missingRecord] = missingProblem.records;
  assert.deepEqual(
    [missingRecord.company_code, missingRecord.table_name, missingRecord.field_name, missingRecord.document],
    ['ZZ99', 'T001', 'WAERS', '4500000001']);

  const blank = await scenario(t, 'purchasing');
  await blank.db.run(UPDATE('jod.raw.T001').set({ WAERS: '' }).where({ load_id: blank.load_id, BUKRS: 'S001' }));
  const blankProblem = await problemOf(poLedger(blank.db, blank.load_id, '2026'));
  assert.equal(blankProblem.code, 'company_currency_missing');
  assert.equal(blankProblem.records[0].company_code, 'S001');
  assert.equal(blankProblem.records[0].table_name, 'T001');
  assert.equal(blankProblem.records[0].field_name, 'WAERS');

  const malformed = await scenario(t, 'purchasing');
  await malformed.db.run(UPDATE('jod.raw.T001').set({ WAERS: 'JP' }).where({ load_id: malformed.load_id, BUKRS: 'S001' }));
  const malformedProblem = await problemOf(poLedger(malformed.db, malformed.load_id, '2026'));
  assert.equal(malformedProblem.code, 'malformed_value');
  oneRecord(malformedProblem, {
    company_code: 'S001', table_name: 'T001', field_name: 'WAERS', document: '4500000001', value: 'JP',
  });
});

test('core-received: a malformed receipt posting date is malformed_value naming EKBE/BUDAT', async (t) => {
  const { db, load_id } = await scenario(t, 'purchasing');
  await db.run(UPDATE('jod.raw.EKBE').set({ BUDAT: '20260230' })
    .where({ load_id, MANDT: '300', EBELN: '4500000001', BELNR: '5000000100', VGABE: '1' }));
  const problem = await problemOf(buildReceived(db, load_id));
  assert.equal(problem.code, 'malformed_value');
  oneRecord(problem, {
    company_code: 'S001', table_name: 'EKBE', field_name: 'BUDAT', document: '4500000001', item: '00010', value: '20260230',
  });
});

test('core-received: a blank receipt document key is malformed_value naming EKBE/BELNR with the blank marker', async (t) => {
  const { db, load_id } = await scenario(t, 'purchasing');
  await db.run(UPDATE('jod.raw.EKBE').set({ BELNR: '' })
    .where({ load_id, MANDT: '300', EBELN: '4500000001', BELNR: '5000000100', VGABE: '1' }));
  const problem = await problemOf(buildReceived(db, load_id));
  assert.equal(problem.code, 'malformed_value');
  oneRecord(problem, {
    company_code: 'S001', table_name: 'EKBE', field_name: 'BELNR', document: '4500000001', item: '00010', value: '(blank)',
  });
});

test('core-received: a company with no T001 currency is the named company_currency_missing STOP, naming the company', async (t) => {
  const { db, load_id } = await scenario(t, 'purchasing');
  await db.run(cds.ql.DELETE.from('jod.raw.T001').where({ load_id, BUKRS: 'S001' }));
  const problem = await problemOf(buildReceived(db, load_id));
  assert.equal(problem.code, 'company_currency_missing');
  const [record] = problem.records;
  assert.deepEqual(
    [record.company_code, record.table_name, record.field_name, record.document, record.item],
    ['S001', 'T001', 'WAERS', '4500000001', '00010']);
});

test('core-paid: a malformed posting date is malformed_value naming BKPF/BUDAT, never the bare sentence', async (t) => {
  const { db, load_id } = await scenario(t, 'paid');
  await db.run(UPDATE('jod.raw.BKPF').set({ BUDAT: '20260230' })
    .where({ load_id, MANDT: '300', BUKRS: 'S001', BELNR: '1500000006', GJAHR: '2026' }));
  const problem = await problemOf(buildPaid(db, load_id));
  assert.equal(problem.code, 'malformed_value');
  oneRecord(problem, {
    company_code: 'S001', table_name: 'BKPF', field_name: 'BUDAT', document: '1500000006', value: '20260230',
  });
});

// --- Counted non-PO RBCO amounts and Paid down-payment indicators (review of b369ce5) ---------

test('core-invoiced: a blank amount on a counted non-PO RBCO line is blank_amount_text naming RBCO/RBKP/WRBTR', async (t) => {
  const { db, load_id } = await scenario(t, 'non-po');
  await db.run(UPDATE('jod.raw.RBCO').set({ WRBTR: null })
    .where({ load_id, MANDT: '300', BELNR: '5100000009', BUZEI: '000001', COBL_NR: '0001' }));
  const problem = await problemOf(buildInvoiced(db, load_id));
  assert.equal(problem.code, 'blank_amount_text');
  oneRecord(problem, {
    company_code: 'S003', table_name: 'RBCO/RBKP', field_name: 'WRBTR', document: 'MM-2025-5100000009',
    item: '000001-0001', currency_document: 'EUR', value: 'blank',
  });
});

test('core-paid: a blank or unknown SHKZG on a down-payment line is unknown_code, never a silent drop', async (t) => {
  for (const [label, raw, value] of [['blank', '', '(blank)'], ['unknown', 'X', 'X']]) {
    const { db, load_id } = await scenario(t, 'paid');
    await db.run(UPDATE('jod.raw.BSAK').set({ SHKZG: raw })
      .where({ load_id, MANDT: '300', BUKRS: 'S001', BELNR: '1500000006', BUZEI: '001' }));
    const problem = await problemOf(buildPaid(db, load_id));
    assert.equal(problem.code, 'unknown_code', label);
    oneRecord(problem, {
      company_code: 'S001', table_name: 'BSIK/BSAK', field_name: 'SHKZG', document: '1500000006', item: '001', value,
    });
  }
});

// --- Orphan LIST persistence: RunProblems by run and DataNotes by load (review of b369ce5) ----
// The classification itself is covered above; these pin the writes: a ledger build (Committed)
// records its ledger orphans itself, and Paid/Invoiced exceptions go through the stage writer
// (persistMeasureExceptions, srv/paid-publish.ts and srv/publish.ts stageInvoiced). Received's
// run-level write is pinned in test/run-now.test.js (the received job in load/run-now.ts).

test('ledger orphans listed by a ledger build are persisted: DataNotes by load and RunProblems by run', async (t) => {
  const { db, load_id } = await scenario(t, 'purchasing');
  await insert(db, load_id, 'TCURF', { KURST: 'M', FCURR: 'BHD', TCURR: 'JPY', GDATU: '79739898', FFACT: 1, TFACT: 1 });
  const [item] = await db.run(SELECT.from('jod.raw.EKPO').where({ load_id, MANDT: '300', EBELN: '4500000001', EBELP: '00010' }));
  const [history] = await db.run(SELECT.from('jod.raw.EKBE').where({ load_id, MANDT: '300', VGABE: '1' }).limit(1));
  await insert(db, load_id, 'EKPO', { ...item, EBELN: '4599999999' });
  await insert(db, load_id, 'EKBE', { ...history, EBELN: '4599999999', GJAHR: '2025' });
  const ledger = await poLedger(db, load_id, '2026');
  assert.equal(ledger.orphanRecords.length, 1);
  // Committed's build controls: the unsigned nets of the valued lines, per basis, company and currency.
  const placesOf = { BHD: 3, JPY: 0, EUR: 2 };
  const totals = new Map();
  const add = (basis, company, currency, amount, places) => {
    const key = JSON.stringify([basis, company, currency]);
    const found = totals.get(key) ?? { basis, company_code: company, currency, count: 0, units: 0n, places };
    found.count += 1; found.units += BigInt(amount.replace('.', ''));
    totals.set(key, found);
  };
  for (const line of ledger.lines) {
    add('DOCUMENT', line.company_code, line.currency_document, line.net_document, placesOf[line.currency_document]);
    add('LOCAL', line.company_code, line.currency_local, line.net_local, placesOf[line.currency_local]);
  }
  const text = (units, places) => (places === 0 ? String(units) : `${units / 10n ** BigInt(places)}.${String(units % 10n ** BigInt(places)).padStart(places, '0')}`);
  const controls = [...totals.values()].map((found) => ({ basis: found.basis, company_code: found.company_code,
    currency: found.currency, count: found.count, total: text(found.units, found.places) }));
  const run_id = randomUUID();
  await buildCommitted(db, load_id, controls, { year: '2026', run_id });
  const notes = await db.run(SELECT.from('jod.core.DataNotes').where({ load_id, measure: 'committed', reason: 'orphan_item' }));
  assert.equal(notes.length, 1);
  assert.deepEqual([notes[0].outcome, notes[0].items, notes[0].table_name, notes[0].field_name],
    ['LIST', 1, 'EKPO', 'EBELN']);
  const problems = await db.run(SELECT.from('jod.load.RunProblems').where({ run_id, measure: 'committed', code: 'orphan_item' }));
  assert.equal(problems.length, 1);
  assert.deepEqual([problems[0].outcome, problems[0].table_name, problems[0].field_name, problems[0].document, problems[0].item],
    ['LIST', 'EKPO', 'EBELN', '4599999999', '00010']);
});

test('paid orphans listed by the build are persisted through the stage writer: RunProblems and DataNotes', async (t) => {
  const { db, load_id } = await scenario(t, 'paid');
  const [item] = await db.run(SELECT.from('jod.raw.BSAK').where({ load_id, MANDT: '300', BUKRS: 'S001', BELNR: '1500000001', BUZEI: '001' }));
  await insert(db, load_id, 'BSAK', { ...item, BELNR: '1500000099', GJAHR: '2025' });
  const built = await buildPaid(db, load_id);
  const orphans = built.exceptions.filter((exception) => exception.code === 'orphan_item');
  assert.equal(orphans.length, 1);
  assert.deepEqual(
    [orphans[0].record.company_code, orphans[0].record.table_name, orphans[0].record.field_name,
      orphans[0].record.document, orphans[0].record.item],
    ['S001', 'BSIK/BSAK', 'BELNR', '1500000099', '001']);
  const run_id = randomUUID();
  await persistMeasureExceptions(db, { run_id, load_id, measure: 'paid' }, built.exceptions);
  const problems = await db.run(SELECT.from('jod.load.RunProblems').where({ run_id, measure: 'paid', code: 'orphan_item' }));
  assert.equal(problems.length, 1);
  assert.deepEqual([problems[0].outcome, problems[0].company_code, problems[0].document, problems[0].item],
    ['LIST', 'S001', '1500000099', '001']);
  const notes = await db.run(SELECT.from('jod.core.DataNotes').where({ load_id, measure: 'paid', reason: 'orphan_item' }));
  assert.equal(notes.length, 1);
  assert.deepEqual([notes[0].outcome, notes[0].items], ['LIST', 1]);
});

test('invoiced orphans listed by the build are persisted through the stage writer: RunProblems and DataNotes', async (t) => {
  const { db, load_id } = await scenario(t, 'invoiced');
  const [history] = await db.run(SELECT.from('jod.raw.EKBE').where({ load_id, MANDT: '300', VGABE: '2' }).limit(1));
  const historyFields = { ...history };
  delete historyFields.load_id;
  delete historyFields.source;
  await insert(db, load_id, 'EKBE', { ...historyFields, EBELN: '4599999997', GJAHR: '2025' });
  const built = await buildInvoiced(db, load_id);
  const orphans = built.exceptions.filter((exception) => exception.code === 'orphan_item');
  assert.equal(orphans.length, 1);
  assert.deepEqual(
    [orphans[0].record.table_name, orphans[0].record.field_name, orphans[0].record.document],
    ['EKBE', 'EBELN', `MM-2025-${history.BELNR}`]);
  const run_id = randomUUID();
  await persistMeasureExceptions(db, { run_id, load_id, measure: 'invoiced' }, built.exceptions);
  const problems = await db.run(SELECT.from('jod.load.RunProblems').where({ run_id, measure: 'invoiced', code: 'orphan_item' }));
  assert.equal(problems.length, 1);
  assert.deepEqual([problems[0].outcome, problems[0].table_name, problems[0].field_name, problems[0].document],
    ['LIST', 'EKBE', 'EBELN', `MM-2025-${history.BELNR}`]);
  const notes = await db.run(SELECT.from('jod.core.DataNotes').where({ load_id, measure: 'invoiced', reason: 'orphan_item' }));
  assert.equal(notes.length, 1);
  assert.deepEqual([notes[0].outcome, notes[0].items], ['LIST', 1]);
});

// --- Injection-safe record values ---------------------------------------------------------

test('record values are stored verbatim while the message and summary stay value-free', async (t) => {
  const { db, load_id } = await scenario(t, 'purchasing');
  const payload = 'X\');\nDROP TABLE jod.load.RunProblems; --<script>alert(\'x\')</script>';
  await db.run(UPDATE('jod.raw.EKPO').set({ LOEKZ: payload })
    .where({ load_id, MANDT: '300', EBELN: '4500000001', EBELP: '00010' }));
  const problem = await problemOf(poLedger(db, load_id, '2026'));
  assert.equal(problem.code, 'unknown_code');
  assert.equal(problem.records[0].value, payload, 'the raw text is stored verbatim');
  assert.ok(!problem.message.includes(payload));
  assert.ok(!problem.message.includes('DROP') && !problem.message.includes('<script>'));
  const summary = problemSummary(problem);
  assert.ok(!summary.includes(payload) && !summary.includes('DROP') && !summary.includes('<script>'));
  assert.equal(summary, 'unknown_code: 1 row(s) in companies S001');
});
