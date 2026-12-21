import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import cds from '@sap/cds';
import { loadSynthetic } from '../load/synthetic.ts';
import { clearUnpublished } from '../load/rebuild.ts';
import { JOBS } from '../load/run-now.ts';
import { buildPaid } from '../srv/core-paid.ts';
import { publishPaid, stagePaid } from '../srv/paid-publish.ts';
import { activeVersion } from '../srv/publish.ts';
import { grant, startServer } from './server.js';

const controls = [
  { company_code: 'S001', period: '2026-01', basis: 'DOCUMENT', currency: 'BHD', lines: 2, total: '110.000' },
  { company_code: 'S001', period: '2026-02', basis: 'DOCUMENT', currency: 'BHD', lines: 1, total: '-110.000' },
  { company_code: 'S001', period: '2026-03', basis: 'DOCUMENT', currency: 'BHD', lines: 1, total: '0' },
  { company_code: 'S001', period: '2026-04', basis: 'DOCUMENT', currency: 'BHD', lines: 1, total: '0' },
  { company_code: 'S001', period: '2026-01', basis: 'LOCAL', currency: 'JPY', lines: 2, total: '1100' },
  { company_code: 'S001', period: '2026-02', basis: 'LOCAL', currency: 'JPY', lines: 1, total: '-1100' },
  { company_code: 'S001', period: '2026-03', basis: 'LOCAL', currency: 'JPY', lines: 1, total: '0' },
  { company_code: 'S001', period: '2026-04', basis: 'LOCAL', currency: 'JPY', lines: 1, total: '0' },
  { company_code: 'S002', period: '2026-01', basis: 'DOCUMENT', currency: 'JPY', lines: 1, total: '1100' },
  { company_code: 'S002', period: '2026-01', basis: 'LOCAL', currency: 'BHD', lines: 1, total: '0.110' },
  { company_code: 'S002', period: '2026-02', basis: 'DOCUMENT', currency: 'JPY', lines: 1, total: '2200' },
  { company_code: 'S002', period: '2026-02', basis: 'LOCAL', currency: 'BHD', lines: 1, total: '0.220' },
];

const classControls = [
  { company_code: 'S001', period: '2026-01', basis: 'DOCUMENT', currency: 'BHD', entry_class: 'VENDOR_PAYMENT', lines: 1, total: '110.000' },
  { company_code: 'S001', period: '2026-01', basis: 'DOCUMENT', currency: 'BHD', entry_class: 'NON_CASH_21', lines: 1, total: '11.000' },
  { company_code: 'S001', period: '2026-02', basis: 'DOCUMENT', currency: 'BHD', entry_class: 'VENDOR_PAYMENT', lines: 1, total: '-110.000' },
  { company_code: 'S001', period: '2026-03', basis: 'DOCUMENT', currency: 'BHD', entry_class: 'DOWN_PAYMENT', lines: 1, total: '44.000' },
  { company_code: 'S001', period: '2026-04', basis: 'DOCUMENT', currency: 'BHD', entry_class: 'UNCLASSIFIED', lines: 1, total: '200.000' },
  { company_code: 'S001', period: '2026-01', basis: 'LOCAL', currency: 'JPY', entry_class: 'VENDOR_PAYMENT', lines: 1, total: '1100' },
  { company_code: 'S001', period: '2026-01', basis: 'LOCAL', currency: 'JPY', entry_class: 'NON_CASH_21', lines: 1, total: '110' },
  { company_code: 'S001', period: '2026-02', basis: 'LOCAL', currency: 'JPY', entry_class: 'VENDOR_PAYMENT', lines: 1, total: '-1100' },
  { company_code: 'S001', period: '2026-03', basis: 'LOCAL', currency: 'JPY', entry_class: 'DOWN_PAYMENT', lines: 1, total: '440' },
  { company_code: 'S001', period: '2026-04', basis: 'LOCAL', currency: 'JPY', entry_class: 'UNCLASSIFIED', lines: 1, total: '2000' },
  { company_code: 'S002', period: '2026-01', basis: 'DOCUMENT', currency: 'JPY', entry_class: 'VENDOR_PAYMENT', lines: 1, total: '1100' },
  { company_code: 'S002', period: '2026-01', basis: 'LOCAL', currency: 'BHD', entry_class: 'VENDOR_PAYMENT', lines: 1, total: '0.110' },
  { company_code: 'S002', period: '2026-02', basis: 'DOCUMENT', currency: 'JPY', entry_class: 'VENDOR_PAYMENT', lines: 1, total: '2200' },
  { company_code: 'S002', period: '2026-02', basis: 'LOCAL', currency: 'BHD', entry_class: 'VENDOR_PAYMENT', lines: 1, total: '0.220' },
];

test('Paid is built from SAP-shaped synthetic rows, published, scoped and period-exported', async (t) => {
  const app = await startServer({ viewer: { roles: ['DASH_Viewer'] } });
  t.after(app.stop);
  await grant(app.db, 'viewer', 'S001');
  const load_id = await loadSynthetic(app.db, 'paid');
  await app.db.run(cds.ql.UPDATE('jod.raw.BSAK').set({ WRBTR: '9999.00', DMBTR: '999.99' }).where({
    load_id, BELNR: '1500000007', BUZEI: '001',
  }));
  await buildPaid(app.db, load_id);
  const companyTwo = await app.db.run(cds.ql.SELECT.from('jod.core.PaidLines').where({ load_id, company_code: 'S002', basis: 'DOCUMENT' }));
  assert.deepEqual(companyTwo.map((row) => [row.month, row.payment_key, row.amount]).sort(), [
    ['2026-01', '0000000001', '1100.000000'],
    ['2026-02', '0000000003', '2200.000000'],
  ], 'partial payment uses posting month; ordinary clearing uses clearing month');
  await app.db.run(cds.ql.UPDATE('jod.core.PaidLines').set({ amount: '201.000000' }).where({
    load_id, company_code: 'S001', basis: 'DOCUMENT', currency: 'BHD', month: '2026-04', entry_class: 'UNCLASSIFIED',
  }));
  await assert.rejects(stagePaid(app.db, load_id, controls, classControls), /Paid class count or signed amount controls differ/);
  await app.db.run(cds.ql.UPDATE('jod.core.PaidLines').set({ amount: '200.000000' }).where({
    load_id, company_code: 'S001', basis: 'DOCUMENT', currency: 'BHD', month: '2026-04', entry_class: 'UNCLASSIFIED',
  }));
  const staged = await stagePaid(app.db, load_id, controls, classControls);
  assert.equal(staged.status, 'checked');
  await publishPaid(app.db, staged.version);

  const own = await app.call('viewer', 'paid/Lines?companies=S001');
  assert.equal(own.status, 200);
  const shown = own.body.value.map((row) => [row.basis, row.currency, row.month, row.entry_class, row.source_year, row.payment_key, row.line_key, row.event_key, row.amount])
    .sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
  assert.deepEqual(shown, [
    ['DOCUMENT', 'BHD', '2026-01', 'NON_CASH_21', '2026', '1500000005', '001', '1500000004', '11.000000'],
    ['DOCUMENT', 'BHD', '2026-01', 'VENDOR_PAYMENT', '2026', '1500000001', '001', '1500000001', '110.000000'],
    ['DOCUMENT', 'BHD', '2026-02', 'VENDOR_PAYMENT', '2026', '1500000001', '001', '1500000007', '-110.000000'],
    ['DOCUMENT', 'BHD', '2026-03', 'DOWN_PAYMENT', '2026', '1500000006', '001', '1500000006', '44.000000'],
    ['DOCUMENT', 'BHD', '2026-04', 'UNCLASSIFIED', '2026', '5100000010', '001', '1500000020', '200.000000'],
    ['LOCAL', 'JPY', '2026-01', 'NON_CASH_21', '2026', '1500000005', '001', '1500000004', '110.000000'],
    ['LOCAL', 'JPY', '2026-01', 'VENDOR_PAYMENT', '2026', '1500000001', '001', '1500000001', '1100.000000'],
    ['LOCAL', 'JPY', '2026-02', 'VENDOR_PAYMENT', '2026', '1500000001', '001', '1500000007', '-1100.000000'],
    ['LOCAL', 'JPY', '2026-03', 'DOWN_PAYMENT', '2026', '1500000006', '001', '1500000006', '440.000000'],
    ['LOCAL', 'JPY', '2026-04', 'UNCLASSIFIED', '2026', '5100000010', '001', '1500000020', '2000.000000'],
  ].sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b))));
  assert.equal(own.body.value.some((row) => ['1500000014', '1500000008', '5100000011'].includes(row.payment_key)), false,
    'requests, open on-account payments and ZR-cleared invoices are excluded');
  assert.equal((await app.call('viewer', 'paid/Lines?companies=S002')).status, 403);
  const csvResponse = await app.call('viewer', "paid/exportLines(companies='S001',date_from='2026-02',date_to='2026-02',format='csv',expected_version=1)?$format=json");
  assert.equal(csvResponse.status, 200);
  const csv = csvResponse.body;
  const csvRows = csv.replace(/^\uFEFF/, '').split('\r\n').filter((line) => line && !line.startsWith('# '));
  assert.equal(csvRows[0], 'company_code,month,basis,currency,entry_class,source_year,payment_key,line_key,event_key,amount');
  assert.deepEqual(csvRows.slice(1).sort(), [
    'S001,2026-02,DOCUMENT,BHD,VENDOR_PAYMENT,2026,1500000001,001,1500000007,-110.000',
    'S001,2026-02,LOCAL,JPY,VENDOR_PAYMENT,2026,1500000001,001,1500000007,-1100',
  ].sort(), 'export retains the original source key, reversal event key and currency precision');
  const downOnly = own.body.value.filter((row) => row.month === '2026-03');
  assert.equal(downOnly.length, 2, 'the down-payment-only month is published separately');
  assert.equal(own.body.value.some((row) => row.month === '2026-04' && row.entry_class === 'UNCLASSIFIED'), true,
    'a settlement-only month remains visible');
  const januaryExport = await app.call('viewer', "paid/exportLines(companies='S001',date_from='2026-01',date_to='2026-01',format='csv',expected_version=1)?$format=json");
  const januaryRows = januaryExport.body.replace(/^\uFEFF/, '').split('\r\n').filter((line) => line && !line.startsWith('# '));
  assert.deepEqual(januaryRows.slice(1).sort(), [
    'S001,2026-01,DOCUMENT,BHD,NON_CASH_21,2026,1500000005,001,1500000004,11.000',
    'S001,2026-01,DOCUMENT,BHD,VENDOR_PAYMENT,2026,1500000001,001,1500000001,110.000',
    'S001,2026-01,LOCAL,JPY,NON_CASH_21,2026,1500000005,001,1500000004,110',
    'S001,2026-01,LOCAL,JPY,VENDOR_PAYMENT,2026,1500000001,001,1500000001,1100',
  ].sort(), 'January export excludes the February reversal event');
  assert.equal((await app.call('viewer', "paid/exportLines(companies='S002',date_from='2026-01',date_to='2026-01',format='csv',expected_version=1)?$format=json")).status, 403);
});

test('Paid staging refusal reports missing class controls and differing groups as counts only', async (t) => {
  const app = await startServer({ viewer: { roles: ['DASH_Viewer'] } });
  t.after(app.stop);
  const load_id = await loadSynthetic(app.db, 'paid');
  await buildPaid(app.db, load_id);
  // No paid_classes reference configured: the stage refuses for missing independent class controls.
  await assert.rejects(stagePaid(app.db, load_id, controls, []), /No Paid class controls from the source/);
  // A non-empty class reference missing one group still reports the counts-only diagnostic, never a bare
  // yes/no and never a business value.
  const missingClass = classControls.filter((row) => !(row.company_code === 'S001' && row.period === '2026-01'
    && row.basis === 'DOCUMENT' && row.currency === 'BHD' && row.entry_class === 'NON_CASH_21'));
  await assert.rejects(stagePaid(app.db, load_id, controls, missingClass), (error) => {
    assert.match(error.message, /^Paid class count or signed amount controls differ \(sourceClassControls=13; /);
    assert.match(error.message, /ALL groups=14 onlySource=0 onlyApp=1 countMismatch=0 amountMismatch=0 sourceLines=13 appLines=14/);
    assert.match(error.message, /NON_CASH_21\/DOCUMENT groups=1 onlySource=0 onlyApp=1 countMismatch=0 amountMismatch=0 sourceLines=0 appLines=1/);
    assert.doesNotMatch(error.message, /S001|S002|BHD|JPY|2026-0|15000000/);
    return true;
  });
  // One signed amount differs: only counts and fixed rule labels appear, never the amount or keys.
  await app.db.run(cds.ql.UPDATE('jod.core.PaidLines').set({ amount: '201.000000' }).where({
    load_id, company_code: 'S001', basis: 'DOCUMENT', currency: 'BHD', month: '2026-04', entry_class: 'UNCLASSIFIED',
  }));
  await assert.rejects(stagePaid(app.db, load_id, controls, classControls), (error) => {
    assert.match(error.message, /sourceClassControls=14; ALL groups=14 onlySource=0 onlyApp=0 countMismatch=0 amountMismatch=1 sourceLines=14 appLines=14/);
    assert.match(error.message, /UNCLASSIFIED\/DOCUMENT groups=1 onlySource=0 onlyApp=0 countMismatch=0 amountMismatch=1 sourceLines=1 appLines=1/);
    assert.doesNotMatch(error.message, /S001|BHD|201\.000/);
    return true;
  });
  await app.db.run(cds.ql.UPDATE('jod.core.PaidLines').set({ amount: '200.000000' }).where({
    load_id, company_code: 'S001', basis: 'DOCUMENT', currency: 'BHD', month: '2026-04', entry_class: 'UNCLASSIFIED',
  }));
  // One extra source-only class control: onlySource=1, app-only=0, both line counts named.
  const extraSource = { company_code: 'S001', period: '2026-06', basis: 'DOCUMENT', currency: 'BHD', entry_class: 'UNCLASSIFIED', lines: 1, total: '0' };
  await assert.rejects(stagePaid(app.db, load_id, controls, [...classControls, extraSource]), (error) => {
    assert.match(error.message, /sourceClassControls=15; ALL groups=15 onlySource=1 onlyApp=0 countMismatch=0 amountMismatch=0 sourceLines=15 appLines=14/);
    assert.match(error.message, /UNCLASSIFIED\/DOCUMENT groups=2 onlySource=1 onlyApp=0 countMismatch=0 amountMismatch=0 sourceLines=2 appLines=1/);
    assert.doesNotMatch(error.message, /S001|BHD|2026-06/);
    return true;
  });
  // A mis-mapped reference label (not a Paid class/basis) is printed as OTHER, never as the raw value.
  await assert.rejects(stagePaid(app.db, load_id, controls, [
    ...classControls, { ...extraSource, entry_class: 'BHD-EUR', basis: 'EUR' },
  ]), (error) => {
    assert.match(error.message, /OTHER\/OTHER groups=1 onlySource=1 onlyApp=0/);
    assert.doesNotMatch(error.message, /BHD-EUR|EUR|S001/);
    return true;
  });
  // One shared class control has a different line count with the same signed total: countMismatch=1.
  const wrongCount = classControls.map((row) => row.company_code === 'S001' && row.period === '2026-01'
    && row.basis === 'DOCUMENT' && row.currency === 'BHD' && row.entry_class === 'VENDOR_PAYMENT'
    ? { ...row, lines: 2 } : row);
  await assert.rejects(stagePaid(app.db, load_id, controls, wrongCount), (error) => {
    assert.match(error.message, /sourceClassControls=14; ALL groups=14 onlySource=0 onlyApp=0 countMismatch=1 amountMismatch=0 sourceLines=15 appLines=14/);
    assert.match(error.message, /VENDOR_PAYMENT\/DOCUMENT groups=4 onlySource=0 onlyApp=0 countMismatch=1 amountMismatch=0 sourceLines=5 appLines=4/);
    assert.doesNotMatch(error.message, /S001|BHD/);
    return true;
  });
});

test('the Paid job refuses empty independent source controls and keeps a good version live', async (t) => {
  const app = await startServer({ viewer: { roles: ['DASH_Viewer'] } });
  t.after(app.stop);
  const db = app.db;
  const paidJob = JOBS.find((job) => job.measure === 'paid');
  assert.ok(paidJob, 'the paid job is wired in run-now');
  const source = (totals, classes) => ({
    read: async (name) => (name === 'paid' ? totals : name === 'paid_classes' ? classes : []),
  });
  const ctx = (load_id) => ({ db, load_id, year: '2026', client: '300', run_id: randomUUID() });

  // (a) All-undated fixture: no document posting date and no clearing date is present, so the build lists
  // the undated events and counts no PaidLines. Empty control sets must refuse rather than let the
  // count-only markers make both sides look present and publish.
  const allUndated = await loadSynthetic(db, 'paid');
  await db.run(cds.ql.UPDATE('jod.raw.BKPF').set({ BUDAT: '00000000' }).where({ load_id: allUndated }));
  await db.run(cds.ql.UPDATE('jod.raw.BSAK').set({ AUGDT: '00000000' }).where({ load_id: allUndated }));
  const { exceptions } = await buildPaid(db, allUndated);
  assert.ok(exceptions.length > 0, 'the build lists the undated events');
  assert.equal(exceptions.every((exception) => exception.code === 'blank_mandatory_date'), true);
  assert.equal((await db.run(cds.ql.SELECT.from('jod.core.PaidLines').where({ load_id: allUndated }))).length, 0,
    'the build counts zero Paid lines');
  const before = await paidJob.run(db, allUndated, source([], []), ctx(allUndated))
    .then((staged) => ({ staged }), (error) => ({ error }));
  assert.equal(before.staged, undefined,
    `the job must refuse instead of staging (got status ${before.staged?.status})`);
  assert.match(before.error.message, /No Paid control totals from the source/);
  assert.equal(await activeVersion(db, 'paid'), null, 'nothing was published');

  // (b) Each required set absent separately is refused with its own message.
  const noTotals = await loadSynthetic(db, 'paid');
  await assert.rejects(paidJob.run(db, noTotals, source([], classControls), ctx(noTotals)),
    /No Paid control totals from the source/);
  const noClasses = await loadSynthetic(db, 'paid');
  await assert.rejects(paidJob.run(db, noClasses, source(controls, []), ctx(noClasses)),
    /No Paid class controls from the source/);

  // (c) An established good version stays live through a refused run in the same database.
  const good = await loadSynthetic(db, 'paid');
  const published = await paidJob.run(db, good, source(controls, classControls), ctx(good));
  assert.equal(published.status, 'checked');
  await paidJob.publish(db, published.version);
  assert.equal(await activeVersion(db, 'paid'), published.version);
  const refused = await loadSynthetic(db, 'paid');
  await db.run(cds.ql.UPDATE('jod.raw.BKPF').set({ BUDAT: '00000000' }).where({ load_id: refused }));
  await db.run(cds.ql.UPDATE('jod.raw.BSAK').set({ AUGDT: '00000000' }).where({ load_id: refused }));
  await assert.rejects(paidJob.run(db, refused, source([], []), ctx(refused)),
    /No Paid control totals from the source/);
  assert.equal(await activeVersion(db, 'paid'), published.version, 'the live version is untouched');

  // (d) A positive case through the job with matching controls still stages checked and publishes.
  const next = await loadSynthetic(db, 'paid');
  const staged = await paidJob.run(db, next, source(controls, classControls), ctx(next));
  assert.equal(staged.status, 'checked');
  await paidJob.publish(db, staged.version);
  assert.equal(await activeVersion(db, 'paid'), staged.version);

  // (e) A count or signed-money mismatch through the job still never stages checked.
  const wrongCount = await loadSynthetic(db, 'paid');
  const countClasses = classControls.map((row) => row.company_code === 'S001' && row.period === '2026-01'
    && row.basis === 'DOCUMENT' && row.currency === 'BHD' && row.entry_class === 'VENDOR_PAYMENT'
    ? { ...row, lines: row.lines + 1 } : row);
  await assert.rejects(paidJob.run(db, wrongCount, source(controls, countClasses), ctx(wrongCount)),
    /Paid class count or signed amount controls differ/);
  const wrongMoney = await loadSynthetic(db, 'paid');
  const moneyTotals = controls.map((row) => row.company_code === 'S001' && row.period === '2026-01'
    && row.basis === 'DOCUMENT' && row.currency === 'BHD' ? { ...row, total: '111.000' } : row);
  const mismatch = await paidJob.run(db, wrongMoney, source(moneyTotals, classControls), ctx(wrongMoney));
  assert.notEqual(mismatch.status, 'checked');
  assert.equal(mismatch.status, 'failed');
  assert.equal(await activeVersion(db, 'paid'), staged.version, 'a mismatch does not change the live version');
});

test('Paid refuses a reversal reference outside its load', async (t) => {
  const app = await startServer({ viewer: { roles: ['DASH_Viewer'] } });
  t.after(app.stop);
  const load_id = await loadSynthetic(app.db, 'paid');
  // The synthetic row is changed in this transaction to a reference that cannot be resolved.
  await app.db.run(cds.ql.UPDATE('jod.raw.BKPF').set({ STBLG: '9999999999' }).where({ load_id, BELNR: '1500000007' }));
  await assert.rejects(buildPaid(app.db, load_id), /Paid reversal/);
});

test('Paid retains signed settlements without an exact-year clearing header', async (t) => {
  const app = await startServer({ viewer: { roles: ['DASH_Viewer'] } });
  t.after(app.stop);
  const load_id = await loadSynthetic(app.db, 'paid');
  await app.db.run(cds.ql.DELETE.from('jod.raw.BSAK').where({ load_id, BELNR: '1500000020', BUZEI: '001' }));
  await app.db.run(cds.ql.UPDATE('jod.raw.BKPF').set({ GJAHR: '2025', BLART: 'ZR' }).where({ load_id, BELNR: '1500000020' }));
  await app.db.run(cds.ql.UPDATE('jod.raw.BSAK').set({ AUGBL: '1500000030' }).where({ load_id, BELNR: '5100000011' }));
  await buildPaid(app.db, load_id);
  const rows = await app.db.run(cds.ql.SELECT.from('jod.core.PaidLines').where({
    load_id, company_code: 'S001', basis: 'DOCUMENT', currency: 'BHD', month: '2026-04', entry_class: 'UNCLASSIFIED',
  }));
  assert.deepEqual(rows.map((row) => [row.payment_key, row.event_key, row.amount]).sort(), [
    ['5100000010', '1500000020', '200.000000'],
    ['5100000011', '1500000030', '300.000000'],
  ], 'wrong-year ZR headers and absent headers do not suppress or relabel signed settlements');
});

test('Paid uses the original line clearing date when the linked reversal header is undated', async (t) => {
  const app = await startServer({ viewer: { roles: ['DASH_Viewer'] } });
  t.after(app.stop);
  const load_id = await loadSynthetic(app.db, 'paid');
  await app.db.run(cds.ql.UPDATE('jod.raw.BKPF').set({ BUDAT: '00000000' }).where({ load_id, BELNR: '1500000007' }));
  await app.db.run(cds.ql.UPDATE('jod.raw.BKPF').set({ STBLG: '1500000099' }).where({ load_id, BELNR: '1500000008' }));
  await app.db.run(cds.ql.UPDATE('jod.raw.BSAK').set({ AUGDT: '20260320' }).where({ load_id, BELNR: '1500000008' }));
  await app.db.run(cds.ql.DELETE.from('jod.raw.BSAK').where({ load_id, BELNR: '1500000001' }));
  const sourceLine = (BUZEI, BSCHL, SHKZG, AUGDT, WRBTR, DMBTR) => ({
    load_id, source: 'synthetic', MANDT: '300', BUKRS: 'S001', LIFNR: '0000900001', UMSKZ: '', AUGDT,
    AUGBL: '1500000007', GJAHR: '2026', BELNR: '1500000001', BUZEI, BSCHL, SHKZG, WAERS: 'BHD', WRBTR,
    WMWST: '0', DMBTR, MWSTS: '0', EBELN: '', EBELP: '', MWSKZ: '', REBZG: '', WSKTO: '0',
  });
  await app.db.run(cds.ql.INSERT.into('jod.raw.BSAK').entries([
    sourceLine('000', '31', 'H', '20260201', '9000.00', '90.00'),
    sourceLine('001', '25', 'S', '20260310', '1100.00', '11.00'),
    sourceLine('002', '25', 'S', '20260410', '500.00', '5.00'),
  ]));
  await buildPaid(app.db, load_id);
  const rows = await app.db.run(cds.ql.SELECT.from('jod.core.PaidLines').where({
    load_id, company_code: 'S001', basis: 'DOCUMENT', currency: 'BHD', entry_class: 'VENDOR_PAYMENT',
  }));
  assert.deepEqual(rows.map((row) => [row.month, row.payment_key, row.event_key, row.amount]).sort(), [
    ['2026-01', '1500000001', '1500000001', '110.000000'],
    ['2026-01', '1500000001', '1500000001', '50.000000'],
    ['2026-02', '1500000008', '1500000008', '110.000000'],
    ['2026-03', '1500000001', '1500000007', '-110.000000'],
    ['2026-03', '1500000001', '1500000007', '-50.000000'],
    ['2026-03', '1500000008', '1500000099', '-110.000000'],
  ], 'one shared fallback comes from eligible lines, excluding the earlier invoice line');
});

test('Paid refuses same-number reversal targets with different fiscal years', async (t) => {
  const app = await startServer({ viewer: { roles: ['DASH_Viewer'] } });
  t.after(app.stop);
  const load_id = await loadSynthetic(app.db, 'paid');
  await app.db.run(cds.ql.INSERT.into('jod.raw.BKPF').entries({
    load_id, source: 'synthetic', MANDT: '300', BUKRS: 'S001', BELNR: '1500000007', GJAHR: '2027',
    BLART: 'ZP', BUDAT: '20260320', WAERS: 'BHD', AWTYP: 'BKPF', AWKEY: '', STBLG: '1500000001',
  }));
  await assert.rejects(buildPaid(app.db, load_id), /multiple reversal targets/);
});

// On QAS FY2025 every KZ payment with a reversal (274) is reversed by a KA document that is not earlier and links back; ZP by ZP (962).
const paidLines = async (db, load_id) => (await db.run(cds.ql.SELECT.from('jod.core.PaidLines').where({ load_id })))
  .map((row) => [row.company_code, row.basis, row.currency, row.month, row.entry_class, row.payment_key, row.event_key, row.amount].join('|')).sort();

test('a KZ payment reversed by a KA document is built exactly like a ZP payment reversed by a ZP document', async (t) => {
  const app = await startServer({ viewer: { roles: ['DASH_Viewer'] } });
  t.after(app.stop);
  const base = await loadSynthetic(app.db, 'paid');
  await buildPaid(app.db, base);
  const expected = await paidLines(app.db, base);
  const other = await loadSynthetic(app.db, 'paid');
  await app.db.run(cds.ql.UPDATE('jod.raw.BKPF').set({ BLART: 'KZ' }).where({ load_id: other, BELNR: '1500000001' }));
  await app.db.run(cds.ql.UPDATE('jod.raw.BKPF').set({ BLART: 'KA' }).where({ load_id: other, BELNR: '1500000007' }));
  await buildPaid(app.db, other);
  // Same rows with the other load id (only the load id differs).
  assert.deepEqual(await paidLines(app.db, other), expected);
  assert.ok(expected.some((line) => line.includes('1500000007')), 'the reversal event is there, so the check is not empty');
});

test('a KA reversal dated before its KZ payment is refused; on the same day it is accepted', async (t) => {
  const app = await startServer({ viewer: { roles: ['DASH_Viewer'] } });
  t.after(app.stop);
  const make = async (budat) => {
    const load_id = await loadSynthetic(app.db, 'paid');
    await app.db.run(cds.ql.UPDATE('jod.raw.BKPF').set({ BLART: 'KZ' }).where({ load_id, BELNR: '1500000001' }));
    await app.db.run(cds.ql.UPDATE('jod.raw.BKPF').set({ BLART: 'KA', BUDAT: budat }).where({ load_id, BELNR: '1500000007' })); // the payment was posted 15 Jan
    return load_id;
  };
  await assert.rejects(buildPaid(app.db, await make('20260105')), /dated before its payment/);
  const same = await make('20260115');
  await buildPaid(app.db, same);
  const lines = await paidLines(app.db, same);
  assert.ok(lines.some((line) => line.includes('|1500000001|1500000001|')) && lines.some((line) => line.includes('|1500000001|1500000007|')), 'posted by the payment, reversed by the KA document');
});

test('Paid still refuses a reversal by another document type, a ZP reversed by KA, and a KA that does not link back', async (t) => {
  const app = await startServer({ viewer: { roles: ['DASH_Viewer'] } });
  t.after(app.stop);
  const fresh = async (mutate) => {
    const load_id = await loadSynthetic(app.db, 'paid');
    await mutate(load_id);
    return load_id;
  };
  const set = (load_id, belnr, values) => app.db.run(cds.ql.UPDATE('jod.raw.BKPF').set(values).where({ load_id, BELNR: belnr }));
  await assert.rejects(buildPaid(app.db, await fresh(async (id) => { await set(id, '1500000001', { BLART: 'KZ' }); await set(id, '1500000007', { BLART: 'KR' }); })), /not a payment document/);
  await assert.rejects(buildPaid(app.db, await fresh(async (id) => { await set(id, '1500000007', { BLART: 'KA' }); })), /not a payment document/, 'ZP is reversed by ZP only');
  await assert.rejects(buildPaid(app.db, await fresh(async (id) => { await set(id, '1500000001', { BLART: 'KZ' }); await set(id, '1500000007', { BLART: 'KA', STBLG: '' }); })), /link back|contradictory|does not link/);
});

test('Paid lists a blank document currency, mandatory date or document type instead of guessing', async (t) => {
  const app = await startServer({ viewer: { roles: ['DASH_Viewer'] } });
  t.after(app.stop);
  const load_id = await loadSynthetic(app.db, 'paid');
  await app.db.run(cds.ql.UPDATE('jod.raw.BSAK').set({ WAERS: '' }).where({ load_id, BELNR: '1500000001', BUZEI: '001' }));
  await app.db.run(cds.ql.UPDATE('jod.raw.BKPF').set({ BUDAT: '00000000' }).where({ load_id, BELNR: '1500000006' }));
  await app.db.run(cds.ql.UPDATE('jod.raw.BKPF').set({ BLART: '' }).where({ load_id, BELNR: '1500000004' }));
  const { exceptions } = await buildPaid(app.db, load_id);
  const codes = exceptions.map((exception) => exception.code);
  for (const code of ['blank_document_currency', 'blank_mandatory_date', 'blank_document_type']) assert.ok(codes.includes(code), code);
  // D1: a blank document currency is never counted on any basis, not even on its dated reversal event.
  const rows = await app.db.run(cds.ql.SELECT.from('jod.core.PaidLines').where({ load_id, payment_key: '1500000001', line_key: '001' }));
  assert.deepEqual(rows, []);
  // The local amount is still known and is reported so the local control can be taken down exactly.
  const blank = exceptions.find((exception) => exception.code === 'blank_document_currency');
  assert.equal(blank.contributions.some((item) => item.basis === 'LOCAL' && item.currency === 'JPY' && item.amount !== '0'), true);
  assert.equal(blank.contributions.some((item) => item.basis === 'UNVALUED' && item.currency === 'XXX'), true);
});

test('a source line is emitted once per event even when its clearing group would repeat it', async (t) => {
  // The fixture's payment 1500000001 is cleared by 1500000007, the same document that reverses it: Loop B emits the
  // reversal event and Loop C would emit it again. Before the ownership set this was a duplicate row key.
  const app = await startServer({ viewer: { roles: ['DASH_Viewer'] } });
  t.after(app.stop);
  const load_id = await loadSynthetic(app.db, 'paid');
  await buildPaid(app.db, load_id);
  const rows = await app.db.run(cds.ql.SELECT.from('jod.core.PaidLines').where({
    load_id, company_code: 'S001', basis: 'DOCUMENT', payment_key: '1500000001', line_key: '001',
  }));
  assert.deepEqual(rows.map((row) => row.event_key).sort(), ['1500000001', '1500000007'], 'posting and reversal, once each');
});

test('a clearing group with no eligible payment items neither hides a clearing-only settlement nor repeats an owned line', async (t) => {
  // 1500000005/001 is cleared by 1500000004 (AB): that header's own line is not a payment item, so nothing there is
  // owned and the clearing-only line must still surface as a settlement. The payment 1500000001 names 1500000007 as
  // its reversal and is cleared by it, but 1500000007 is not in the load: that clearing group has no header and no
  // eligible items, so only the ownership set keeps the already-emitted reversal event from being written again.
  const app = await startServer({ viewer: { roles: ['DASH_Viewer'] } });
  t.after(app.stop);
  const load_id = await loadSynthetic(app.db, 'paid');
  await app.db.run(cds.ql.DELETE.from('jod.raw.BSAK').where({ load_id, BELNR: '1500000007', BUZEI: '001' }));
  await app.db.run(cds.ql.DELETE.from('jod.raw.BKPF').where({ load_id, BELNR: '1500000007' }));
  await buildPaid(app.db, load_id);
  const lines = (payment_key) => app.db.run(cds.ql.SELECT.from('jod.core.PaidLines').where({
    load_id, company_code: 'S001', basis: 'DOCUMENT', payment_key,
  }));
  assert.deepEqual((await lines('1500000001')).map((row) => row.event_key).sort(),
    ['1500000001', '1500000007'], 'posting and reversal, once each: the headerless clearing group adds no third row');
  assert.deepEqual((await lines('1500000005')).map((row) => [row.line_key, row.event_key]),
    [['001', '1500000004']], 'the clearing-only line is a settlement, not dropped');
});

test('Paid treats a currency with no TCURX row as two places and ignores TCURX rows for currencies it does not use', async (t) => {
  const app = await startServer({ viewer: { roles: ['DASH_Viewer'] } });
  t.after(app.stop);
  const load_id = await loadSynthetic(app.db, 'paid');
  // TCURX lists only the exceptions: EUR has no row. Here no used currency has a row, and QAS-style junk keys sit in the table.
  await app.db.run(cds.ql.DELETE.from('jod.raw.TCURX').where({ load_id }));
  await app.db.run(cds.ql.INSERT.into('jod.raw.TCURX').entries({ load_id, source: 'synthetic', CURRKEY: '11', CURRDEC: 11 }));
  await buildPaid(app.db, load_id);
  const lines = await app.db.run(cds.ql.SELECT.from('jod.core.PaidLines').where({ load_id, company_code: 'S002', basis: 'DOCUMENT' }));
  assert.ok(lines.length > 0);
  assert.deepEqual(lines.map((row) => row.amount).sort(), ['11.000000', '22.000000'], 'read as two places: the stored 11.00 and 22.00 stay 11 and 22');
});

// A reversed payment is two source lines: the posting event and the reversal event. The source's own
// totals therefore hold one group per event. When a document currency is blank the source has no
// document-currency group for it at all, so the pinned controls are used without those groups (the
// payment's January BHD group keeps only the non-cash line, and its February one goes).
const blankCurrencyControls = controls
  .filter((row) => !(row.company_code === 'S001' && row.period === '2026-02' && row.basis === 'DOCUMENT' && row.currency === 'BHD'))
  .map((row) => row.company_code === 'S001' && row.period === '2026-01' && row.basis === 'DOCUMENT' && row.currency === 'BHD'
    ? { ...row, lines: 1, total: '0' } : row);
const blankCurrencyClasses = classControls.filter((row) =>
  !(row.company_code === 'S001' && row.currency === 'BHD' && row.entry_class === 'VENDOR_PAYMENT' && ['2026-01', '2026-02'].includes(row.period)));

test('a reversed payment with a blank document currency lists both events and stages and publishes', async (t) => {
  const app = await startServer({ viewer: { roles: ['DASH_Viewer'] } });
  t.after(app.stop);
  const load_id = await loadSynthetic(app.db, 'paid');
  await app.db.run(cds.ql.UPDATE('jod.raw.BSAK').set({ WAERS: '' }).where({ load_id, BELNR: '1500000001', BUZEI: '001' }));
  const { exceptions } = await buildPaid(app.db, load_id);
  const listed = exceptions.filter((exception) => exception.code === 'blank_document_currency');
  assert.equal(listed.length, 2, 'one report entry per event: posting and reversal');
  assert.deepEqual(listed.flatMap((exception) => exception.contributions
    .filter((item) => item.set === 'total' && item.basis === 'LOCAL').map((item) => [item.period, item.amount])).sort(),
    [['2026-01', '1100'], ['2026-02', '-1100']], 'both events contribute their own local amount');
  assert.deepEqual(listed.flatMap((exception) => exception.contributions
    .filter((item) => item.set === 'total' && item.basis === 'UNVALUED').map((item) => [item.period, item.currency])).sort(),
    [['2026-01', 'XXX'], ['2026-02', 'XXX']], 'the document basis is never valued');
  const staged = await stagePaid(app.db, load_id, blankCurrencyControls, blankCurrencyClasses, { exceptions });
  assert.equal(staged.status, 'checked');
  await publishPaid(app.db, staged.version);
  assert.equal(await activeVersion(app.db, 'paid'), staged.version);
  // The report holds each event once (aggregated per code and company), never a doubled row.
  const notes = await app.db.run(cds.ql.SELECT.from('jod.core.DataNotes').where({ load_id, measure: 'paid', reason: 'blank_document_currency' }));
  assert.deepEqual(notes.map((note) => [note.company_code, note.items]), [['S001', 2]]);
});

test('a blank posting date on a reversed payment never flips the pair: undated event listed, reversal counted, pinned controls hold', async (t) => {
  const app = await startServer({ viewer: { roles: ['DASH_Viewer'] } });
  t.after(app.stop);
  const good = await loadSynthetic(app.db, 'paid');
  await buildPaid(app.db, good);
  const first = await stagePaid(app.db, good, controls, classControls);
  assert.equal(first.status, 'checked');
  await publishPaid(app.db, first.version);

  const held = await loadSynthetic(app.db, 'paid');
  await app.db.run(cds.ql.UPDATE('jod.raw.BKPF').set({ BUDAT: '00000000' }).where({ load_id: held, BELNR: '1500000001' }));
  const { exceptions } = await buildPaid(app.db, held);
  const listed = exceptions.filter((exception) => exception.code === 'blank_mandatory_date');
  assert.equal(listed.length, 1, 'the undated posting event is listed');
  assert.equal(listed[0].contributions.every((item) => item.basis === 'UNVALUED'), true);
  const rows = await app.db.run(cds.ql.SELECT.from('jod.core.PaidLines').where({ load_id: held, payment_key: '1500000001', line_key: '001' }));
  assert.deepEqual(rows.map((row) => [row.month, row.event_key, row.amount]).sort(),
    [['2026-02', '1500000007', '-110.000000'], ['2026-02', '1500000007', '-1100.000000']],
    'the payment is still the original and the reversal is its one counted event');
  // A payment with no posting month cannot be placed in the pinned January control: the stage holds and the last good stays live.
  await assert.rejects(stagePaid(app.db, held, controls, classControls, { exceptions }), /Paid class count or signed amount controls differ/);
  assert.equal(await activeVersion(app.db, 'paid'), first.version, 'the published version is untouched');

  // Against the source's own January totals for the undated line (no group for it), it reconciles and publishes.
  const undatedControls = controls.map((row) => row.company_code === 'S001' && row.period === '2026-01'
    ? { ...row, lines: row.lines - 1, total: '0' } : row);
  const undatedClasses = classControls.filter((row) => !(row.company_code === 'S001' && row.period === '2026-01' && row.entry_class === 'VENDOR_PAYMENT'));
  const reconciled = await loadSynthetic(app.db, 'paid');
  await app.db.run(cds.ql.UPDATE('jod.raw.BKPF').set({ BUDAT: '00000000' }).where({ load_id: reconciled, BELNR: '1500000001' }));
  const { exceptions: undatedExceptions } = await buildPaid(app.db, reconciled);
  const staged = await stagePaid(app.db, reconciled, undatedControls, undatedClasses, { exceptions: undatedExceptions });
  assert.equal(staged.status, 'checked');
  await publishPaid(app.db, staged.version);
  assert.equal(await activeVersion(app.db, 'paid'), staged.version);
});

test('a present Paid date in year 0000 stops as malformed instead of counting a month that never was', async (t) => {
  const app = await startServer({ viewer: { roles: ['DASH_Viewer'] } });
  t.after(app.stop);
  const budat = await loadSynthetic(app.db, 'paid');
  await app.db.run(cds.ql.UPDATE('jod.raw.BKPF').set({ BUDAT: '00000101' }).where({ load_id: budat, BELNR: '1500000001' }));
  await assert.rejects(buildPaid(app.db, budat), (error) =>
    error.code === 'malformed_value' && error.records[0].field_name === 'BUDAT' && error.records[0].value === '00000101'
    && error.records[0].document === '1500000001');
  assert.deepEqual(await app.db.run(cds.ql.SELECT.from('jod.core.PaidLines').where({ load_id: budat })), [],
    'a stopped build writes no Paid lines');
  const augdt = await loadSynthetic(app.db, 'paid');
  await app.db.run(cds.ql.UPDATE('jod.raw.BSAK').set({ AUGDT: '00000101' }).where({ load_id: augdt, BELNR: '1500000001' }));
  await assert.rejects(buildPaid(app.db, augdt), (error) =>
    error.code === 'malformed_value' && error.records[0].field_name === 'AUGDT' && error.records[0].value === '00000101');
  assert.deepEqual(await app.db.run(cds.ql.SELECT.from('jod.core.PaidLines').where({ load_id: augdt })), [],
    'a stopped build writes no Paid lines');
});

test('an undecidable reversed pair stops with each header\'s own date state, and writes nothing', async (t) => {
  const app = await startServer({ viewer: { roles: ['DASH_Viewer'] } });
  t.after(app.stop);
  const load_id = await loadSynthetic(app.db, 'paid');
  // No clearing link (the source line's AUGBL/AUGDT are cleared) and one header date blank: neither link nor date can tell
  // the payment from its reversal, so the pair must stop instead of guessing.
  await app.db.run(cds.ql.UPDATE('jod.raw.BSAK').set({ AUGBL: '', AUGDT: '' }).where({ load_id, BELNR: '1500000001', BUZEI: '001' }));
  await app.db.run(cds.ql.UPDATE('jod.raw.BKPF').set({ BUDAT: '00000000' }).where({ load_id, BELNR: '1500000007' }));
  let problem;
  await assert.rejects(buildPaid(app.db, load_id), (error) => {
    problem = error;
    return error.code === 'blank_mandatory_date';
  });
  // Each header is reported with its own date: the dated one is never marked blank because its partner is.
  assert.deepEqual(Object.fromEntries(problem.records.map((record) => [record.document, record.value])), {
    '1500000001': '2026-01-15',
    '1500000007': '(blank)',
  });
  assert.deepEqual(await app.db.run(cds.ql.SELECT.from('jod.core.PaidLines').where({ load_id })), [],
    'a stopped pair writes no Paid lines');
});

test('a rebuild writes each listed event once, not doubled', async (t) => {
  const app = await startServer({ viewer: { roles: ['DASH_Viewer'] } });
  t.after(app.stop);
  const load_id = await loadSynthetic(app.db, 'paid');
  await app.db.run(cds.ql.UPDATE('jod.raw.BSAK').set({ WAERS: '' }).where({ load_id, BELNR: '1500000001', BUZEI: '001' }));
  const notes = () => app.db.run(cds.ql.SELECT.from('jod.core.DataNotes').where({ load_id, measure: 'paid' }).orderBy('reason'));
  const firstBuild = await buildPaid(app.db, load_id);
  await stagePaid(app.db, load_id, blankCurrencyControls, blankCurrencyClasses, { exceptions: firstBuild.exceptions });
  const before = await notes();
  assert.equal(before.length > 0, true);
  await clearUnpublished(app.db, load_id, 'paid');
  assert.deepEqual(await notes(), [], 'the rebuild clears the earlier report');
  const secondBuild = await buildPaid(app.db, load_id);
  assert.deepEqual(secondBuild.exceptions, firstBuild.exceptions, 'the same rows are listed');
  await stagePaid(app.db, load_id, blankCurrencyControls, blankCurrencyClasses, { exceptions: secondBuild.exceptions });
  assert.deepEqual(await notes(), before, 'written once each, not doubled');
});

// Fiscal-year attribution demonstrations for the OPEN decision in docs/runbooks/paid-oracle-classes.md
// ("Decision needed: event-date FY vs source-document cohort"). No rule is changed here: each test pins
// what the current buildPaid does when a load holds the rows the GJAHR-filtered loader (load/plan.ts:
// mandtYear for BKPF/BSIK/BSAK) would supply for that source year. Each case builds the two year loads
// the current loader would make, so "supplied exactly once" is measured across loads, not within one.

const fyLoad = async (db) => {
  const load_id = await loadSynthetic(db, 'paid');
  for (const table of ['BSAK', 'BSIK', 'BKPF']) {
    await db.run(cds.ql.DELETE.from(`jod.raw.${table}`).where({ load_id }));
  }
  return load_id;
};
const fyHeader = (load_id, BELNR, GJAHR, BLART, BUDAT, STBLG = '') => ({
  load_id, source: 'synthetic', MANDT: '300', BUKRS: 'S001', BELNR, GJAHR, BLART, BUDAT,
  WAERS: 'BHD', AWTYP: 'BKPF', AWKEY: '', STBLG,
});
const fyItem = (load_id, BELNR, GJAHR, BSCHL, SHKZG, AUGBL, AUGDT, WRBTR = '1100.00', DMBTR = '11.00') => ({
  load_id, source: 'synthetic', MANDT: '300', BUKRS: 'S001', LIFNR: '0000900001', UMSKZ: '', AUGDT,
  AUGBL, GJAHR, BELNR, BUZEI: '001', BSCHL, SHKZG, WAERS: 'BHD', WRBTR,
  WMWST: '0', DMBTR, MWSTS: '0', EBELN: '', EBELP: '', MWSKZ: '', REBZG: '', WSKTO: '0',
});
const fyRows = async (db, load_ids, payment_keys) => {
  const rows = [];
  for (const load_id of load_ids) {
    const built = await db.run(cds.ql.SELECT.from('jod.core.PaidLines').where({ load_id }));
    rows.push(...built.filter((row) => payment_keys.includes(row.payment_key)));
  }
  return rows.map((row) => [row.basis, row.currency, row.month, row.entry_class, row.source_year,
    row.payment_key, row.line_key, row.event_key, row.amount])
    .sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
};

test('FY attribution (a): a FY2025 payment cleared in FY2026 lands once, in its 2026 clearing month', async (t) => {
  const app = await startServer({ viewer: { roles: ['DASH_Viewer'] } });
  t.after(app.stop);
  // FY2025 load (what the GJAHR=2025 loader supplies): the ZP payment and its 2025 cash line, whose
  // AUGBL/AUGDT point at a 2026 clearing document the 2025 load does not hold.
  const fy2025 = await fyLoad(app.db);
  await app.db.run(cds.ql.INSERT.into('jod.raw.BKPF').entries(fyHeader(fy2025, '1600000101', '2025', 'ZP', '20251215')));
  await app.db.run(cds.ql.INSERT.into('jod.raw.BSAK').entries(
    fyItem(fy2025, '1600000101', '2025', '25', 'S', '1600000102', '20260210')));
  // FY2026 load: the clearing document and its own line only; the 2025 payment line is filtered out.
  const fy2026 = await fyLoad(app.db);
  await app.db.run(cds.ql.INSERT.into('jod.raw.BKPF').entries(fyHeader(fy2026, '1600000102', '2026', 'AB', '20260210')));
  await app.db.run(cds.ql.INSERT.into('jod.raw.BSAK').entries(
    fyItem(fy2026, '1600000102', '2026', '27', 'H', '', '', '550.00', '5.50')));
  await buildPaid(app.db, fy2025);
  await buildPaid(app.db, fy2026);
  // Pinned truth: ordinary clearing uses AUGDT (paid.md P2/P4/P6), so the single event is VENDOR_PAYMENT
  // in 2026-02 with source_year 2025, once per basis; the 2026 load contributes nothing and the clearing
  // loop does not re-emit the owned line. Under event-date attribution it is emitted exactly once.
  assert.deepEqual(await fyRows(app.db, [fy2025, fy2026], ['1600000101', '1600000102']), [
    ['DOCUMENT', 'BHD', '2026-02', 'VENDOR_PAYMENT', '2025', '1600000101', '001', '1600000101', '110.000000'],
    ['LOCAL', 'JPY', '2026-02', 'VENDOR_PAYMENT', '2025', '1600000101', '001', '1600000101', '1100.000000'],
  ], 'one event in the clearing month, supplied by the FY2025 load only');
});

test('FY attribution (b): a FY2024 opening item cleared in FY2025 lands once, in its 2025 month, from the FY2024 load', async (t) => {
  const app = await startServer({ viewer: { roles: ['DASH_Viewer'] } });
  t.after(app.stop);
  // FY2024 load (what the GJAHR=2024 loader supplies): the opening KR item and its header; its
  // AUGBL/AUGDT point at a 2025 clearing document the 2024 load does not hold.
  const fy2024 = await fyLoad(app.db);
  await app.db.run(cds.ql.INSERT.into('jod.raw.BKPF').entries(fyHeader(fy2024, '5100000201', '2024', 'KR', '20241220')));
  await app.db.run(cds.ql.INSERT.into('jod.raw.BSAK').entries(
    fyItem(fy2024, '5100000201', '2024', '31', 'H', '1600000301', '20250315', '2000.00', '20.00')));
  // FY2025 load: the clearing document and its own line only; the 2024 item is filtered out by GJAHR.
  const fy2025 = await fyLoad(app.db);
  await app.db.run(cds.ql.INSERT.into('jod.raw.BKPF').entries(fyHeader(fy2025, '1600000301', '2025', 'AB', '20250315')));
  await app.db.run(cds.ql.INSERT.into('jod.raw.BSAK').entries(
    fyItem(fy2025, '1600000301', '2025', '27', 'H', '', '', '550.00', '5.50')));
  await buildPaid(app.db, fy2024);
  await buildPaid(app.db, fy2025);
  // Finding, pinned as written: the settlement is emitted exactly once (UNCLASSIFIED, 2025-03,
  // source_year 2024) but by the FY2024 load. A FY2025-only load would not supply the item at all, so
  // event-date FY2025 reporting loses this event under the current loader filter (load/plan.ts mandtYear).
  assert.deepEqual(await fyRows(app.db, [fy2024, fy2025], ['5100000201', '1600000301']), [
    ['DOCUMENT', 'BHD', '2025-03', 'UNCLASSIFIED', '2024', '5100000201', '001', '1600000301', '200.000000'],
    ['LOCAL', 'JPY', '2025-03', 'UNCLASSIFIED', '2024', '5100000201', '001', '1600000301', '2000.000000'],
  ], 'one settlement in the clearing month, supplied by the FY2024 load only');
});

test('FY attribution (c): a cross-year reversal pair emits the posting and the reversal once each, both from the FY2025 load', async (t) => {
  const app = await startServer({ viewer: { roles: ['DASH_Viewer'] } });
  t.after(app.stop);
  // FY2025 load: the original ZP payment and its cash line. The line is cleared by the reversal
  // document (AUGBL) on the reversal date (AUGDT), which is the fallback the pair uses when the
  // linked reversal header is not in this load.
  const fy2025 = await fyLoad(app.db);
  await app.db.run(cds.ql.INSERT.into('jod.raw.BKPF').entries(
    fyHeader(fy2025, '1600000401', '2025', 'ZP', '20251110', '1600000402')));
  await app.db.run(cds.ql.INSERT.into('jod.raw.BSAK').entries(
    fyItem(fy2025, '1600000401', '2025', '25', 'S', '1600000402', '20260120')));
  // FY2026 load: the reversal document and its own (non-payment-key) line; the original is filtered out.
  const fy2026 = await fyLoad(app.db);
  await app.db.run(cds.ql.INSERT.into('jod.raw.BKPF').entries(
    fyHeader(fy2026, '1600000402', '2026', 'ZP', '20260120', '1600000401')));
  await app.db.run(cds.ql.INSERT.into('jod.raw.BSAK').entries(
    fyItem(fy2026, '1600000402', '2026', '35', 'H', '1600000402', '20260120')));
  await buildPaid(app.db, fy2025);
  await buildPaid(app.db, fy2026);
  // Pinned truth: the original line contributes its posting event in 2025-11 and its negative reversal
  // event in 2026-01, once each per basis, both from the FY2025 load; the FY2026 reversal-only load
  // contributes nothing for this pair (its own line is not a payment line), so nothing is duplicated.
  assert.deepEqual(await fyRows(app.db, [fy2025, fy2026], ['1600000401', '1600000402']), [
    ['DOCUMENT', 'BHD', '2025-11', 'VENDOR_PAYMENT', '2025', '1600000401', '001', '1600000401', '110.000000'],
    ['DOCUMENT', 'BHD', '2026-01', 'VENDOR_PAYMENT', '2025', '1600000401', '001', '1600000402', '-110.000000'],
    ['LOCAL', 'JPY', '2025-11', 'VENDOR_PAYMENT', '2025', '1600000401', '001', '1600000401', '1100.000000'],
    ['LOCAL', 'JPY', '2026-01', 'VENDOR_PAYMENT', '2025', '1600000401', '001', '1600000402', '-1100.000000'],
  ], 'posting and reversal, once each, in their own months, from the original\'s load only');
});
