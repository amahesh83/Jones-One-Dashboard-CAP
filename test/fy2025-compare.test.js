// App-side read-only FY2025 comparison diagnostic (load/diagnose-fy2025.ts) on synthetic data only:
// exact identity (no latest fallback), company pinning, category selection, duplicate/missing-key
// handling, DOCUMENT/LOCAL money booleans, BLOCKED on a missing reference relation, and a
// value-free output assertion. No live database is touched.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import cds from '@sap/cds';
import { IdentityError, parseArgs, parseReceiptProblemValue, resolveIdentity, runDiagnostic } from '../load/diagnose-fy2025.ts';
import { receivedExceptionRecord } from '../srv/received-exceptions.ts';

const model = await cds.load('db');
const { INSERT } = cds.ql;
const SOURCE = 'synthetic';
const PO = '4500009001';
const PO2 = '4500009002';
const RECEIPT = '5000009001';
const RECEIPT2 = '5000009002';
const AMOUNT = '987.65';

async function emptyDb() {
  const db = await cds.deploy(model).to({ kind: 'sqlite', credentials: { url: ':memory:' } });
  db.model = cds.compile.for.nodejs(model);
  await db.run('CREATE TABLE TR_LEDGER (BUKRS TEXT, EBELN TEXT, EBELP TEXT, CATEGORY TEXT, EXCL_REASON TEXT, CCY_DOC TEXT, CCY_LOCAL TEXT, DOC_DATE TEXT)');
  await db.run('CREATE TABLE TR_PO_HIST_EV (BUKRS TEXT, EBELN TEXT, EBELP TEXT, ZEKKN TEXT, VGABE TEXT, GJAHR TEXT, BELNR TEXT, BUZEI TEXT, BUDAT TEXT, GR_DOC TEXT, GR_LOCAL TEXT)');
  await db.run('CREATE TABLE TR_LEDGER_EV (BUKRS TEXT, EBELN TEXT, EBELP TEXT, CATEGORY TEXT, CCY_DOC TEXT, CCY_LOCAL TEXT, EXCL_REASON TEXT)');
  await db.run('CREATE TABLE EXP_PAID (BUKRS TEXT, PERIOD TEXT, PAY_CLASS TEXT, BASIS TEXT, CCY TEXT, EVENTS INTEGER)');
  return db;
}

const argsFor = (runId, extra = []) => parseArgs(['--run', runId, '--company', 'SA01', '--year', '2025', ...extra.flatMap(([k, v]) => [k, v])]);

async function seedIdentity(db) {
  const load_id = randomUUID();
  const run_id = randomUUID();
  await db.run(INSERT.into('jod.raw.Loads').entries({ load_id, source: SOURCE, client: '300', loaded_at: new Date().toISOString() }));
  await db.run(INSERT.into('jod.load.Runs').entries({
    run_id, load_id, year: '2025', status: 'partial', requested_by: 'test', started_at: new Date().toISOString(),
  }));
  await db.run(INSERT.into('jod.raw.T001').entries({ load_id, source: SOURCE, MANDT: '300', BUKRS: 'SA01', WAERS: 'EUR' }));
  return { load_id, run_id };
}

async function seedPo(db, load_id, { ebeln = PO, bstyp = 'F', company = 'SA01', bedat = '20250301', items = ['00010'] } = {}) {
  await db.run(INSERT.into('jod.raw.EKKO').entries({
    load_id, source: SOURCE, MANDT: '300', EBELN: ebeln, BUKRS: company, BSTYP: bstyp, BEDAT: bedat, WAERS: 'GBP',
  }));
  for (const ebelp of items) {
    await db.run(INSERT.into('jod.raw.EKPO').entries({
      load_id, source: SOURCE, MANDT: '300', EBELN: ebeln, EBELP: ebelp, NETWR: '100.00', NETPR: '10.00', PEINH: 1,
    }));
  }
}

const refLedger = (db, rows) => db.run(`INSERT INTO TR_LEDGER VALUES ${rows.map((r) => `('${r.bukrs ?? 'SA01'}','${r.ebeln}','${r.ebelp}','${r.category ?? 'PO'}',${r.excl ? `'${r.excl}'` : 'NULL'},'GBP','EUR','${r.doc ?? '20250301'}')`).join(',')}`);
const refHist = (db, rows) => db.run(`INSERT INTO TR_PO_HIST_EV VALUES ${rows.map((r) => `('SA01','${r.ebeln}','${r.ebelp ?? '00010'}','00','1','2025','${r.belnr}','0001','20250410','${r.doc}','${r.local}')`).join(',')}`);
const refLedgerEv = (db, rows) => db.run(`INSERT INTO TR_LEDGER_EV VALUES ${rows.map((r) => `('SA01','${r.ebeln}','${r.ebelp ?? '00010'}','${r.category ?? 'PO'}','GBP','EUR',NULL)`).join(',')}`);

async function seedListed(db, run_id, { ebeln = PO, ebelp = '00010', belnr = RECEIPT, amount = AMOUNT } = {}) {
  const record = receivedExceptionRecord({
    code: 'history_currency_mismatch', company_code: 'SA01', document_key: ebeln, line_key: ebelp,
    year_key: '2025', receipt_key: belnr, receipt_line: '0001', account_assignment: '00',
    posting_date: '2025-04-10', field_value: 'BHD', currency_document: 'GBP', amount_document: amount, currency_local: 'EUR',
  });
  await db.run(INSERT.into('jod.load.RunProblems').entries({
    run_id, seq: 1, measure: 'received', step: 'build', code: 'history_currency_mismatch', outcome: 'LIST',
    company_code: record.company_code, table_name: record.table_name, field_name: record.field_name,
    document: record.document, item: record.item, value: record.value,
    amount_document: record.amount_document, currency_document: record.currency_document,
    count: record.count ?? 1, created_at: new Date().toISOString(),
  }));
}

const countedReceipt = (db, load_id, { ebeln = PO, belnr = RECEIPT2, doc = '20.00', local = '200.00' } = {}) =>
  db.run(INSERT.into('jod.core.ReceivedEvents').entries({
    load_id, company_code: 'SA01', document_key: ebeln, line_key: '00010', year_key: '2025',
    receipt_key: belnr, receipt_line: '0001', account_assignment: '00', posting_date: '2025-04-12',
    amount_document: doc, currency_document: 'GBP', amount_local: local, currency_local: 'EUR',
  }));

test('identity resolution is exact: missing or ambiguous rows abort, there is no latest fallback', () => {
  const args = argsFor(randomUUID());
  const run = { run_id: args.runId, load_id: randomUUID(), year: '2025' };
  const load = { load_id: run.load_id, source: SOURCE, client: '300' };
  assert.deepEqual(resolveIdentity([run], [load], args).source, SOURCE);
  assert.throws(() => resolveIdentity([], [], args), IdentityError, 'missing run aborts');
  assert.throws(() => resolveIdentity([run, run], [load], args), IdentityError, 'ambiguous runs abort');
  assert.throws(() => resolveIdentity([run], [], args), IdentityError, 'missing load aborts');
  assert.throws(() => resolveIdentity([run], [load, load], args), IdentityError, 'ambiguous loads abort');
  assert.throws(() => resolveIdentity([{ ...run, year: '2024' }], [load], args), IdentityError, 'year mismatch aborts');
  assert.throws(() => parseArgs(['--run', 'not-a-uuid', '--company', 'SA01']), IdentityError);
});

test('a stored receipt problem value round-trips and malformed values are refused', () => {
  const record = receivedExceptionRecord({
    code: 'history_currency_mismatch', company_code: 'SA01', document_key: PO, line_key: '00010',
    year_key: '2025', receipt_key: RECEIPT, receipt_line: '0001', account_assignment: '00',
    posting_date: '2025-04-10', field_value: 'BHD', currency_document: 'GBP', amount_document: AMOUNT, currency_local: 'EUR',
  });
  assert.deepEqual(parseReceiptProblemValue(record.value), ['v1', 'BHD', '2025', RECEIPT, '0001', '00', '2025-04-10', 'EUR']);
  assert.equal(parseReceiptProblemValue('nonsense'), null);
  assert.equal(parseReceiptProblemValue(null), null);
});

test('Q3: exact membership match passes and the reference split is by exclusion outcome only', async () => {
  const db = await emptyDb();
  const { load_id, run_id } = await seedIdentity(db);
  await seedPo(db, load_id, { items: ['00010', '00020'] });
  await refLedger(db, [
    { ebeln: PO, ebelp: '00010' },
    { ebeln: PO, ebelp: '00020', excl: 'history currency' }, // pre-exclusion cohort still holds it
  ]);
  const { exitCode, result } = await runDiagnostic(db, argsFor(run_id, [['--sections', 'q3']]), { refPrefix: '' });
  assert.equal(exitCode, 0);
  assert.equal(result.status, 'PASS');
  assert.deepEqual(result.sections.q3, {
    status: 'PASS', company: 'SA01', year: '2025', category: 'PO',
    keptDistinct: 2, referenceDistinct: 2, common: 2, keptOnly: 0, referenceOnly: 0,
    keptDuplicates: 0, referenceDuplicates: 0,
    referenceSplit: { INCLUDED: 1, 'history currency': 1 },
    canonical: 'unavailable', canonicalReason: 'not derived: this diagnostic runs no build',
  });
});

test('Q3: kept-only, reference-only and duplicate keys are a MISMATCH, never hidden by equal totals', async () => {
  const db = await emptyDb();
  const { load_id, run_id } = await seedIdentity(db);
  await seedPo(db, load_id, { items: ['00010', '00020'] });
  await refLedger(db, [
    { ebeln: PO, ebelp: '00010' },
    { ebeln: PO, ebelp: '00010' }, // duplicate reference key
    { ebeln: PO2, ebelp: '00010' }, // reference-only key; totals still differ in membership
  ]);
  const { exitCode, result } = await runDiagnostic(db, argsFor(run_id, [['--sections', 'q3']]), { refPrefix: '' });
  assert.equal(exitCode, 1);
  assert.equal(result.status, 'MISMATCH');
  assert.equal(result.sections.q3.keptOnly, 1);
  assert.equal(result.sections.q3.referenceOnly, 1);
  assert.equal(result.sections.q3.referenceDuplicates, 1);
});

test('Q3: a non-PO category cannot leak into the PO comparison, and another company stays out', async () => {
  const db = await emptyDb();
  const { load_id, run_id } = await seedIdentity(db);
  await seedPo(db, load_id, { items: ['00010'] });
  await seedPo(db, load_id, { ebeln: PO2, bstyp: 'K', items: ['00010'] }); // contract, same company
  await seedPo(db, load_id, { ebeln: '4500009003', company: 'SA02', items: ['00010'] });
  await refLedger(db, [
    { ebeln: PO, ebelp: '00010' },
    { ebeln: PO2, ebelp: '00010', category: 'CONTRACT' },
    { ebeln: '4500009003', ebelp: '00010', bukrs: 'SA02' },
  ]);
  const { exitCode, result } = await runDiagnostic(db, argsFor(run_id, [['--sections', 'q3']]), { refPrefix: '' });
  assert.equal(exitCode, 0, JSON.stringify(result));
  assert.equal(result.sections.q3.keptDistinct, 1);
  assert.equal(result.sections.q3.referenceDistinct, 1);
});

test('Q2: DOCUMENT reconciles by subtracting the listed leg once; LOCAL keeps its residual as a mismatch', async () => {
  const db = await emptyDb();
  const { load_id, run_id } = await seedIdentity(db);
  await seedPo(db, load_id, {});
  await seedListed(db, run_id, { amount: '10.00' });
  await refLedgerEv(db, [{ ebeln: PO }]);
  await refHist(db, [
    { ebeln: PO, belnr: RECEIPT, doc: '10.00', local: '100.00' },
    { ebeln: PO, belnr: RECEIPT2, doc: '20.00', local: '200.00' },
  ]);
  await countedReceipt(db, load_id, {});
  const { exitCode, result } = await runDiagnostic(db, argsFor(run_id, [['--sections', 'q2']]), { refPrefix: '' });
  assert.equal(exitCode, 1, `the LOCAL count-only residual holds: ${JSON.stringify(result)}`);
  const q2 = result.sections.q2;
  assert.equal(q2.bases.DOCUMENT.pre, 2);
  assert.equal(q2.bases.DOCUMENT.listed, 1);
  assert.equal(q2.bases.DOCUMENT.post, 1);
  assert.equal(q2.bases.DOCUMENT.listedOnce, 1);
  assert.equal(q2.bases.DOCUMENT.listedMissing, 0);
  assert.equal(q2.bases.DOCUMENT.moneyMatch, true);
  assert.equal(q2.bases.LOCAL.moneyMatch, false, 'LOCAL money is not fabricated away');
});

test('Q2: a missing listed key is distinguished from a present zero, and absent counted is not zero', async () => {
  const db = await emptyDb();
  const { load_id, run_id } = await seedIdentity(db);
  await seedPo(db, load_id, {});
  await seedListed(db, run_id, { belnr: RECEIPT }); // absent from the pre set
  await refLedgerEv(db, [{ ebeln: PO }]);
  await refHist(db, [{ ebeln: PO, belnr: RECEIPT2, doc: '0.00', local: '0.00' }]); // present with zero
  const { exitCode, result } = await runDiagnostic(db, argsFor(run_id, [['--sections', 'q2']]), { refPrefix: '' });
  assert.equal(exitCode, 1);
  const doc = result.sections.q2.bases.DOCUMENT;
  assert.equal(doc.listedMissing, 1);
  assert.equal(doc.pre, 1, 'the present-zero receipt is in the pre set');
  assert.equal(doc.countedState, 'absent');
  assert.equal(doc.moneyMatch, null, 'absent counted money is never read as a zero match');
});

test('Q2: a listed key present twice in the pre set is a duplicate match, not a double subtraction', async () => {
  const db = await emptyDb();
  const { load_id, run_id } = await seedIdentity(db);
  await seedPo(db, load_id, {});
  await seedListed(db, run_id, {});
  await refLedgerEv(db, [{ ebeln: PO }]);
  await refHist(db, [
    { ebeln: PO, belnr: RECEIPT, doc: '10.00', local: '100.00' },
    { ebeln: PO, belnr: RECEIPT, doc: '10.00', local: '100.00' },
  ]);
  const { exitCode, result } = await runDiagnostic(db, argsFor(run_id, [['--sections', 'q2']]), { refPrefix: '' });
  assert.equal(exitCode, 1);
  assert.equal(result.sections.q2.bases.DOCUMENT.listedDuplicated, 1);
  assert.equal(result.sections.q2.bases.DOCUMENT.preDuplicates, 1);
});

test('a missing reference relation is BLOCKED (exit 2) naming the relation, never PASS', async () => {
  const db = await emptyDb();
  const { load_id, run_id } = await seedIdentity(db);
  await seedPo(db, load_id, {});
  await db.run('DROP TABLE TR_LEDGER');
  const { exitCode, result } = await runDiagnostic(db, argsFor(run_id, [['--sections', 'q3']]), { refPrefix: '' });
  assert.equal(exitCode, 2);
  assert.equal(result.status, 'BLOCKED');
  assert.equal(result.blockedStep, 'probe:TR_LEDGER');
  assert.equal(result.sections.q3.status, 'BLOCKED');
});

test('an unknown run or a company outside the kept load is an identity error (exit 3)', async () => {
  const db = await emptyDb();
  const { run_id } = await seedIdentity(db);
  const unknown = await runDiagnostic(db, argsFor(randomUUID(), [['--sections', 'q3']]), { refPrefix: '' });
  assert.equal(unknown.exitCode, 3);
  assert.equal(unknown.result.status, 'IDENTITY_ERROR');
  const wrongCompany = await runDiagnostic(db,
    parseArgs(['--run', run_id, '--company', 'SA02', '--year', '2025', '--sections', 'q3']), { refPrefix: '' });
  assert.equal(wrongCompany.exitCode, 3, 'no fallback to another company or load');
});

test('Q4/Q5 minimal: Paid class counts match and allocation reasons are counted without keys', async () => {
  const db = await emptyDb();
  const { load_id, run_id } = await seedIdentity(db);
  await seedPo(db, load_id, { items: ['00010', '00020'] });
  await db.run(INSERT.into('jod.core.PaidLines').entries([
    { load_id, company_code: 'SA01', basis: 'DOCUMENT', currency: 'GBP', month: '2025-04', entry_class: 'VENDOR_PAYMENT', source_year: '2025', payment_key: 'P1', line_key: '001', event_key: 'E1', amount: '5.00' },
    { load_id, company_code: 'SA01', basis: 'DOCUMENT', currency: 'GBP', month: '2025-04', entry_class: 'DOWN_PAYMENT', source_year: '2025', payment_key: 'P2', line_key: '001', event_key: 'E2', amount: '6.00' },
  ]));
  await db.run("INSERT INTO EXP_PAID VALUES ('SA01','202504','VENDOR_PAYMENT','DOCUMENT','GBP',1),('SA01','202504','DOWN_PAYMENT','DOCUMENT','GBP',1)");
  await db.run(INSERT.into('jod.raw.EKKN').entries([
    { load_id, source: SOURCE, MANDT: '300', EBELN: PO, EBELP: '00010', ZEKKN: '00', MENGE: '1.000', VPROZ: '100.0', NETWR: '100.00' },
    { load_id, source: SOURCE, MANDT: '300', EBELN: PO, EBELP: '00020', ZEKKN: '00', MENGE: '1.000', VPROZ: '40.0', NETWR: '40.00' },
    { load_id, source: SOURCE, MANDT: '300', EBELN: PO, EBELP: '00020', ZEKKN: '01', MENGE: '1.000', VPROZ: '60.0', NETWR: '60.00' },
  ]));
  const saved = cds.env.jod;
  cds.env.jod = { load: { controls: { dpc_counts: { relation: 'DPC_COUNTS_T', columns: { company_code: 'COMPANY_CODE', chain_rows: 'CHAIN_ROWS', document_rows: 'DOCUMENT_ROWS', segment_rows: 'SEGMENT_ROWS' } } } } };
  try {
    await db.run('CREATE TABLE DPC_COUNTS_T (COMPANY_CODE TEXT, CHAIN_ROWS INTEGER, DOCUMENT_ROWS INTEGER, SEGMENT_ROWS INTEGER)');
    await db.run("INSERT INTO DPC_COUNTS_T VALUES ('SA01', 2, 3, 4)");
    const { exitCode, result } = await runDiagnostic(db, argsFor(run_id, [['--sections', 'q4,q5']]), { refPrefix: '' });
    assert.equal(exitCode, 0, JSON.stringify(result));
    assert.equal(result.sections.q4.classesMatch, true);
    assert.equal(result.sections.q5.dpc.state, 'rows');
    assert.equal(result.sections.q5.allocation.reasons.positive_only, 1);
    assert.equal(result.sections.q5.allocation.reasons.single, 1);
    assert.equal(result.sections.q5.allocation.byDistribution.PERCENT, 1);
  } finally {
    cds.env.jod = saved;
  }
});

test('output carries no document keys or amounts', async () => {
  const db = await emptyDb();
  const { load_id, run_id } = await seedIdentity(db);
  await seedPo(db, load_id, {});
  await seedListed(db, run_id, { amount: AMOUNT });
  await refLedger(db, [{ ebeln: PO, ebelp: '00010' }]);
  await refLedgerEv(db, [{ ebeln: PO }]);
  await refHist(db, [{ ebeln: PO, belnr: RECEIPT, doc: AMOUNT, local: AMOUNT }]);
  const { result } = await runDiagnostic(db, argsFor(run_id), { refPrefix: '' });
  const text = JSON.stringify(result);
  for (const secret of [PO, PO2, RECEIPT, RECEIPT2, AMOUNT, '4500009003']) {
    assert.ok(!text.includes(secret), `output must not contain ${secret}`);
  }
});
