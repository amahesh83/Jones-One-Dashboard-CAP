// App-side read-only FY2025 comparison diagnostic (load/diagnose-fy2025.ts) on synthetic data only:
// exact identity (no latest fallback), company pinning, category selection, duplicate/missing-key
// handling, DOCUMENT/LOCAL money booleans, BLOCKED on a missing reference relation, and a
// value-free output assertion. No live database is touched.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import cds from '@sap/cds';
import { compareQ6Group, compareQ6Groups, compareQ6LineKeys, IdentityError, main, netBuildContributions, parseArgs, parseReceiptProblemValue, resolveIdentity, runDiagnostic, summarizeQ6Companies } from '../load/diagnose-fy2025.ts';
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
  // TR_LINE_EXP columns per docs/test-evidence/sql/40-line-exp.sql:8 (the included population).
  await db.run('CREATE TABLE TR_LINE_EXP (BUKRS TEXT, EBELN TEXT, EBELP TEXT, CATEGORY TEXT, ITEM_STATE TEXT, DOC_DATE TEXT, CCY_DOC TEXT, CCY_LOCAL TEXT)');
  await db.run('CREATE TABLE TR_PO_HIST_EV (BUKRS TEXT, EBELN TEXT, EBELP TEXT, ZEKKN TEXT, VGABE TEXT, GJAHR TEXT, BELNR TEXT, BUZEI TEXT, BUDAT TEXT, GR_DOC TEXT, GR_LOCAL TEXT)');
  await db.run('CREATE TABLE TR_LEDGER_EV (BUKRS TEXT, EBELN TEXT, EBELP TEXT, CATEGORY TEXT, CCY_DOC TEXT, CCY_LOCAL TEXT, EXCL_REASON TEXT)');
  await db.run('CREATE TABLE EXP_PAID (BUKRS TEXT, PERIOD TEXT, PAY_CLASS TEXT, BASIS TEXT, CCY TEXT, EVENTS INTEGER)');
  return db;
}

const argsFor = (runId, extra = []) => parseArgs(['--run', runId, '--company', 'SA01', '--year', '2025', ...extra.flatMap(([k, v]) => [k, v])]);

async function seedIdentity(db, { waers = 'EUR' } = {}) {
  const load_id = randomUUID();
  const run_id = randomUUID();
  await db.run(INSERT.into('jod.raw.Loads').entries({ load_id, source: SOURCE, client: '300', loaded_at: new Date().toISOString() }));
  await db.run(INSERT.into('jod.load.Runs').entries({
    run_id, load_id, year: '2025', status: 'partial', requested_by: 'test', started_at: new Date().toISOString(),
  }));
  await db.run(INSERT.into('jod.raw.T001').entries({ load_id, source: SOURCE, MANDT: '300', BUKRS: 'SA01', WAERS: waers }));
  return { load_id, run_id };
}

async function seedPo(db, load_id, { ebeln = PO, bstyp = 'F', company = 'SA01', bedat = '20250301', items = ['00010'], memory = '', frgrl = '', loekz = '' } = {}) {
  await db.run(INSERT.into('jod.raw.EKKO').entries({
    load_id, source: SOURCE, MANDT: '300', EBELN: ebeln, BUKRS: company, BSTYP: bstyp, BEDAT: bedat, WAERS: 'GBP', MEMORY: memory, FRGRL: frgrl,
  }));
  for (const ebelp of items) {
    await db.run(INSERT.into('jod.raw.EKPO').entries({
      load_id, source: SOURCE, MANDT: '300', EBELN: ebeln, EBELP: ebelp, NETWR: '100.00', NETPR: '10.00', PEINH: 1, LOEKZ: loekz,
    }));
  }
}

const chunkInsert = async (db, entity, rows, size = 200) => {
  for (let at = 0; at < rows.length; at += size) await db.run(INSERT.into(entity).entries(rows.slice(at, at + size)));
};

const refLedger = (db, rows) => db.run(`INSERT INTO TR_LEDGER VALUES ${rows.map((r) => `('${r.bukrs ?? 'SA01'}','${r.ebeln}','${r.ebelp}','${r.category ?? 'PO'}',${r.excl ? `'${r.excl}'` : 'NULL'},'GBP','EUR','${r.doc ?? '20250301'}')`).join(',')}`);
const refHist = (db, rows) => db.run(`INSERT INTO TR_PO_HIST_EV VALUES ${rows.map((r) => `('SA01','${r.ebeln}','${r.ebelp ?? '00010'}','00','1','2025','${r.belnr}','0001','20250410','${r.doc}','${r.local}')`).join(',')}`);
const refLedgerEv = (db, rows) => db.run(`INSERT INTO TR_LEDGER_EV VALUES ${rows.map((r) => `('SA01','${r.ebeln}','${r.ebelp ?? '00010'}','${r.category ?? 'PO'}','GBP','EUR',NULL)`).join(',')}`);
const refLineExp = (db, rows) => db.run(`INSERT INTO TR_LINE_EXP VALUES ${rows.map((r) => `('${r.bukrs ?? 'SA01'}','${r.ebeln}','${r.ebelp}','${r.category ?? 'PO'}','${r.state ?? 'ACTIVE'}','${r.doc ?? '20250301'}','GBP','EUR')`).join(',')}`);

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

// Q2 money detail: same objects as the reconciliation (pre / listed / counted), internal sums
// decomposed into counted-vs-source-post and listed-applied-vs-source-listed. Only booleans, a
// sign and counts leave the process. DOCUMENT applied listed leg is amount_document; LOCAL applies
// zero (count-only rule, a listed problem carries no local leg), so LOCAL listedMoneyMatch is
// false whenever a listed local leg exists even when the counted receipts match source-post.

test('Q2 money: a positive residual (app counted above source-post) is app_higher, listed leg matches', async () => {
  const db = await emptyDb();
  const { load_id, run_id } = await seedIdentity(db);
  await seedPo(db, load_id, {});
  await seedListed(db, run_id, { amount: '10.00' });
  await refLedgerEv(db, [{ ebeln: PO }]);
  await refHist(db, [
    { ebeln: PO, belnr: RECEIPT, doc: '10.00', local: '100.00' },
    { ebeln: PO, belnr: RECEIPT2, doc: '20.00', local: '200.00' },
  ]);
  await countedReceipt(db, load_id, { doc: '25.00', local: '250.00' }); // +5.00 / +50.00 over source-post
  const { exitCode, result } = await runDiagnostic(db, argsFor(run_id, [['--sections', 'q2']]), { refPrefix: '' });
  assert.equal(exitCode, 1);
  assert.deepEqual(result.sections.q2.bases.DOCUMENT.money, {
    countedMoneyMatch: false, listedMoneyMatch: true, appOverCounted: true, residualSign: 'app_higher',
    receiptsWithAppAmount: 1, receiptsWithZeroAppAmount: 0,
    sumDiffBySign: { positive: 0, negative: 0, zero: 1 },
    listedByVgabe: { vgabe1: 1, vgabe2: 0, other: 0 },
    listedAppAmountNonzeroByVgabe: { vgabe1: 1, vgabe2: 0 },
  });
  assert.deepEqual(result.sections.q2.bases.LOCAL.money, {
    countedMoneyMatch: false, listedMoneyMatch: false, appOverCounted: true, residualSign: 'app_higher',
    receiptsWithAppAmount: 0, receiptsWithZeroAppAmount: 1,
    sumDiffBySign: { positive: 0, negative: 1, zero: 0 },
    listedByVgabe: { vgabe1: 1, vgabe2: 0, other: 0 },
    listedAppAmountNonzeroByVgabe: { vgabe1: 0, vgabe2: 0 },
  });
  assert.equal(result.sections.q2.bases.DOCUMENT.moneyMatch, false);
});

test('Q2 money: a negative residual (app counted below source-post) is source_higher, not app-over', async () => {
  const db = await emptyDb();
  const { load_id, run_id } = await seedIdentity(db);
  await seedPo(db, load_id, {});
  await seedListed(db, run_id, { amount: '10.00' });
  await refLedgerEv(db, [{ ebeln: PO }]);
  await refHist(db, [
    { ebeln: PO, belnr: RECEIPT, doc: '10.00', local: '100.00' },
    { ebeln: PO, belnr: RECEIPT2, doc: '20.00', local: '200.00' },
  ]);
  await countedReceipt(db, load_id, { doc: '15.00', local: '150.00' }); // -5.00 / -50.00 under source-post
  const { exitCode, result } = await runDiagnostic(db, argsFor(run_id, [['--sections', 'q2']]), { refPrefix: '' });
  assert.equal(exitCode, 1);
  assert.deepEqual(result.sections.q2.bases.DOCUMENT.money, {
    countedMoneyMatch: false, listedMoneyMatch: true, appOverCounted: false, residualSign: 'source_higher',
    receiptsWithAppAmount: 1, receiptsWithZeroAppAmount: 0,
    sumDiffBySign: { positive: 0, negative: 0, zero: 1 },
    listedByVgabe: { vgabe1: 1, vgabe2: 0, other: 0 },
    listedAppAmountNonzeroByVgabe: { vgabe1: 1, vgabe2: 0 },
  });
  assert.equal(result.sections.q2.bases.LOCAL.money.residualSign, 'source_higher');
  assert.equal(result.sections.q2.bases.LOCAL.money.appOverCounted, false);
  assert.equal(result.sections.q2.bases.LOCAL.money.countedMoneyMatch, false);
  assert.equal(result.sections.q2.bases.DOCUMENT.moneyMatch, false);
});

test('Q2 money: exact counted match is equal on DOCUMENT; LOCAL still flags only the listed leg', async () => {
  const db = await emptyDb();
  const { load_id, run_id } = await seedIdentity(db);
  await seedPo(db, load_id, {});
  await seedListed(db, run_id, { amount: '10.00' });
  await refLedgerEv(db, [{ ebeln: PO }]);
  await refHist(db, [
    { ebeln: PO, belnr: RECEIPT, doc: '10.00', local: '100.00' },
    { ebeln: PO, belnr: RECEIPT2, doc: '20.00', local: '200.00' },
  ]);
  await countedReceipt(db, load_id, {}); // defaults doc 20.00 / local 200.00 = source-post exactly
  const { result } = await runDiagnostic(db, argsFor(run_id, [['--sections', 'q2']]), { refPrefix: '' });
  assert.equal(result.sections.q2.bases.DOCUMENT.moneyMatch, true);
  assert.deepEqual(result.sections.q2.bases.DOCUMENT.money, {
    countedMoneyMatch: true, listedMoneyMatch: true, appOverCounted: false, residualSign: 'equal',
    receiptsWithAppAmount: 1, receiptsWithZeroAppAmount: 0,
    sumDiffBySign: { positive: 0, negative: 0, zero: 1 },
    listedByVgabe: { vgabe1: 1, vgabe2: 0, other: 0 },
    listedAppAmountNonzeroByVgabe: { vgabe1: 1, vgabe2: 0 },
  });
  // LOCAL counted matches source-post, but the count-only rule applies no listed subtraction.
  assert.equal(result.sections.q2.bases.LOCAL.moneyMatch, false);
  assert.deepEqual(result.sections.q2.bases.LOCAL.money, {
    countedMoneyMatch: true, listedMoneyMatch: false, appOverCounted: false, residualSign: 'equal',
    receiptsWithAppAmount: 0, receiptsWithZeroAppAmount: 1,
    sumDiffBySign: { positive: 0, negative: 1, zero: 0 },
    listedByVgabe: { vgabe1: 1, vgabe2: 0, other: 0 },
    listedAppAmountNonzeroByVgabe: { vgabe1: 0, vgabe2: 0 },
  });
});

test('Q2 money: a zero-app-amount listed receipt is counted as zero, negative diff, listed-only cause', async () => {
  const db = await emptyDb();
  const { load_id, run_id } = await seedIdentity(db);
  await seedPo(db, load_id, {});
  await seedListed(db, run_id, { amount: '0.00' });
  await refLedgerEv(db, [{ ebeln: PO }]);
  await refHist(db, [
    { ebeln: PO, belnr: RECEIPT, doc: '10.00', local: '100.00' },
    { ebeln: PO, belnr: RECEIPT2, doc: '20.00', local: '200.00' },
  ]);
  await countedReceipt(db, load_id, {}); // counted matches source-post exactly
  const { exitCode, result } = await runDiagnostic(db, argsFor(run_id, [['--sections', 'q2']]), { refPrefix: '' });
  assert.equal(exitCode, 1);
  assert.equal(result.sections.q2.bases.DOCUMENT.moneyMatch, false, 'zero listed leg leaves expected above counted');
  assert.deepEqual(result.sections.q2.bases.DOCUMENT.money, {
    countedMoneyMatch: true, listedMoneyMatch: false, appOverCounted: false, residualSign: 'equal',
    receiptsWithAppAmount: 0, receiptsWithZeroAppAmount: 1,
    sumDiffBySign: { positive: 0, negative: 1, zero: 0 },
    listedByVgabe: { vgabe1: 1, vgabe2: 0, other: 0 },
    listedAppAmountNonzeroByVgabe: { vgabe1: 0, vgabe2: 0 },
  });
  const text = JSON.stringify(result.sections.q2.bases);
  for (const forbidden of [PO, PO2, RECEIPT, RECEIPT2, '10.00', '20.00', '100.00', '200.00', '0.00']) {
    assert.ok(!text.includes(forbidden), `Q2 money output must not contain ${forbidden}`);
  }
});

test('Q2 money: a listed applied amount above its source amount is a positive diff, listed-only cause', async () => {
  const db = await emptyDb();
  const { load_id, run_id } = await seedIdentity(db);
  await seedPo(db, load_id, {});
  await seedListed(db, run_id, { amount: '15.00' }); // +5.00 over the DOCUMENT source leg (10.00 below)
  await refLedgerEv(db, [{ ebeln: PO }]);
  await refHist(db, [
    { ebeln: PO, belnr: RECEIPT, doc: '10.00', local: '100.00' },
    { ebeln: PO, belnr: RECEIPT2, doc: '20.00', local: '200.00' },
  ]);
  await countedReceipt(db, load_id, {}); // counted matches source-post exactly (20.00 / 200.00)
  const { exitCode, result } = await runDiagnostic(db, argsFor(run_id, [['--sections', 'q2']]), { refPrefix: '' });
  assert.equal(exitCode, 1);
  assert.equal(result.sections.q2.bases.DOCUMENT.moneyMatch, false, 'over-applied listed leg leaves expected below counted');
  assert.deepEqual(result.sections.q2.bases.DOCUMENT.money, {
    countedMoneyMatch: true, listedMoneyMatch: false, appOverCounted: false, residualSign: 'equal',
    receiptsWithAppAmount: 1, receiptsWithZeroAppAmount: 0,
    sumDiffBySign: { positive: 1, negative: 0, zero: 0 },
    listedByVgabe: { vgabe1: 1, vgabe2: 0, other: 0 },
    listedAppAmountNonzeroByVgabe: { vgabe1: 1, vgabe2: 0 },
  });
  assert.deepEqual(result.sections.q2.bases.LOCAL.money, {
    countedMoneyMatch: true, listedMoneyMatch: false, appOverCounted: false, residualSign: 'equal',
    receiptsWithAppAmount: 0, receiptsWithZeroAppAmount: 1,
    sumDiffBySign: { positive: 0, negative: 1, zero: 0 },
    listedByVgabe: { vgabe1: 1, vgabe2: 0, other: 0 },
    listedAppAmountNonzeroByVgabe: { vgabe1: 0, vgabe2: 0 },
  });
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

test('Q5: EKKN batching by distinct PO never double-counts a PO straddling the 500-item slice', async () => {
  const db = await emptyDb();
  const { load_id, run_id } = await seedIdentity(db);
  const itemRows = []; const accountRows = [];
  for (const ebeln of [PO, PO2]) {
    const items = Array.from({ length: 400 }, (_, i) => String((i + 1) * 10).padStart(5, '0'));
    await seedPo(db, load_id, { ebeln, items });
    for (const ebelp of items) {
      itemRows.push(ebelp);
      accountRows.push({ load_id, source: SOURCE, MANDT: '300', EBELN: ebeln, EBELP: ebelp, ZEKKN: '00', MENGE: '1.000', VPROZ: '100.0', NETWR: '100.00' });
    }
  }
  await chunkInsert(db, 'jod.raw.EKKN', accountRows);
  const { exitCode, result } = await runDiagnostic(db, argsFor(run_id, [['--sections', 'q5']]), { refPrefix: '' });
  assert.equal(exitCode, 2, 'q5 is BLOCKED only on absent dpc_counts; allocation counts must still be exact');
  assert.equal(result.sections.q5.allocation.lines, 800);
  assert.deepEqual(result.sections.q5.allocation.byDistribution, { SINGLE: 800 }, 'no PO account row fetched twice');
  assert.equal(result.sections.q5.allocation.reasons.single, 800);
  assert.equal(result.sections.q5.allocation.reasons.positive_only, 0);
});

test('Q5: population is the eligible PO / ACTIVE+DELETED lines only, and the filters are documented in output', async () => {
  const db = await emptyDb();
  const { load_id, run_id } = await seedIdentity(db);
  const cases = [
    { ebeln: '4500009101' }, // PO ACTIVE -> included
    { ebeln: '4500009102', loekz: 'L' }, // PO DELETED -> included
    { ebeln: '4500009103', memory: 'X' }, // PO HELD -> excluded
    { ebeln: '4500009104', frgrl: 'X' }, // PO UNRELEASED -> excluded
    { ebeln: '4500009105', loekz: 'S' }, // PO BLOCKED -> excluded
    { ebeln: '4500009106', bstyp: 'K' }, // CONTRACT ACTIVE -> excluded
  ];
  for (const c of cases) await seedPo(db, load_id, c);
  await chunkInsert(db, 'jod.raw.EKKN', cases.map((c) => ({
    load_id, source: SOURCE, MANDT: '300', EBELN: c.ebeln, EBELP: '00010', ZEKKN: '00', MENGE: '1.000', VPROZ: '100.0', NETWR: '100.00',
  })));
  const { result } = await runDiagnostic(db, argsFor(run_id, [['--sections', 'q5']]), { refPrefix: '' });
  const alloc = result.sections.q5.allocation;
  assert.equal(alloc.lines, 2, 'only ACTIVE and DELETED PO lines are allocated');
  assert.deepEqual(alloc.byDistribution, { SINGLE: 2 });
  assert.equal(alloc.population.category, 'PO');
  assert.equal(alloc.population.bstyp, 'F');
  assert.deepEqual(alloc.population.states, ['ACTIVE', 'DELETED']);
  assert.equal(alloc.population.year, '2025');
  assert.equal(alloc.population.company, 'SA01');
});

const paidLine = (load_id, extra) => ({
  load_id, company_code: 'SA01', basis: 'DOCUMENT', currency: 'GBP', month: '2025-04', entry_class: 'VENDOR_PAYMENT',
  source_year: '2025', payment_key: 'P1', line_key: '001', event_key: 'E1', amount: '5.00', ...extra,
});

test('Q4: app absent and oracle absent is no coverage (BLOCKED), never a PASS on matched zeros', async () => {
  const db = await emptyDb();
  const { run_id } = await seedIdentity(db);
  const { exitCode, result } = await runDiagnostic(db, argsFor(run_id, [['--sections', 'q4']]), { refPrefix: '' });
  assert.equal(exitCode, 2, JSON.stringify(result));
  assert.equal(result.status, 'BLOCKED');
  assert.equal(result.sections.q4.status, 'BLOCKED');
  assert.equal(result.sections.q4.appState, 'absent');
  assert.equal(result.sections.q4.oracleState, 'absent');
  assert.equal(result.sections.q4.classesMatch, false);
});

test('Q4: an explicit oracle zero row against a missing app class is a MISMATCH, not a matched zero', async () => {
  const db = await emptyDb();
  const { run_id } = await seedIdentity(db);
  await db.run("INSERT INTO EXP_PAID VALUES ('SA01','202504','VENDOR_PAYMENT','DOCUMENT','GBP',0),('SA01','202504','DOWN_PAYMENT','DOCUMENT','GBP',0)");
  const { exitCode, result } = await runDiagnostic(db, argsFor(run_id, [['--sections', 'q4']]), { refPrefix: '' });
  assert.equal(exitCode, 1, JSON.stringify(result));
  assert.equal(result.sections.q4.status, 'MISMATCH');
  assert.equal(result.sections.q4.appState, 'absent');
  assert.equal(result.sections.q4.oracleState, 'present_zero');
  assert.equal(result.sections.q4.perClass.VENDOR_PAYMENT.oracleState, 'present_zero');
  assert.equal(result.sections.q4.perClass.VENDOR_PAYMENT.appState, 'absent');
});

test('Q4: comparison scope is the event month in the load year on both sides; cross-year clearing is reported, not a false mismatch', async () => {
  const db = await emptyDb();
  const { load_id, run_id } = await seedIdentity(db);
  await db.run(INSERT.into('jod.core.PaidLines').entries([
    paidLine(load_id, {}),
    paidLine(load_id, { entry_class: 'DOWN_PAYMENT', payment_key: 'P2', event_key: 'E2' }),
    paidLine(load_id, { month: '2026-01', payment_key: 'P9', event_key: 'E9' }), // FY2025 source cleared in FY2026
  ]));
  await db.run("INSERT INTO EXP_PAID VALUES ('SA01','202504','VENDOR_PAYMENT','DOCUMENT','GBP',1),('SA01','202504','DOWN_PAYMENT','DOCUMENT','GBP',1),('SA01','202601','VENDOR_PAYMENT','DOCUMENT','GBP',1)");
  const { exitCode, result } = await runDiagnostic(db, argsFor(run_id, [['--sections', 'q4']]), { refPrefix: '' });
  const q4 = result.sections.q4;
  assert.equal(q4.scope, 'event_month_in_load_year');
  assert.equal(q4.appCrossYearEvents, 1);
  assert.equal(q4.oracleCrossYearEvents, 1);
  assert.equal(q4.classesMatch, true, 'like-for-like in-year counts match');
  assert.equal(exitCode, 0, JSON.stringify(result));
  assert.equal(q4.status, 'PASS');
});

test('Q4: classes the old EXP_PAID does not compute are coverage-unknown, not a count mismatch', async () => {
  const db = await emptyDb();
  const { load_id, run_id } = await seedIdentity(db);
  await db.run(INSERT.into('jod.core.PaidLines').entries([
    paidLine(load_id, {}),
    paidLine(load_id, { entry_class: 'DOWN_PAYMENT', payment_key: 'P3', event_key: 'E3' }),
    paidLine(load_id, { entry_class: 'NON_CASH_21', payment_key: 'P4', event_key: 'E4' }),
  ]));
  await db.run("INSERT INTO EXP_PAID VALUES ('SA01','202504','VENDOR_PAYMENT','DOCUMENT','GBP',1),('SA01','202504','DOWN_PAYMENT','DOCUMENT','GBP',1)");
  const { exitCode, result } = await runDiagnostic(db, argsFor(run_id, [['--sections', 'q4']]), { refPrefix: '' });
  const q4 = result.sections.q4;
  assert.equal(exitCode, 0, JSON.stringify(result));
  assert.equal(q4.classesMatch, true, 'covered classes match; uncovered classes are not counted as mismatches');
  assert.deepEqual(q4.uncoveredAppClasses, ['NON_CASH_21']);
  assert.equal(q4.perClass.NON_CASH_21.oracleState, 'not_computed');
  assert.equal(q4.perClass.NON_CASH_21.appState, 'present');
  assert.equal(q4.oracleCoverage, 'partial');
});

test('Q2: a blank company currency blocks the LOCAL basis as BLOCKED (exit 2), not a MISMATCH', async () => {
  const db = await emptyDb();
  const { load_id, run_id } = await seedIdentity(db, { waers: '' });
  await seedPo(db, load_id, {});
  await seedListed(db, run_id, {});
  await refLedgerEv(db, [{ ebeln: PO }]);
  await refHist(db, [{ ebeln: PO, belnr: RECEIPT, doc: '10.00', local: '100.00' }]);
  const { exitCode, result } = await runDiagnostic(db, argsFor(run_id, [['--sections', 'q2']]), { refPrefix: '' });
  assert.equal(exitCode, 2, JSON.stringify(result));
  assert.equal(result.status, 'BLOCKED');
  assert.equal(result.blockedStep, 'q2:company-currency');
  assert.equal(result.sections.q2.status, 'BLOCKED');
  assert.equal(result.sections.q2.bases.LOCAL.status, 'BLOCKED');
});

test('probe reports every probed relation, and the Q2 section step names only the failed relation', async () => {
  const db = await emptyDb();
  const { load_id, run_id } = await seedIdentity(db);
  await seedPo(db, load_id, {});
  await db.run('DROP TABLE TR_LEDGER_EV');
  const { exitCode, result } = await runDiagnostic(db, argsFor(run_id, [['--sections', 'q2']]), { refPrefix: '' });
  assert.equal(exitCode, 2);
  assert.deepEqual(result.probe, { TR_PO_HIST_EV: 'OK', TR_LEDGER_EV: 'BLOCKED' });
  assert.equal(result.blockedStep, 'probe:TR_LEDGER_EV');
  assert.equal(result.sections.q2.step, 'probe:TR_LEDGER_EV');
  assert.equal(result.sections.probe, undefined, 'a probe failure must not add a spurious sections.probe entry');
  assert.deepEqual(Object.keys(result.sections), ['q2'], 'sections holds only q-section entries');
});

test('a capped read over the row cap is BLOCKED truncated, never a partial PASS', async () => {
  const db = await emptyDb();
  const { load_id, run_id } = await seedIdentity(db);
  for (const ebeln of [PO, PO2, '4500009003']) await seedPo(db, load_id, { ebeln, items: ['00010'] });
  await refLedger(db, [
    { ebeln: PO, ebelp: '00010' },
    { ebeln: PO2, ebelp: '00010' },
    { ebeln: '4500009003', ebelp: '00010' },
  ]);
  // Injectable cap of 2 against 3 seeded kept headers: the capped read returns cap+1 rows.
  const { exitCode, result } = await runDiagnostic(db, argsFor(run_id, [['--sections', 'q3']]), { refPrefix: '', rowCap: 2 });
  assert.equal(exitCode, 2, JSON.stringify(result));
  assert.equal(result.status, 'BLOCKED');
  assert.equal(result.blockedStep, 'q3:row-cap');
  assert.equal(result.sections.q3.status, 'BLOCKED');
  assert.equal(result.sections.q3.step, 'q3:row-cap');
  assert.equal(result.sections.q3.truncated, true);
  assert.equal(result.sections.q3.keptDistinct, undefined, 'no partial population is reported past the cap');
});

test('--basis is not accepted: Q2 always reports both bases', () => {
  assert.throws(() => parseArgs(['--run', randomUUID(), '--company', 'SA01', '--basis', 'DOCUMENT']), IdentityError);
});

test('main() loads the compiled model like the task entry (cds.load(\'*\'), not \'db\')', async () => {
  // The deployed droplet has the compiled model, not db/ sources, so cds.load('db') crashes there
  // (load/task.ts main() uses cds.load('*') then compile.for.nodejs + connect.to('db'), the same path
  // asserted here by stubbing cds.load/connect on the shared cds singleton main() uses).
  const originalLoad = cds.load;
  const originalConnectTo = cds.connect.to;
  const loadArgs = [];
  cds.load = async (...loadCallArgs) => {
    loadArgs.push(loadCallArgs[0]);
    return originalLoad.apply(cds, loadCallArgs);
  };
  cds.connect.to = async () => ({
    run: async () => { throw new Error('synthetic: no database behind the stub'); },
    disconnect: async () => undefined,
  });
  try {
    const code = await main(['--run', randomUUID(), '--company', 'SA01', '--year', '2025', '--sections', 'q3']);
    assert.equal(code, 2, 'the stub database fails the identity read as BLOCKED, after the model load');
    assert.deepEqual(loadArgs, ['*'], 'main() must load the compiled model the way load/task.ts does');
  } finally {
    cds.load = originalLoad;
    cds.connect.to = originalConnectTo;
  }
});

// --- Q6: control-aggregation comparison (synthetic control/app groups only, internal amounts) ---
const q6Group = (extra = {}) => ({
  company_code: 'SA01', basis: 'DOCUMENT', currency: 'GBP', count: 2, total: '12345.67',
  category: 'PO', period: '2025-03', ...extra,
});

test('Q6 (a): equal counts and amounts give true booleans, per group and in the per-basis summary', () => {
  const control = [q6Group()];
  const app = [q6Group({ total: '12345.670' })]; // exact decimal compare: same value, other scale
  assert.deepEqual(compareQ6Group(control[0], app[0]), {
    controlPresent: true, appPresent: true, countsEqual: true, amountsEqual: true,
    signOnly: false, controlOnly: false, appOnly: false,
  });
  const summary = compareQ6Groups(control, app, 'SA01').DOCUMENT;
  assert.equal(summary.groups, 1);
  assert.equal(summary.countsEqual, true);
  assert.equal(summary.amountsEqual, true);
  assert.equal(summary.countsEqualGroups, 1);
  assert.equal(summary.amountsEqualGroups, 1);
  assert.equal(summary.signOnlyGroups, 0);
});

test('Q6 (b): equal counts with a differing amount is countsEqual true and amountsEqual false', () => {
  const cmp = compareQ6Group(q6Group(), q6Group({ total: '12340.67' }));
  assert.equal(cmp.countsEqual, true);
  assert.equal(cmp.amountsEqual, false);
  assert.equal(cmp.signOnly, false);
  const summary = compareQ6Groups([q6Group()], [q6Group({ total: '12340.67' })], 'SA01').DOCUMENT;
  assert.equal(summary.countsEqualGroups, 1);
  assert.equal(summary.amountsEqualGroups, 0);
  assert.equal(summary.countsEqual, true);
  assert.equal(summary.amountsEqual, false);
});

test('Q6 (c): absolute-equal amounts with opposite signs are a sign-only difference', () => {
  const cmp = compareQ6Group(q6Group({ total: '-12345.67' }), q6Group());
  assert.equal(cmp.countsEqual, true);
  assert.equal(cmp.amountsEqual, false);
  assert.equal(cmp.signOnly, true);
  const summary = compareQ6Groups([q6Group({ total: '-12345.67' })], [q6Group()], 'SA01').DOCUMENT;
  assert.equal(summary.signOnlyGroups, 1);
  assert.equal(summary.amountsEqualGroups, 0);
});

test('Q6 (d): control-only and app-only groups are detected on each side', () => {
  assert.equal(compareQ6Group(q6Group(), undefined).controlOnly, true);
  assert.equal(compareQ6Group(undefined, q6Group()).appOnly, true);
  const summary = compareQ6Groups(
    [q6Group(), q6Group({ currency: 'EUR', count: 1, total: '10.00' })],
    [q6Group(), q6Group({ currency: 'USD', count: 1, total: '10.00' })],
    'SA01',
  ).DOCUMENT;
  assert.equal(summary.groups, 3);
  assert.equal(summary.controlOnlyGroups, 1);
  assert.equal(summary.appOnlyGroups, 1);
  assert.equal(summary.countsEqual, false);
  assert.equal(summary.amountsEqual, false);
});

test('Q6 (e): a non-PO category in the control is detected pre-cohort and gone post-cohort', () => {
  const control = [
    q6Group({ count: 1, total: '100.00' }),
    q6Group({ count: 1, total: '50.00', category: 'CONTRACT' }), // contamination, same basis/currency
  ];
  const app = [q6Group({ count: 1, total: '100.00' })];
  const pre = compareQ6Groups(control, app, 'SA01').DOCUMENT;
  assert.equal(pre.amountsEqual, false, 'pre-cohort the contaminated control does not match');
  assert.equal(pre.countsEqual, false);
  const post = compareQ6Groups(control, app, 'SA01', { year: '2025', category: 'PO' }).DOCUMENT;
  assert.equal(post.amountsEqual, true, 'post-cohort the non-PO group is restricted out');
  assert.equal(post.countsEqual, true);
  assert.equal(post.groups, 1);
});

test('Q6 (f): summaries and group comparisons carry no amounts, currencies, or keys', () => {
  const control = [q6Group({ total: '-12345.67' }), q6Group({ currency: 'EUR', total: '777.00' })];
  const app = [q6Group()];
  const serialized = JSON.stringify({
    summary: compareQ6Groups(control, app, 'SA01'),
    postCohort: compareQ6Groups(control, app, 'SA01', { year: '2025', category: 'PO' }),
    group: compareQ6Group(control[0], app[0]),
    controlOnly: compareQ6Group(control[1], undefined),
  });
  for (const forbidden of ['12345.67', '-12345.67', '777.00', 'GBP', 'EUR', PO, RECEIPT]) {
    assert.ok(!serialized.includes(forbidden), `Q6 output must not contain ${forbidden}`);
  }
});

test('Q6: the app canonical net groups replicate the measures build aggregation (unsigned net, both legs)', () => {
  // One valued PO line plus one contract line, in another company too: per committed.ts:132-142 /
  // openCommitment.ts:161-175 the build net counts each line once per leg at its unsigned net.
  const lines = [
    { company_code: 'SA01', document_category: 'PO', document_date: '2025-03-15', net_document: '100.00', currency_document: 'GBP', net_local: '110.00', currency_local: 'EUR' },
    { company_code: 'SA01', document_category: 'CONTRACT', document_date: '2025-04-15', net_document: '50.00', currency_document: 'GBP', net_local: '55.00', currency_local: 'EUR' },
    { company_code: 'SA02', document_category: 'PO', document_date: '2025-03-15', net_document: '9.00', currency_document: 'GBP', net_local: '9.00', currency_local: 'EUR' },
  ];
  const app = netBuildContributions(lines, 'SA01');
  assert.equal(app.length, 4, 'two SA01 lines x DOCUMENT/LOCAL legs; SA02 stays out');
  const summary = compareQ6Groups(
    [
      { company_code: 'SA01', basis: 'DOCUMENT', currency: 'GBP', count: 2, total: '150.00' },
      { company_code: 'SA01', basis: 'LOCAL', currency: 'EUR', count: 2, total: '165.00' },
    ],
    app, 'SA01',
  );
  assert.equal(summary.DOCUMENT.amountsEqual, true);
  assert.equal(summary.LOCAL.amountsEqual, true);
  const post = compareQ6Groups(
    [
      { company_code: 'SA01', basis: 'DOCUMENT', currency: 'GBP', count: 2, total: '150.00' },
      { company_code: 'SA01', basis: 'LOCAL', currency: 'EUR', count: 2, total: '165.00' },
    ],
    app, 'SA01', { year: '2025', category: 'PO' },
  );
  assert.equal(post.DOCUMENT.amountsEqual, false, 'post-cohort drops the CONTRACT app line too');
});

test('Q6 is opt-in: default sections stay q3,q2,q4,q5 and q6 parses only when asked', () => {
  assert.deepEqual(argsFor(randomUUID()).sections, ['q3', 'q2', 'q4', 'q5']);
  assert.deepEqual(argsFor(randomUUID(), [['--sections', 'q6']]).sections, ['q6']);
  assert.throws(() => argsFor(randomUUID(), [['--sections', 'q7']]), IdentityError);
});

test('Q6: unconfigured build controls are BLOCKED naming the control, never a zero comparison', async () => {
  const db = await emptyDb();
  const { run_id } = await seedIdentity(db);
  const saved = cds.env.jod;
  cds.env.jod = { load: { controls: {} } };
  try {
    const { exitCode, result } = await runDiagnostic(db, argsFor(run_id, [['--sections', 'q6']]), { refPrefix: '' });
    assert.equal(exitCode, 2, JSON.stringify(result));
    assert.equal(result.sections.q6.status, 'BLOCKED');
    assert.equal(result.sections.q6.step, 'q6:committed_build');
    assert.equal(result.sections.q6.controls.committed_build.configured, false);
    assert.equal(result.sections.q6.controls.open_build.configured, false);
    assert.ok(!JSON.stringify(result.sections.q6).includes('GBP'));
  } finally {
    cds.env.jod = saved;
  }
});

test('Q6: configured build controls on synthetic sqlite give PASS then MISMATCH, value-free', async () => {
  const db = await emptyDb();
  const { load_id, run_id } = await seedIdentity(db, { waers: 'GBP' });
  await db.run(INSERT.into('jod.raw.TCURX').entries({ load_id, source: SOURCE, CURRKEY: 'GBP', CURRDEC: 2 }));
  await seedPo(db, load_id, { items: ['00010', '00020'] }); // two valued lines, NETWR 100.00 each, PO currency = company currency
  await db.run('CREATE TABLE Q6_COMMITTED_T (COMP TEXT, BAS TEXT, CCY TEXT, N_LINES INTEGER, NET_TOT TEXT)');
  await db.run('CREATE TABLE Q6_OPEN_T (COMP TEXT, BAS TEXT, CCY TEXT, N_LINES INTEGER, NET_TOT TEXT)');
  for (const table of ['Q6_COMMITTED_T', 'Q6_OPEN_T']) {
    await db.run(`INSERT INTO ${table} VALUES ('SA01','DOCUMENT','GBP',2,'200.00'),('SA01','LOCAL','GBP',2,'200.00'),('SA02','DOCUMENT','GBP',9,'999.00')`);
  }
  const columns = { company_code: 'COMP', basis: 'BAS', currency: 'CCY', count: 'N_LINES', total: 'NET_TOT' };
  const saved = cds.env.jod;
  cds.env.jod = { load: { controls: {
    committed_build: { relation: 'Q6_COMMITTED_T', columns },
    open_build: { relation: 'Q6_OPEN_T', columns },
  } } };
  try {
    const pass = await runDiagnostic(db, argsFor(run_id, [['--sections', 'q6']]), { refPrefix: '' });
    assert.equal(pass.exitCode, 0, JSON.stringify(pass.result));
    assert.equal(pass.result.sections.q6.status, 'PASS');
    assert.equal(pass.result.sections.q6.controls.committed_build.configured, true);
    assert.equal(pass.result.sections.q6.controls.open_build.configured, true);
    assert.equal(pass.result.sections.q6.controls.committed_build.relationRows, 3, 'SA02 group is counted in the relation but filtered out of the comparison');
    assert.equal(pass.result.sections.q6.measures.committed.preCohort.DOCUMENT.amountsEqual, true);
    assert.equal(pass.result.sections.q6.measures.committed.postCohort.LOCAL.countsEqual, true);
    assert.equal(pass.result.sections.q6.measures.open.preCohort.DOCUMENT.amountsEqual, true);
    const passText = JSON.stringify(pass.result.sections.q6);
    // `measures` stay currency-free; the currency code may appear only as a `companies.diffs`
    // group key (SA02 diverges there), never as an amount anywhere.
    const passMeasures = JSON.stringify(pass.result.sections.q6.measures);
    assert.ok(!passMeasures.includes('GBP'), 'configured Q6 measures output must not contain GBP');
    for (const forbidden of ['200.00', '999.00', 'Q6_COMMITTED_T', 'Q6_OPEN_T', PO]) {
      assert.ok(!passText.includes(forbidden), `configured Q6 PASS output must not contain ${forbidden}`);
    }
    await db.run("UPDATE Q6_COMMITTED_T SET NET_TOT = '199.00' WHERE COMP = 'SA01' AND BAS = 'DOCUMENT'");
    const bad = await runDiagnostic(db, argsFor(run_id, [['--sections', 'q6']]), { refPrefix: '' });
    assert.equal(bad.exitCode, 1, JSON.stringify(bad.result));
    assert.equal(bad.result.status, 'MISMATCH');
    assert.equal(bad.result.sections.q6.status, 'MISMATCH');
    assert.equal(bad.result.sections.q6.measures.committed.preCohort.DOCUMENT.countsEqual, true);
    assert.equal(bad.result.sections.q6.measures.committed.preCohort.DOCUMENT.amountsEqual, false);
    assert.equal(bad.result.sections.q6.measures.open.preCohort.DOCUMENT.amountsEqual, true, 'the untouched open_build control still matches');
    const badText = JSON.stringify(bad.result.sections.q6);
    const badMeasures = JSON.stringify(bad.result.sections.q6.measures);
    assert.ok(!badMeasures.includes('GBP'), 'configured Q6 measures output must not contain GBP');
    for (const forbidden of ['199.00', '200.00', '999.00', 'Q6_COMMITTED_T', 'Q6_OPEN_T', PO]) {
      assert.ok(!badText.includes(forbidden), `configured Q6 MISMATCH output must not contain ${forbidden}`);
    }
  } finally {
    cds.env.jod = saved;
  }
});

test("Q6: the row cap applies to the requested company's ledger lines, not the whole cohort", async () => {
  const db = await emptyDb();
  const { load_id, run_id } = await seedIdentity(db, { waers: 'GBP' });
  await db.run(INSERT.into('jod.raw.T001').entries({ load_id, source: SOURCE, MANDT: '300', BUKRS: 'SA02', WAERS: 'GBP' }));
  await db.run(INSERT.into('jod.raw.TCURX').entries({ load_id, source: SOURCE, CURRKEY: 'GBP', CURRDEC: 2 }));
  await seedPo(db, load_id, { items: ['00010'] }); // SA01: 1 valued ledger line
  await seedPo(db, load_id, { ebeln: '4500009004', company: 'SA02', items: ['00010', '00020', '00030'] }); // SA02: 3 valued lines
  await db.run('CREATE TABLE Q6_COMMITTED_T (COMP TEXT, BAS TEXT, CCY TEXT, N_LINES INTEGER, NET_TOT TEXT)');
  await db.run('CREATE TABLE Q6_OPEN_T (COMP TEXT, BAS TEXT, CCY TEXT, N_LINES INTEGER, NET_TOT TEXT)');
  for (const table of ['Q6_COMMITTED_T', 'Q6_OPEN_T']) {
    await db.run(`INSERT INTO ${table} VALUES ('SA01','DOCUMENT','GBP',1,'100.00'),('SA01','LOCAL','GBP',1,'100.00')`);
  }
  const columns = { company_code: 'COMP', basis: 'BAS', currency: 'CCY', count: 'N_LINES', total: 'NET_TOT' };
  const saved = cds.env.jod;
  cds.env.jod = { load: { controls: {
    committed_build: { relation: 'Q6_COMMITTED_T', columns },
    open_build: { relation: 'Q6_OPEN_T', columns },
  } } };
  try {
    // rowCap 2 against 4 ledger lines in total: SA01's own 1 line is under the cap, so the whole-cohort
    // count must not block it (this is the live q6:row-cap failure this guards).
    const pass = await runDiagnostic(db, argsFor(run_id, [['--sections', 'q6']]), { refPrefix: '', rowCap: 2 });
    assert.equal(pass.exitCode, 0, JSON.stringify(pass.result));
    assert.equal(pass.result.sections.q6.status, 'PASS');
    // SA02's own 3 lines exceed the same cap, so it is still BLOCKED on its own lines.
    for (const table of ['Q6_COMMITTED_T', 'Q6_OPEN_T']) {
      await db.run(`DELETE FROM ${table}`);
      await db.run(`INSERT INTO ${table} VALUES ('SA02','DOCUMENT','GBP',3,'300.00'),('SA02','LOCAL','GBP',3,'300.00')`);
    }
    const sa02Args = parseArgs(['--run', run_id, '--company', 'SA02', '--year', '2025', '--sections', 'q6']);
    const blocked = await runDiagnostic(db, sa02Args, { refPrefix: '', rowCap: 2 });
    assert.equal(blocked.exitCode, 2, JSON.stringify(blocked.result));
    assert.equal(blocked.result.status, 'BLOCKED');
    assert.equal(blocked.result.blockedStep, 'q6:row-cap');
    assert.equal(blocked.result.sections.q6.status, 'BLOCKED');
    assert.equal(blocked.result.sections.q6.step, 'q6:row-cap');
    assert.equal(blocked.result.sections.q6.truncated, true);
  } finally {
    cds.env.jod = saved;
  }
});

test('Q6 all-companies: exactly the mismatching companies are listed, value-free, and the cap only trims the list', async () => {
  const db = await emptyDb();
  const { load_id, run_id } = await seedIdentity(db, { waers: 'GBP' });
  for (const company of ['SA02', 'SA03']) {
    await db.run(INSERT.into('jod.raw.T001').entries({ load_id, source: SOURCE, MANDT: '300', BUKRS: company, WAERS: 'GBP' }));
  }
  await db.run(INSERT.into('jod.raw.TCURX').entries({ load_id, source: SOURCE, CURRKEY: 'GBP', CURRDEC: 2 }));
  // One valued ledger line each (NETWR 100.00, document and local currency GBP), like the PASS case above.
  await seedPo(db, load_id, { items: ['00010'] }); // SA01: matches both controls exactly
  await seedPo(db, load_id, { ebeln: '4500009005', company: 'SA02', items: ['00010'] }); // SA02: count differs
  await seedPo(db, load_id, { ebeln: '4500009006', company: 'SA03', items: ['00010'] }); // SA03: amount differs only
  await db.run('CREATE TABLE Q6_COMMITTED_T (COMP TEXT, BAS TEXT, CCY TEXT, N_LINES INTEGER, NET_TOT TEXT)');
  await db.run('CREATE TABLE Q6_OPEN_T (COMP TEXT, BAS TEXT, CCY TEXT, N_LINES INTEGER, NET_TOT TEXT)');
  for (const table of ['Q6_COMMITTED_T', 'Q6_OPEN_T']) {
    await db.run(`INSERT INTO ${table} VALUES `
      + "('SA01','DOCUMENT','GBP',1,'100.00'),('SA01','LOCAL','GBP',1,'100.00'),"
      + "('SA02','DOCUMENT','GBP',2,'100.00'),('SA02','LOCAL','GBP',2,'100.00'),"
      + "('SA03','DOCUMENT','GBP',1,'99.00'),('SA03','LOCAL','GBP',1,'99.00')");
  }
  const columns = { company_code: 'COMP', basis: 'BAS', currency: 'CCY', count: 'N_LINES', total: 'NET_TOT' };
  const saved = cds.env.jod;
  cds.env.jod = { load: { controls: {
    committed_build: { relation: 'Q6_COMMITTED_T', columns },
    open_build: { relation: 'Q6_OPEN_T', columns },
  } } };
  try {
    const { exitCode, result } = await runDiagnostic(db, argsFor(run_id, [['--sections', 'q6']]), { refPrefix: '' });
    // The requested company's own comparison still drives the status: SA01 matches, so this is a PASS
    // even though other companies diverge (exactly the live situation this summary exists to explain).
    assert.equal(exitCode, 0, JSON.stringify(result));
    assert.equal(result.sections.q6.status, 'PASS');
    assert.equal(result.sections.q6.measures.committed.preCohort.DOCUMENT.amountsEqual, true, 'per-company fields intact');
    const companies = result.sections.q6.companies;
    assert.equal(companies.total, 3, 'SA01, SA02 and SA03 are the control/app union');
    assert.equal(companies.mismatched, 2);
    assert.deepEqual(companies.first.map((c) => c.company), ['SA02', 'SA03'], 'only the mismatching companies, sorted; matching SA01 is not listed');
    assert.deepEqual(companies.first[0].committed.DOCUMENT, {
      groups: 1, countsEqual: false, amountsEqual: true,
      signOnlyGroups: 0, controlOnlyGroups: 0, appOnlyGroups: 0,
      diffs: [{
        currency: 'GBP', controlGroups: 1, appGroups: 1, controlCount: 2, appCount: 1,
        countsEqual: false, amountsEqual: true, signOnly: false,
      }],
    }, 'SA02: count mismatch, amount still equal, first diverging group carries counts only');
    assert.deepEqual(companies.first[0].open.LOCAL, {
      groups: 1, countsEqual: false, amountsEqual: true,
      signOnlyGroups: 0, controlOnlyGroups: 0, appOnlyGroups: 0,
      diffs: [{
        currency: 'GBP', controlGroups: 1, appGroups: 1, controlCount: 2, appCount: 1,
        countsEqual: false, amountsEqual: true, signOnly: false,
      }],
    });
    assert.deepEqual(companies.first[1].committed.DOCUMENT, {
      groups: 1, countsEqual: true, amountsEqual: false,
      signOnlyGroups: 0, controlOnlyGroups: 0, appOnlyGroups: 0,
      diffs: [{
        currency: 'GBP', controlGroups: 1, appGroups: 1, controlCount: 1, appCount: 1,
        countsEqual: true, amountsEqual: false, signOnly: false,
      }],
    }, 'SA03: amount-only mismatch, counts still equal');
    assert.deepEqual(companies.first[1].open.LOCAL, {
      groups: 1, countsEqual: true, amountsEqual: false,
      signOnlyGroups: 0, controlOnlyGroups: 0, appOnlyGroups: 0,
      diffs: [{
        currency: 'GBP', controlGroups: 1, appGroups: 1, controlCount: 1, appCount: 1,
        countsEqual: true, amountsEqual: false, signOnly: false,
      }],
    });
    const text = JSON.stringify(companies);
    // The currency code is an allowed group key inside `diffs`; amounts, relation names and
    // document keys must never appear.
    assert.ok(text.includes('"currency":"GBP"'), 'currency code is allowed as the diff group key');
    for (const forbidden of ['100.00', '99.00', 'Q6_COMMITTED_T', 'Q6_OPEN_T', PO, '4500009005', '4500009006']) {
      assert.ok(!text.includes(forbidden), `all-companies output must not contain ${forbidden}`);
    }
    // The injected cap trims only the reported list; the exact totals survive.
    const capped = await runDiagnostic(db, argsFor(run_id, [['--sections', 'q6']]), { refPrefix: '', maxReportedCompanies: 1 });
    assert.equal(capped.result.sections.q6.companies.total, 3);
    assert.equal(capped.result.sections.q6.companies.mismatched, 2);
    assert.deepEqual(capped.result.sections.q6.companies.first.map((c) => c.company), ['SA02']);
    await assert.rejects(
      runDiagnostic(db, argsFor(run_id, [['--sections', 'q6']]), { refPrefix: '', maxReportedCompanies: -1 }),
      IdentityError,
    );
  } finally {
    cds.env.jod = saved;
  }
});

test('Q6 all-companies diffs: count-only and amount-only diverging groups listed with counts and booleans only', () => {
  const line = (company_code, currency_document, net_document, net_local) => ({
    company_code, document_category: 'PO', document_date: '2025-03-15',
    net_document, currency_document, net_local, currency_local: 'EUR',
  });
  const appLines = [
    line('XX01', 'GBP', '50.00', '55.00'),
    line('XX01', 'GBP', '50.00', '55.00'),
    line('XX01', 'USD', '98765.43', '111.00'),
    line('XX01', 'CHF', '33.33', '44.00'),
    line('XX02', 'GBP', '10.00', '11.00'),
  ];
  const ctrl = (company_code, basis, currency, count, total) => ({ company_code, basis, currency, count, total });
  const committed = [
    // XX01 committed: GBP count-only, USD amount-only, CHF sign-only; LOCAL agrees exactly.
    ctrl('XX01', 'DOCUMENT', 'GBP', 1, '100.00'),
    ctrl('XX01', 'DOCUMENT', 'USD', 1, '98765.44'),
    ctrl('XX01', 'DOCUMENT', 'CHF', 1, '-33.33'),
    ctrl('XX01', 'LOCAL', 'EUR', 4, '265.00'),
    ctrl('XX02', 'DOCUMENT', 'GBP', 1, '10.00'),
    ctrl('XX02', 'LOCAL', 'EUR', 1, '11.00'),
  ];
  const open = [
    ctrl('XX01', 'DOCUMENT', 'GBP', 2, '100.00'),
    ctrl('XX01', 'DOCUMENT', 'USD', 1, '98765.43'),
    ctrl('XX01', 'DOCUMENT', 'CHF', 1, '33.33'),
    ctrl('XX01', 'LOCAL', 'EUR', 4, '265.00'),
    ctrl('XX02', 'DOCUMENT', 'GBP', 1, '10.00'),
    ctrl('XX02', 'LOCAL', 'EUR', 1, '11.00'),
  ];
  const summary = summarizeQ6Companies({ committed, open }, appLines);
  assert.equal(summary.total, 2);
  assert.equal(summary.mismatched, 1);
  assert.deepEqual(summary.first.map((c) => c.company), ['XX01'], 'matching XX02 is not listed, so carries no diffs');
  const [xx01] = summary.first;
  assert.deepEqual(xx01.committed.DOCUMENT.diffs, [
    { currency: 'CHF', controlGroups: 1, appGroups: 1, controlCount: 1, appCount: 1, countsEqual: true, amountsEqual: false, signOnly: true },
    { currency: 'GBP', controlGroups: 1, appGroups: 1, controlCount: 1, appCount: 2, countsEqual: false, amountsEqual: true, signOnly: false },
    { currency: 'USD', controlGroups: 1, appGroups: 1, controlCount: 1, appCount: 1, countsEqual: true, amountsEqual: false, signOnly: false },
  ], 'sorted by currency; count-only, amount-only and sign-only groups each keep their booleans');
  assert.deepEqual(xx01.committed.LOCAL.diffs, [], 'an agreeing basis in a mismatching company has no diffs');
  assert.deepEqual(xx01.open.DOCUMENT.diffs, []);
  assert.deepEqual(xx01.open.LOCAL.diffs, []);
  for (const entry of xx01.committed.DOCUMENT.diffs) {
    assert.deepEqual(Object.keys(entry).sort(),
      ['amountsEqual', 'appCount', 'appGroups', 'controlCount', 'controlGroups', 'countsEqual', 'currency', 'signOnly'],
      'a diff carries exactly the counts/booleans group-key shape, no amount field');
  }
  const text = JSON.stringify(summary);
  assert.ok(text.includes('"currency":"GBP"'), 'the currency code itself is the allowed group key');
  for (const forbidden of ['98765.43', '98765.44', '-33.33', '33.33', '265.00', '100.00', '2025-03', PO, RECEIPT]) {
    assert.ok(!text.includes(forbidden), `diffs output must not contain ${forbidden}`);
  }
});

test('Q6 all-companies diffs: at most 3 groups sorted by currency, only-on-one-side groups report 1/0', () => {
  const ctrl = (basis, currency, count, total) => ({ company_code: 'XX03', basis, currency, count, total });
  const appLines = [{
    company_code: 'XX03', document_category: 'PO', document_date: '2025-03-15',
    net_document: '70.00', currency_document: 'AED', net_local: '71.00', currency_local: 'EUR',
  }];
  const committed = [
    ctrl('DOCUMENT', 'AUD', 7, '10.00'),
    ctrl('DOCUMENT', 'CAD', 1, '10.00'),
    ctrl('DOCUMENT', 'DKK', 1, '10.00'),
    ctrl('DOCUMENT', 'GBP', 1, '10.00'),
    ctrl('DOCUMENT', 'USD', 1, '10.00'),
  ];
  const open = [ctrl('DOCUMENT', 'AED', 1, '70.00'), ctrl('LOCAL', 'EUR', 1, '71.00')];
  const summary = summarizeQ6Companies({ committed, open }, appLines);
  assert.equal(summary.mismatched, 1);
  const diffs = summary.first[0].committed.DOCUMENT.diffs;
  assert.equal(diffs.length, 3, 'capped at 3 diverging groups');
  assert.deepEqual(diffs, [
    { currency: 'AED', controlGroups: 0, appGroups: 1, controlCount: 0, appCount: 1, countsEqual: false, amountsEqual: false, signOnly: false },
    { currency: 'AUD', controlGroups: 1, appGroups: 0, controlCount: 7, appCount: 0, countsEqual: false, amountsEqual: false, signOnly: false },
    { currency: 'CAD', controlGroups: 1, appGroups: 0, controlCount: 1, appCount: 0, countsEqual: false, amountsEqual: false, signOnly: false },
  ], 'deterministic currency order; app-only and control-only groups state 1/0 with their count');
  const text = JSON.stringify(summary);
  for (const forbidden of ['10.00', '70.00', '71.00', '2025-03']) {
    assert.ok(!text.includes(forbidden), `diffs output must not contain ${forbidden}`);
  }
});

test('Q6 lineKeys (pure): exact common/only/duplicates and reason/state splits, value-free', () => {
  const line = (ebeln, ebelp, item_state) => ({
    company_code: 'SA01', document_category: 'PO', document_date: '2025-03-15',
    net_document: '98765.43', currency_document: 'GBP', net_local: '1.00', currency_local: 'EUR',
    document_key: ebeln, line_key: ebelp, item_state,
  });
  const appLines = [
    line('4500007771', '00010', 'ACTIVE'), // common
    line('4500007772', '00010', 'ACTIVE'), // common
    line('4500007772', '00010', 'ACTIVE'), // app duplicate row
    line('4500007773', '00010', 'ACTIVE'), // app-only
    line('4500007774', '00010', 'DELETED'), // app-only, deleted state
    { ...line('4500007775', '00010', 'HELD'), company_code: 'SA02' }, // other company: stays out
  ];
  const referenceLines = [
    { company_code: 'SA01', ebeln: '4500007771', ebelp: '00010' },
    { company_code: 'SA01', ebeln: '4500007772', ebelp: '00010' },
    { company_code: 'SA01', ebeln: '4500007776', ebelp: '00010' }, // reference-only
    { company_code: 'SA01', ebeln: '4500007776', ebelp: '00010' }, // reference duplicate row
    { company_code: 'SA01', ebeln: '4500007777', ebelp: '00010' }, // reference-only
    { company_code: 'SA01', ebeln: '4500007778', ebelp: '00010' }, // reference-only, reason carries a value
  ];
  const reasons = [
    { company_code: 'SA01', ebeln: '4500007776', ebelp: '00010', excl_reason: 'history currency' },
    { company_code: 'SA01', ebeln: '4500007777', ebelp: '00010', excl_reason: null }, // included, app missing
    { company_code: 'SA01', ebeln: '4500007778', ebelp: '00010', excl_reason: 'history currency 4500007778' },
  ];
  const counts = compareQ6LineKeys('SA01', appLines, referenceLines, reasons);
  assert.deepEqual(counts, {
    common: 2, appOnly: 2, referenceOnly: 3, appDuplicates: 1, referenceDuplicates: 1,
    referenceOnlyByReason: { INCLUDED: 1, OTHER: 1, 'history currency': 1 },
    appOnlyByState: { ACTIVE: 1, DELETED: 1 },
    appOnlyByReferenceReason: { NOT_IN_LEDGER: 2 },
  });
  const text = JSON.stringify(counts);
  for (const forbidden of ['4500007771', '4500007776', '4500007778', '98765.43', 'GBP', 'EUR', '2025-03']) {
    assert.ok(!text.includes(forbidden), `lineKeys output must not contain ${forbidden}`);
  }
});

test('Q6 lineKeys: mismatching company on synthetic sqlite carries exact counts; matching company has none', async () => {
  const db = await emptyDb();
  const { load_id, run_id } = await seedIdentity(db, { waers: 'GBP' });
  for (const company of ['SA02', 'SA03']) {
    await db.run(INSERT.into('jod.raw.T001').entries({ load_id, source: SOURCE, MANDT: '300', BUKRS: company, WAERS: 'GBP' }));
  }
  await db.run(INSERT.into('jod.raw.TCURX').entries({ load_id, source: SOURCE, CURRKEY: 'GBP', CURRDEC: 2 }));
  // SA01 matches both controls exactly (1 valued line each side). SA02's app has 3 valued lines:
  // 00010 common ACTIVE, 00020 common ACTIVE, 00030 app-only DELETED (LOEKZ L).
  await seedPo(db, load_id, { items: ['00010'] });
  await seedPo(db, load_id, { ebeln: '4500008801', company: 'SA02', items: ['00010', '00020'] });
  await seedPo(db, load_id, { ebeln: '4500008802', company: 'SA02', items: ['00010'], loekz: 'L' });
  await db.run('CREATE TABLE Q6_COMMITTED_T (COMP TEXT, BAS TEXT, CCY TEXT, N_LINES INTEGER, NET_TOT TEXT)');
  await db.run('CREATE TABLE Q6_OPEN_T (COMP TEXT, BAS TEXT, CCY TEXT, N_LINES INTEGER, NET_TOT TEXT)');
  for (const table of ['Q6_COMMITTED_T', 'Q6_OPEN_T']) {
    await db.run(`INSERT INTO ${table} VALUES `
      + "('SA01','DOCUMENT','GBP',1,'100.00'),('SA01','LOCAL','GBP',1,'100.00'),"
      + "('SA02','DOCUMENT','GBP',4,'999.00'),('SA02','LOCAL','GBP',4,'999.00')");
  }
  // Reference included population (TR_LINE_EXP) for SA02 in 2025: the 2 common keys, 2 reference-only
  // keys, plus out-of-cohort rows that must stay out (other year, other company).
  await refLineExp(db, [
    { bukrs: 'SA02', ebeln: '4500008801', ebelp: '00010' },
    { bukrs: 'SA02', ebeln: '4500008801', ebelp: '00020' },
    { bukrs: 'SA02', ebeln: '4500008803', ebelp: '00010' }, // reference-only
    { bukrs: 'SA02', ebeln: '4500008804', ebelp: '00010' }, // reference-only
    { bukrs: 'SA02', ebeln: '4500008805', ebelp: '00010', doc: '20240301' }, // prior year: out
    { bukrs: 'SA03', ebeln: '4500008806', ebelp: '00010' }, // other company: out
  ]);
  // TR_LEDGER reasons for the reference-only keys (catalogue strings from 30-ledger.sql).
  await refLedger(db, [
    { bukrs: 'SA02', ebeln: '4500008803', ebelp: '00010', excl: 'history currency' },
    { bukrs: 'SA02', ebeln: '4500008804', ebelp: '00010' }, // NULL reason -> INCLUDED
  ]);
  const columns = { company_code: 'COMP', basis: 'BAS', currency: 'CCY', count: 'N_LINES', total: 'NET_TOT' };
  const saved = cds.env.jod;
  cds.env.jod = { load: { controls: {
    committed_build: { relation: 'Q6_COMMITTED_T', columns },
    open_build: { relation: 'Q6_OPEN_T', columns },
  } } };
  try {
    const { exitCode, result } = await runDiagnostic(db, argsFor(run_id, [['--sections', 'q6']]), { refPrefix: '' });
    assert.equal(exitCode, 0, JSON.stringify(result));
    const companies = result.sections.q6.companies;
    assert.equal(companies.total, 2);
    assert.equal(companies.mismatched, 1);
    assert.deepEqual(companies.first.map((c) => c.company), ['SA02'], 'matching SA01 is not listed');
    assert.ok(!('lineKeys' in companies.first[0].committed), 'existing per-basis fields unchanged');
    assert.deepEqual(companies.first[0].lineKeys, {
      common: 2, appOnly: 1, referenceOnly: 2, appDuplicates: 0, referenceDuplicates: 0,
      referenceOnlyByReason: { INCLUDED: 1, 'history currency': 1 },
      appOnlyByState: { DELETED: 1 },
      appOnlyByReferenceReason: { NOT_IN_LEDGER: 1 },
    });
    const text = JSON.stringify(companies.first[0].lineKeys);
    for (const forbidden of ['4500008801', '4500008802', '4500008803', '4500008804', '100.00', '999.00', 'GBP', 'EUR']) {
      assert.ok(!text.includes(forbidden), `lineKeys output must not contain ${forbidden}`);
    }
    // A dropped TR_LINE_EXP is BLOCKED naming the relation, never a silent zero lineKeys.
    await db.run('DROP TABLE TR_LINE_EXP');
    const blocked = await runDiagnostic(db, argsFor(run_id, [['--sections', 'q6']]), { refPrefix: '' });
    assert.equal(blocked.exitCode, 2, JSON.stringify(blocked.result));
    assert.equal(blocked.result.sections.q6.status, 'BLOCKED');
    assert.equal(blocked.result.sections.q6.step, 'probe:TR_LINE_EXP');
  } finally {
    cds.env.jod = saved;
  }
});

test('Q6 lineKeys appOnlyByReferenceReason (pure): TR_LEDGER reason, INCLUDED for null, NOT_IN_LEDGER when absent, digit-bearing reads OTHER', () => {
  const line = (ebeln) => ({
    company_code: 'SA01', document_category: 'PO', document_date: '2025-03-15',
    net_document: '98765.43', currency_document: 'GBP', net_local: '1.00', currency_local: 'EUR',
    document_key: ebeln, line_key: '00010', item_state: 'ACTIVE',
  });
  const counts = compareQ6LineKeys('SA01',
    [line('4500009911'), line('4500009912'), line('4500009913'), line('4500009914')],
    [],
    [
      { company_code: 'SA01', ebeln: '4500009911', ebelp: '00010', excl_reason: 'history currency' },
      { company_code: 'SA01', ebeln: '4500009912', ebelp: '00010', excl_reason: null },
      // 4500009913 has no TR_LEDGER row at all
      { company_code: 'SA01', ebeln: '4500009914', ebelp: '00010', excl_reason: 'history currency 4500009914' },
    ]);
  assert.equal(counts.appOnly, 4);
  assert.deepEqual(counts.appOnlyByReferenceReason, { INCLUDED: 1, NOT_IN_LEDGER: 1, OTHER: 1, 'history currency': 1 });
  const text = JSON.stringify(counts);
  for (const forbidden of ['4500009911', '4500009912', '4500009913', '4500009914', '98765.43', 'GBP', 'EUR', '2025-03']) {
    assert.ok(!text.includes(forbidden), `appOnlyByReferenceReason output must not contain ${forbidden}`);
  }
});

test('Q6 lineKeys: app-only keys split by reference reason on synthetic sqlite; matching company unaffected', async () => {
  const db = await emptyDb();
  const { load_id, run_id } = await seedIdentity(db, { waers: 'GBP' });
  await db.run(INSERT.into('jod.raw.T001').entries({ load_id, source: SOURCE, MANDT: '300', BUKRS: 'SA02', WAERS: 'GBP' }));
  await db.run(INSERT.into('jod.raw.TCURX').entries({ load_id, source: SOURCE, CURRKEY: 'GBP', CURRDEC: 2 }));
  // SA01 matches both controls exactly. SA02 has 1 common key plus 3 app-only keys, and no
  // reference-only keys at all -- so the TR_LEDGER read below happens only because appOnly > 0.
  await seedPo(db, load_id, { items: ['00010'] });
  await seedPo(db, load_id, { ebeln: '4500008901', company: 'SA02', items: ['00010'] }); // common
  await seedPo(db, load_id, { ebeln: '4500008902', company: 'SA02', items: ['00010'] }); // app-only, excluded in reference
  await seedPo(db, load_id, { ebeln: '4500008903', company: 'SA02', items: ['00010'] }); // app-only, included (null reason)
  await seedPo(db, load_id, { ebeln: '4500008904', company: 'SA02', items: ['00010'] }); // app-only, never in TR_LEDGER
  await db.run('CREATE TABLE Q6_COMMITTED_T (COMP TEXT, BAS TEXT, CCY TEXT, N_LINES INTEGER, NET_TOT TEXT)');
  await db.run('CREATE TABLE Q6_OPEN_T (COMP TEXT, BAS TEXT, CCY TEXT, N_LINES INTEGER, NET_TOT TEXT)');
  for (const table of ['Q6_COMMITTED_T', 'Q6_OPEN_T']) {
    await db.run(`INSERT INTO ${table} VALUES `
      + "('SA01','DOCUMENT','GBP',1,'100.00'),('SA01','LOCAL','GBP',1,'100.00'),"
      + "('SA02','DOCUMENT','GBP',9,'999.00'),('SA02','LOCAL','GBP',9,'999.00')");
  }
  await refLineExp(db, [{ bukrs: 'SA02', ebeln: '4500008901', ebelp: '00010' }]);
  await refLedger(db, [
    { bukrs: 'SA02', ebeln: '4500008902', ebelp: '00010', excl: 'history currency' },
    { bukrs: 'SA02', ebeln: '4500008903', ebelp: '00010' }, // NULL reason -> INCLUDED
    // 4500008904 deliberately absent from TR_LEDGER -> NOT_IN_LEDGER
  ]);
  const columns = { company_code: 'COMP', basis: 'BAS', currency: 'CCY', count: 'N_LINES', total: 'NET_TOT' };
  const saved = cds.env.jod;
  cds.env.jod = { load: { controls: {
    committed_build: { relation: 'Q6_COMMITTED_T', columns },
    open_build: { relation: 'Q6_OPEN_T', columns },
  } } };
  try {
    const { exitCode, result } = await runDiagnostic(db, argsFor(run_id, [['--sections', 'q6']]), { refPrefix: '' });
    assert.equal(exitCode, 0, JSON.stringify(result));
    const companies = result.sections.q6.companies;
    assert.equal(companies.total, 2);
    assert.equal(companies.mismatched, 1);
    assert.deepEqual(companies.first.map((c) => c.company), ['SA02'], 'matching SA01 is not listed and unaffected');
    assert.deepEqual(companies.first[0].lineKeys, {
      common: 1, appOnly: 3, referenceOnly: 0, appDuplicates: 0, referenceDuplicates: 0,
      referenceOnlyByReason: {},
      appOnlyByState: { ACTIVE: 3 },
      appOnlyByReferenceReason: { INCLUDED: 1, NOT_IN_LEDGER: 1, 'history currency': 1 },
    });
    const text = JSON.stringify(companies.first[0].lineKeys);
    for (const forbidden of ['4500008901', '4500008902', '4500008903', '4500008904', '100.00', '999.00', 'GBP', 'EUR']) {
      assert.ok(!text.includes(forbidden), `lineKeys output must not contain ${forbidden}`);
    }
    // A digit-bearing reference reason for the previously-absent key is sanitized to OTHER on
    // the same sqlite path, never carried verbatim.
    await refLedger(db, [{ bukrs: 'SA02', ebeln: '4500008904', ebelp: '00010', excl: 'history currency 4500008904' }]);
    const sanitized = await runDiagnostic(db, argsFor(run_id, [['--sections', 'q6']]), { refPrefix: '' });
    assert.deepEqual(sanitized.result.sections.q6.companies.first[0].lineKeys.appOnlyByReferenceReason,
      { INCLUDED: 1, OTHER: 1, 'history currency': 1 });
    const sanitizedText = JSON.stringify(sanitized.result.sections.q6.companies.first[0].lineKeys);
    for (const forbidden of ['4500008904', 'history currency 4500008904', '999.00']) {
      assert.ok(!sanitizedText.includes(forbidden), `sanitized lineKeys output must not contain ${forbidden}`);
    }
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
