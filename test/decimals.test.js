// Amounts come back from the database digit for digit, on SQLite as on HANA.
import assert from 'node:assert/strict';
import test from 'node:test';
import cds from '@sap/cds';
import { loadSynthetic } from '../load/synthetic.ts';
import { buildInvoiced } from '../srv/core-invoiced.ts';

const model = await cds.load('db');
const db = await cds.deploy(model).to({ kind: 'sqlite', credentials: { url: ':memory:' } });
db.model = cds.compile.for.nodejs(model);
const { SELECT, INSERT, UPDATE } = cds.ql;

const line = (line_key, net_local) => ({
  load_id: 'L', company_code: 'S001', document_key: 'D', line_key, posting_date: '2026-01-02', origin: 'PO',
  event_kind: 'INVOICE', net_document: '1', currency_document: 'BHD', net_local, currency_local: 'BHD',
  reversal_document: '', reversal_line: '',
});

test('amounts a float cannot hold are stored and read exactly', async () => {
  const amounts = ['9007199254740.993', '-9007199254740.993', '5000000000.123', '90071992547409.93', '0.1', '-7'];
  await db.run(INSERT.into('jod.core.InvoiceLines').entries(amounts.map((a, i) => line(`L${i}`, a))));
  const rows = await db.run(SELECT.from('jod.core.InvoiceLines').where({ load_id: 'L' }).orderBy('line_key'));
  assert.deepEqual(rows.map((r) => r.net_local), [
    '9007199254740.993000', '-9007199254740.993000', '5000000000.123000', '90071992547409.930000',
    '0.100000', '-7.000000',
  ]);
});

test('filters and sorting still treat amounts as numbers', async () => {
  const over = await db.run(SELECT.from('jod.core.InvoiceLines').where({ load_id: 'L', net_local: { '>': 1 } })
    .orderBy('net_local'));
  assert.deepEqual(over.map((r) => r.line_key), ['L2', 'L0', 'L3']);
  const all = await db.run(SELECT.from('jod.core.InvoiceLines').where({ load_id: 'L' }).orderBy('net_local'));
  assert.deepEqual(all.map((r) => r.line_key), ['L1', 'L5', 'L4', 'L2', 'L0', 'L3']);
});

test('an amount keeps every digit from RAW through to CORE', async () => {
  const load_id = await loadSynthetic(db, 'invoiced');
  // SAP stores two decimals; BHD has three, so this is 9007199254740.993 dinars.
  await db.run(UPDATE('jod.raw.EKBE').set({ WRBTR: '90071992547409.93' }).where({ load_id, BELNR: '5100000001' }));
  await buildInvoiced(db, load_id);
  const rows = await db.run(SELECT.from('jod.core.InvoiceLines').where({ load_id }));
  const amounts = rows.map((r) => r.net_document);
  assert.ok(amounts.includes('9007199254740.993000'), amounts.join(' '));
});
