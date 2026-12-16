import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import cds from '@sap/cds';
import { buildReceived } from '../srv/core-received.ts';
import { publishMeasure } from '../srv/publish.ts';
import { stageReceived } from '../srv/received-publish.ts';
import { grant, startServer } from './server.js';

async function seed(db, { factors = true, badPrecision = false, blankReceipt = false } = {}) {
  const load_id = randomUUID();
  const insert = (table, entries) => db.run(cds.ql.INSERT.into(table).entries(entries));
  await db.run(cds.ql.INSERT.into('jod.raw.Loads').entries({
    load_id, source: 'synthetic', client: '300', loaded_at: new Date().toISOString(),
  }));
  await insert('jod.raw.T001', [{ load_id, source: 'synthetic', MANDT: '300', BUKRS: 'S001', WAERS: 'JPY', BUTXT: 'Synthetic' }]);
  await insert('jod.raw.TCURX', [
    { load_id, source: 'synthetic', CURRKEY: 'JPY', CURRDEC: 0 },
    { load_id, source: 'synthetic', CURRKEY: 'BHD', CURRDEC: badPrecision ? null : 3 },
  ]);
  await insert('jod.raw.EKKO', [
    { load_id, source: 'synthetic', MANDT: '300', EBELN: '4500000001', BUKRS: 'S001', BSTYP: 'F', WAERS: 'BHD', BEDAT: '20260110', WKURS: '2.00000' },
    { load_id, source: 'synthetic', MANDT: '300', EBELN: '4500000002', BUKRS: 'S001', BSTYP: 'K', WAERS: 'BHD', BEDAT: '20260110', WKURS: '2.00000' },
  ]);
  await insert('jod.raw.EKPO', [
    { load_id, source: 'synthetic', MANDT: '300', EBELN: '4500000001', EBELP: '00010', NETWR: '100.00', NETPR: '10.00', PEINH: 1 },
    { load_id, source: 'synthetic', MANDT: '300', EBELN: '4500000002', EBELP: '00010', NETWR: '990.00', NETPR: '99.00', PEINH: 1 },
  ]);
  // The last VGABE=1 receipt is fully keyed but its history currency (HSWAE) is not the company currency:
  // since F4 it is LISTed (history_currency_mismatch), not skipped.
  const event = (BELNR, BUZEI, BUDAT, BPMNG, SHKZG = 'S', VGABE = '1', EBELN = '4500000001', HSWAE = 'JPY') => ({
    load_id, source: 'synthetic', MANDT: '300', EBELN, EBELP: '00010', ZEKKN: '00', VGABE,
    GJAHR: '2026', BELNR, BUZEI, BUDAT, SHKZG, WAERS: 'BHD', WRBTR: '0.00', DMBTR: '0.00', HSWAE,
    BPMNG, MENGE: BPMNG,
  });
  await insert('jod.raw.EKBE', [
    event(blankReceipt ? '' : '5000000001', '0001', '20260120', '2.000'),
    event('5000000002', '0001', '20260125', '0.500', 'H'),
    event('5000000003', '0001', '20260126', '0.000'),
    event('5000000004', '0004', '20260127', '9.000', 'S', '1', '4500000001', 'EUR'),
    event('5000000005', '0001', '20260128', '1.000', 'S', '2'),
    event('5000000006', '0001', '20260129', '1.000', 'S', '1', '4500000002'),
    event('', '0002', '20260130', '1.000', 'S', '1', '4500000002'),
  ]);
  if (factors) await insert('jod.raw.TCURF', [
    { load_id, source: 'synthetic', MANDT: '300', KURST: 'M', FCURR: 'BHD', TCURR: 'JPY', GDATU: '79739898', FFACT: 1, TFACT: 1 },
    { load_id, source: 'synthetic', MANDT: '300', KURST: 'M', FCURR: 'BHD', TCURR: 'JPY', GDATU: '79739884', FFACT: 1, TFACT: 10 },
    { load_id, source: 'synthetic', MANDT: '300', KURST: 'M', FCURR: 'JPY', TCURR: 'BHD', GDATU: '79739898', FFACT: 99, TFACT: 99 },
    { load_id, source: 'synthetic', MANDT: '100', KURST: 'M', FCURR: 'BHD', TCURR: 'JPY', GDATU: '79739898', FFACT: 99, TFACT: 99 },
  ]);
  return load_id;
}

// The source's PRE-exclusion totals (§12 D2/F4): every receipt, including the listed one. The listed
// receipt's DOCUMENT line and amount are in them; its LOCAL line is too, but its local money is left
// as the counted total because a listed receipt's local amount is never subtracted nor fabricated.
const controls = [
  { company_code: 'S001', period: '2026-01', basis: 'DOCUMENT', currency: 'BHD', lines: 4, total: '10.500' },
  { company_code: 'S001', period: '2026-01', basis: 'LOCAL', currency: 'JPY', lines: 4, total: '3' },
];

test('Received synthetic wiring values events, lists the rest, checks controls, scopes reads and exports', async (t) => {
  const app = await startServer({ viewer: { roles: ['DASH_Viewer'] } });
  t.after(app.stop);
  await grant(app.db, 'viewer', 'S001');
  const load_id = await seed(app.db);
  const built = await buildReceived(app.db, load_id);
  assert.deepEqual(built.exceptions.map((e) => [e.code, e.receipt_key, e.amount_document]),
    [['history_currency_mismatch', '5000000004', '9.000']]);
  const notes = await app.db.run(cds.ql.SELECT.from('jod.core.DataNotes').where({ load_id }));
  assert.deepEqual(notes.map((n) => [n.reason, n.outcome, n.items, n.currency_document, n.amount_document]),
    [['history_currency_mismatch', 'LIST', 1, 'BHD', '9.000000']]);
  const staged = await stageReceived(app.db, load_id, controls, { exceptions: built.exceptions });
  assert.equal(staged.status, 'checked');
  await publishMeasure(app.db, 'received', staged.version);

  const rows = await app.db.run(cds.ql.SELECT.from('jod.core.ReceivedEvents').where({ load_id }));
  assert.equal(rows.length, 3); // the non-receipt, other category and listed receipts are not valued
  assert.deepEqual(rows.map((row) => [row.amount_document, row.amount_local]), [['2.000000', '4.000000'], ['-0.500000', '-1.000000'], ['0.000000', '0.000000']]);
  assert.equal((await app.call('viewer', 'received/Events?companies=S001')).status, 200);
  assert.equal((await app.call('viewer', 'received/Events?companies=S002')).status, 403);
  const exported = await app.call('viewer', "received/exportEvents(companies='S001',date_from=2026-01-25,date_to=2026-01-26,format='csv',expected_version=1)?$format=json");
  assert.equal(exported.status, 200);
  const csv = exported.bytes.toString('utf8');
  assert.match(csv, /(?:^|\r?\n)S001,2026-01-25,4500000001,00010,2026,5000000002,0001,00,-0\.500,BHD,-1,JPY(?:\r?\n|$)/);
  assert.match(csv, /(?:^|\r?\n)S001,2026-01-26,4500000001,00010,2026,5000000003,0001,00,0\.000,BHD,0,JPY(?:\r?\n|$)/);
  assert.doesNotMatch(csv, /5000000001/); // the event before the requested posting-date range
});

test('Received lists foreign receipts with no rate instead of refusing the load', async (t) => {
  const app = await startServer({ viewer: { roles: ['DASH_Viewer'] } });
  t.after(app.stop);
  const load_id = await seed(app.db, { factors: false });
  const built = await buildReceived(app.db, load_id);
  // No BHD->JPY rate: every receipt of the F POs is listed, and none is valued.
  assert.deepEqual(built.exceptions.map((e) => e.code), ['no_po_rate', 'no_po_rate', 'no_po_rate', 'no_po_rate']);
  const rows = await app.db.run(cds.ql.SELECT.from('jod.core.ReceivedEvents').where({ load_id }));
  assert.equal(rows.length, 0);
  const notes = await app.db.run(cds.ql.SELECT.from('jod.core.DataNotes').where({ load_id }));
  assert.deepEqual(notes.map((n) => [n.reason, n.items]), [['no_po_rate', 4]]);
});

test('Received refuses a present but unusable TCURX precision instead of treating it as zero', async (t) => {
  const app = await startServer({ viewer: { roles: ['DASH_Viewer'] } });
  t.after(app.stop);
  const load_id = await seed(app.db, { badPrecision: true });
  // F7 (ruling 5): an unusable CURRDEC is a named malformed_value STOP, not the helper's bare sentence.
  await assert.rejects(buildReceived(app.db, load_id), (error) => error.code === 'malformed_value');
  const rows = await app.db.run(cds.ql.SELECT.from('jod.core.ReceivedEvents').where({ load_id }));
  assert.equal(rows.length, 0);
});

test('Received refuses a blank source document key before CORE or publication', async (t) => {
  const app = await startServer({ viewer: { roles: ['DASH_Viewer'] } });
  t.after(app.stop);
  const load_id = await seed(app.db, { blankReceipt: true });
  // F7 review: a blank structural key is the named malformed_value STOP on EKBE/BELNR, not a bare sentence.
  await assert.rejects(buildReceived(app.db, load_id), (error) => error.code === 'malformed_value' && error.outcome === 'STOP'
    && error.records[0].table_name === 'EKBE' && error.records[0].field_name === 'BELNR');
  const rows = await app.db.run(cds.ql.SELECT.from('jod.core.ReceivedEvents').where({ load_id }));
  assert.equal(rows.length, 0);
});
