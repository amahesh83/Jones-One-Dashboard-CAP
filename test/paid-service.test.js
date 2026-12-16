import assert from 'node:assert/strict';
import test from 'node:test';
import cds from '@sap/cds';
import { loadSynthetic } from '../load/synthetic.ts';
import { buildPaid } from '../srv/core-paid.ts';
import { publishPaid, stagePaid } from '../srv/paid-publish.ts';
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
