import assert from 'node:assert/strict';
import test from 'node:test';
import cds from '@sap/cds';
import { loadSynthetic } from '../load/synthetic.ts';
import { buildPaid } from '../srv/core-paid.ts';
import { publishPaid, stagePaid } from '../srv/paid-publish.ts';
import { grant, startServer } from './server.js';

const controls = [
  { company_code: 'S001', period: '2026-01', basis: 'DOCUMENT', currency: 'BHD', lines: 4, total: '110.000' },
  { company_code: 'S001', period: '2026-02', basis: 'DOCUMENT', currency: 'BHD', lines: 1, total: '-110.000' },
  { company_code: 'S001', period: '2026-01', basis: 'LOCAL', currency: 'JPY', lines: 4, total: '1100' },
  { company_code: 'S001', period: '2026-02', basis: 'LOCAL', currency: 'JPY', lines: 1, total: '-1100' },
  { company_code: 'S002', period: '2026-01', basis: 'DOCUMENT', currency: 'JPY', lines: 2, total: '1100' },
  { company_code: 'S002', period: '2026-01', basis: 'LOCAL', currency: 'BHD', lines: 2, total: '0.110' },
];

test('Paid is built from SAP-shaped synthetic rows, published, scoped and period-exported', async (t) => {
  const app = await startServer({ viewer: { roles: ['DASH_Viewer'] } });
  t.after(app.stop);
  await grant(app.db, 'viewer', 'S001');
  const load_id = await loadSynthetic(app.db, 'paid');
  await buildPaid(app.db, load_id);
  const staged = await stagePaid(app.db, load_id, controls);
  assert.equal(staged.status, 'checked');
  await publishPaid(app.db, staged.version);

  const own = await app.call('viewer', 'paid/Lines?companies=S001');
  assert.equal(own.status, 200);
  const shown = own.body.value.map((row) => [row.basis, row.currency, row.month, row.entry_class, row.payment_key, row.amount])
    .sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
  assert.deepEqual(shown, [
    ['DOCUMENT', 'BHD', '2026-01', 'DOWN_PAYMENT', '1500000006', '44.000000'],
    ['DOCUMENT', 'BHD', '2026-01', 'NON_CASH_21', '1500000005', '11.000000'],
    ['DOCUMENT', 'BHD', '2026-01', 'UNCLASSIFIED', '1500000004', '55.000000'],
    ['DOCUMENT', 'BHD', '2026-01', 'VENDOR_PAYMENT', '1500000001', '110.000000'],
    ['DOCUMENT', 'BHD', '2026-02', 'VENDOR_PAYMENT', '1500000007', '-110.000000'],
    ['LOCAL', 'JPY', '2026-01', 'DOWN_PAYMENT', '1500000006', '440.000000'],
    ['LOCAL', 'JPY', '2026-01', 'NON_CASH_21', '1500000005', '110.000000'],
    ['LOCAL', 'JPY', '2026-01', 'UNCLASSIFIED', '1500000004', '550.000000'],
    ['LOCAL', 'JPY', '2026-01', 'VENDOR_PAYMENT', '1500000001', '1100.000000'],
    ['LOCAL', 'JPY', '2026-02', 'VENDOR_PAYMENT', '1500000007', '-1100.000000'],
  ].sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b))));
  assert.equal(own.body.value.some((row) => row.payment_key === '1500000014'), false, 'down-payment requests are not paid');
  assert.equal((await app.call('viewer', 'paid/Lines?companies=S002')).status, 403);
  assert.equal((await app.call('viewer', "paid/exportLines(companies='S001',date_from='2026-01',date_to='2026-01',format='csv',expected_version=1)?$format=json")).status, 200);
  assert.equal((await app.call('viewer', "paid/exportLines(companies='S002',date_from='2026-01',date_to='2026-01',format='csv',expected_version=1)?$format=json")).status, 403);
});

test('Paid refuses a reversal reference outside its load', async (t) => {
  const app = await startServer({ viewer: { roles: ['DASH_Viewer'] } });
  t.after(app.stop);
  const load_id = await loadSynthetic(app.db, 'paid');
  // The synthetic row is changed in this transaction to a reference that cannot be resolved.
  await app.db.run(cds.ql.UPDATE('jod.raw.BKPF').set({ STBLG: '9999999999' }).where({ load_id, BELNR: '1500000007' }));
  await assert.rejects(buildPaid(app.db, load_id), /reversal reference has no document/);
});
