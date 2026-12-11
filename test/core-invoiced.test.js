import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import cds from '@sap/cds';
import { loadSynthetic } from '../load/synthetic.ts';
import { buildInvoiced } from '../srv/core-invoiced.ts';
import { calculateInvoiced } from '../srv/invoiced.ts';

const model = await cds.load('db');
const db = await cds.deploy(model).to({ kind: 'sqlite', credentials: { url: ':memory:' } });
db.model = cds.compile.for.nodejs(model);
const { SELECT, INSERT } = cds.ql;

const parity = (file) => JSON.parse(readFileSync(new URL(`../parity/invoiced/${file}`, import.meta.url), 'utf8'));
const lines = (load_id) => db.run(SELECT.from('jod.core.InvoiceLines').where({ load_id }));
const notes = async (load_id) => (await db.run(SELECT.from('jod.core.InvoiceNotes').where({ load_id })))
  .map((n) => `${n.company_code} ${n.kind} ${n.items} ${n.reason}`).sort();

async function invoiced(load_id, options, dates = {}) {
  const rows = await lines(load_id);
  for (const row of rows) delete row.load_id;
  return calculateInvoiced(rows, { ...options, ...dates }).groups;
}

async function built(scenario, change = async () => {}) {
  const load_id = await loadSynthetic(db, scenario);
  await change(load_id);
  await buildInvoiced(db, load_id);
  return load_id;
}

// The reference ledger's document numbers, and the SAP documents that stand for them.
const sapKeys = {
  '00000000000000000001/001': 'MM-2026-5100000001/4500000001-00010-00-2-000001',
  '00000000000000000002/001': 'FI-2026-1900000001/001',
  '00000000000000000003/001': 'MM-2026-5100000002/4500000001-00010-00-2-000001',
  '00000000000000000004/001': 'FI-2026-1700000001/001',
  '00000000000000000005/001': 'FI-2026-1900000002/001',
};
const asSap = (groups) => groups.map((g) => ({ ...g, row_keys: g.row_keys.map((key) => sapKeys[key]).sort() }));

test('CORE Invoiced from RAW matches the parity totals and contributing rows', async () => {
  const load_id = await built('invoiced');
  const options = parity('input/controls.json');
  delete options.controls;
  const expected = parity('expected.json');
  assert.deepEqual(await invoiced(load_id, options), asSap(expected.groups));
  for (const { from, to, groups } of expected.posting_date_cases) {
    assert.deepEqual(await invoiced(load_id, options, { date_from: from, date_to: to }), asSap(groups));
  }
  assert.deepEqual(await notes(load_id), [
    'S001 excluded 1 Invoice documents: status A is not posted',
    "S001 excluded 1 Invoice line in another company's local currency",
    'S001 excluded 1 Invoice receipt has no matching header',
    'S001 excluded 1 Invoice receipt links to a foreign-company header',
    'S001 excluded 1 Vendor line posting key is not an invoice or credit memo',
    'S001 excluded 1 Vendor lines posted by invoice verification are represented by PO or type B',
    'S001 excluded 1 Vendor lines: special G/L indicator A is not Invoiced',
  ]);
});

const eur = { company_currencies: { S003: 'EUR', S004: 'EUR' }, currency_decimals: {} };
const documentTotals = async (load_id) => (await invoiced(load_id, eur))
  .filter((g) => g.basis === 'DOCUMENT').map((g) => `${g.company_code} ${g.origin} ${g.total}`);

test('non-PO invoices, including RBCO type B, match the reference figures', async () => {
  const load_id = await built('non-po');
  // S003 non-PO: FI 100.00 - 10.00, plus RBCO 30.00 + 5.00 - 7.00. The 4.00 G/L line on a PO invoice stays out.
  assert.deepEqual(await documentTotals(load_id), ['S003 NON_PO 118.00', 'S003 PO 175.00', 'S004 NON_PO 20.00', 'S004 PO 7.00']);
  const found = await notes(load_id);
  assert.ok(found.includes('S003 excluded 1 G/L lines on PO invoices are not non-PO'));
  assert.ok(found.includes('S004 flagged 1 Type A lines with a tax code but no tax amount; value may be gross'));
});

test('mixed-vendor documents, other PO categories and foreign-currency RBCO lines are left out with a reason', async () => {
  const load_id = await built('non-po', async (id) => {
    const raw = { load_id: id, source: 'synthetic', MANDT: '300' };
    const receipt = { ...raw, EBELP: '00010', ZEKKN: '00', VGABE: '2', GJAHR: '2025', SHKZG: 'S', WAERS: 'EUR', WRBTR: '1.00', DMBTR: '1.00', HSWAE: 'EUR' };
    // 5100000003 belongs to the second vendor's PO; this line puts the first vendor on it too.
    await db.run(INSERT.into('jod.raw.EKBE').entries({ ...receipt, EBELN: '4500000001', BELNR: '5100000003', BUZEI: '000002', BUDAT: '20250320' }));
    await db.run(INSERT.into('jod.raw.EKKO').entries({ ...raw, EBELN: '5600000009', BUKRS: 'S003', LIFNR: '0000900001', BSTYP: 'L' }));
    await db.run(INSERT.into('jod.raw.EKBE').entries({ ...receipt, EBELN: '5600000009', BELNR: '5100000099', BUZEI: '000001', BUDAT: '20250601' }));
    await db.run(INSERT.into('jod.raw.RBKP').entries({ ...raw, BELNR: '5100000098', GJAHR: '2025', BUKRS: 'S003', BUDAT: '20250602', WAERS: 'USD', RBSTAT: '5' }));
    await db.run(INSERT.into('jod.raw.RBCO').entries({ ...raw, BELNR: '5100000098', GJAHR: '2025', BUZEI: '000001', COBL_NR: '0001', SHKZG: 'S', WRBTR: '8.00' }));
  });
  assert.deepEqual(await documentTotals(load_id), ['S003 NON_PO 118.00', 'S003 PO 125.00', 'S004 NON_PO 20.00', 'S004 PO 7.00']);
  const found = await notes(load_id);
  for (const reason of ['lines for different PO vendors', 'category L not selected', 'foreign currency, no local amount']) {
    assert.ok(found.some((note) => note.includes(reason)), reason);
  }
});

test('a load with an empty posting date is refused and writes nothing', async () => {
  const load_id = await loadSynthetic(db, 'refused');
  await assert.rejects(buildInvoiced(db, load_id), /posting date/);
  assert.deepEqual([await lines(load_id), await notes(load_id)], [[], []]);
});

// 5100000001 has PO history receipts and an RBCO line. Without its RSEG rows it would count twice.
test('an invoice that would count as both PO-based and non-PO is refused', async () => {
  await assert.rejects(built('non-po', (load_id) =>
    db.run(cds.ql.DELETE.from('jod.raw.RSEG').where({ load_id, BELNR: '5100000001' }))
  ), /both PO-based and non-PO/);
});

test('a G/L invoice of a company without a currency in T001 is refused', async () => {
  await assert.rejects(built('non-po', (load_id) =>
    db.run(cds.ql.DELETE.from('jod.raw.T001').where({ load_id, BUKRS: 'S003' }))
  ), /Company without a currency in T001/);
});

test('an item that is both open and cleared is refused', async () => {
  await assert.rejects(built('invoiced', async (load_id) => {
    const [open] = await db.run(SELECT.from('jod.raw.BSIK').where({ load_id, MANDT: '300', BELNR: '1900000002' }));
    await db.run(INSERT.into('jod.raw.BSAK').entries(open));
  }), /both open and cleared/);
});
