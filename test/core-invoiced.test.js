import assert from 'node:assert/strict';
import test from 'node:test';
import cds from '@sap/cds';
import { loadSynthetic } from '../load/synthetic.ts';
import { buildInvoiced } from '../srv/core-invoiced.ts';
import { calculateInvoiced } from '../srv/invoiced.ts';
import { addDecimal, compareDecimal, parseDecimal } from '../srv/measures/decimal.ts';
import { calculateSupplierClasses, SUPPLIER_CLASSES } from '../srv/measures/supplier-classes.ts';

const model = await cds.load('db');
const db = await cds.deploy(model).to({ kind: 'sqlite', credentials: { url: ':memory:' } });
db.model = cds.compile.for.nodejs(model);
const { SELECT, INSERT } = cds.ql;

const lines = (load_id) => db.run(SELECT.from('jod.core.InvoiceLines').where({ load_id }));
// What a stored line holds beside the invoice row: its load, its supplier and its EUR side.
const storedOnly = (row) => {
  for (const name of Object.keys(row)) if (['load_id', 'supplier_key', 'document_type'].includes(name) || name.startsWith('eur_')) delete row[name];
};
const notes = async (load_id) => (await db.run(SELECT.from('jod.core.InvoiceNotes').where({ load_id })))
  .map((n) => `${n.company_code} ${n.kind} ${n.items} ${n.reason}`).sort();

async function invoiced(load_id, options, dates = {}) {
  const rows = await lines(load_id);
  for (const row of rows) storedOnly(row);
  return calculateInvoiced(rows, { ...options, ...dates }).groups;
}

async function built(scenario, change = async () => {}) {
  const load_id = await loadSynthetic(db, scenario);
  await change(load_id);
  await buildInvoiced(db, load_id);
  return load_id;
}

// Totals and row keys of this load are checked by `npm run parity`.
test('CORE Invoiced leaves out each excluded row with a reason and a count', async () => {
  const load_id = await built('invoiced');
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

test('supplier classes built from CORE Invoiced rows reconcile by basis, company and currency', async () => {
  for (const scenario of ['non-po']) {
    const load_id = await built(scenario, async (id) => {
      await db.run(cds.ql.UPDATE('jod.raw.EKKO').set({ LIFNR: '0000001234' }).where({ load_id: id, MANDT: '300', EBELN: '4500000001' }));
      await db.run(cds.ql.UPDATE('jod.raw.EKKO').set({ LIFNR: '0000800001' }).where({ load_id: id, MANDT: '300', EBELN: '4500000002' }));
      await db.run(cds.ql.UPDATE('jod.raw.EKKO').set({ LIFNR: 'IC000001' }).where({ load_id: id, MANDT: '300', EBELN: '4500000004' }));
      await db.run(cds.ql.UPDATE('jod.raw.BSIK').set({ LIFNR: '0000100001' }).where({ load_id: id, MANDT: '300', BELNR: '1700000001' }));
      await db.run(cds.ql.UPDATE('jod.raw.RBKP').set({ LIFNR: '0000500001' }).where({ load_id: id, MANDT: '300', BELNR: '5100000009' }));
      await db.run(cds.ql.UPDATE('jod.raw.RBKP').set({ LIFNR: '' }).where({ load_id: id, MANDT: '300', BELNR: '5100000010' }));
    });
    const stored = await lines(load_id);
    const inputs = stored.flatMap((row) => [
      { basis: 'DOCUMENT', company_code: row.company_code, currency: row.currency_document,
        supplier_key: row.supplier_key, amount: row.net_document, row_key: `${row.document_key}/${row.line_key}` },
      { basis: 'LOCAL', company_code: row.company_code, currency: row.currency_local,
        supplier_key: row.supplier_key, amount: row.net_local, row_key: `${row.document_key}/${row.line_key}` },
    ]);
    const classes = calculateSupplierClasses(inputs).groups;
    const invoiceRows = stored.map((row) => {
      const invoiceRow = { ...row };
      storedOnly(invoiceRow);
      return invoiceRow;
    });
    const invoiceGroups = calculateInvoiced(invoiceRows, eur).groups;
    const invoicedTotals = new Map();
    for (const group of invoiceGroups) {
      const key = JSON.stringify([group.basis, group.company_code, group.currency]);
      invoicedTotals.set(key, addDecimal(invoicedTotals.get(key) ?? parseDecimal('0'), parseDecimal(group.total)));
    }
    assert.equal(classes.length, invoicedTotals.size, scenario);
    for (const group of classes) {
      const key = JSON.stringify([group.basis, group.company_code, group.currency]);
      assert.equal(compareDecimal(parseDecimal(group.invoiced), invoicedTotals.get(key)), 0, scenario);
      assert.deepEqual(group.buckets.map(({ bucket }) => bucket), [...SUPPLIER_CLASSES], scenario);
    }
    const populated = new Set(classes.flatMap(({ buckets }) => buckets
      .filter(({ amount }) => compareDecimal(parseDecimal(amount), parseDecimal('0')) !== 0)
      .map(({ bucket }) => bucket)));
    assert.deepEqual([...populated].sort(), [...SUPPLIER_CLASSES].sort(), `${scenario}: all six classes populated`);
    assert.ok(stored.some(({ supplier_key }) => supplier_key === null), `${scenario}: absent supplier remains unclassified`);
  }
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

test('a load with an empty posting date is listed as period unknown, not refused', async () => {
  const load_id = await loadSynthetic(db, 'refused');
  const { exceptions } = await buildInvoiced(db, load_id);
  assert.deepEqual(exceptions.map((e) => [e.code, e.record.field_name]), [['blank_mandatory_date', 'BUDAT']]);
  assert.deepEqual([await lines(load_id), await notes(load_id)], [[], []]);
});

test('an RBCO line with a blank invoice currency is listed unvalued, never treated as a foreign or company currency', async () => {
  const load_id = await loadSynthetic(db, 'non-po');
  await db.run(cds.ql.UPDATE('jod.raw.RBKP').set({ WAERS: '' }).where({ load_id, MANDT: '300', BELNR: '5100000009' }));
  const { exceptions } = await buildInvoiced(db, load_id);
  const listedRows = exceptions.filter((e) => e.code === 'blank_document_currency' && e.record.table_name === 'RBCO/RBKP');
  assert.equal(listedRows.length, 2, 'one per RBCO line of the document');
  // No header currency: the document currency is unknown and RBCO-WRBTR is never assumed to be the company currency.
  for (const listed of listedRows) {
    assert.equal(listed.record.document, 'MM-2025-5100000009', 'the MM source document key, as every other Invoiced exception');
    assert.equal(listed.record.amount_document, undefined, 'no amount is invented');
    assert.equal(listed.record.currency_document, undefined);
    assert.deepEqual(listed.contributions.map((c) => [c.basis, c.period ?? null, c.currency]), [['UNVALUED', '2025-05', 'XXX']]);
  }
  assert.equal((await lines(load_id)).some((row) => row.document_key === 'MM-2025-5100000009'), false, 'never counted');
});

test('an RBCO blank amount or unknown debit/credit indicator on a blank-currency document stops with a named problem', async () => {
  for (const [label, values, check] of [
    ['WRBTR', { WRBTR: null }, (error) => error.code === 'blank_amount_text' && error.records[0].field_name === 'WRBTR'],
    ['SHKZG', { SHKZG: '' }, (error) => error.code === 'unknown_code' && error.records[0].field_name === 'SHKZG'],
  ]) {
    const load_id = await loadSynthetic(db, 'non-po');
    await db.run(cds.ql.UPDATE('jod.raw.RBKP').set({ WAERS: '' }).where({ load_id, MANDT: '300', BELNR: '5100000009' }));
    await db.run(cds.ql.UPDATE('jod.raw.RBCO').set(values).where({ load_id, MANDT: '300', BELNR: '5100000009', BUZEI: '000001', COBL_NR: '0001' }));
    await assert.rejects(buildInvoiced(db, load_id), check, label);
  }
});

// 5100000001 has PO history receipts and an RBCO line. Without its RSEG rows it would count twice.
test('an invoice that would count as both PO-based and non-PO is refused', async () => {
  await assert.rejects(built('non-po', (load_id) =>
    db.run(cds.ql.DELETE.from('jod.raw.RSEG').where({ load_id, BELNR: '5100000001' }))
  ), /both PO-based and non-PO/);
});

test('a G/L invoice of a company without a currency in T001 is refused with the named problem', async () => {
  await assert.rejects(built('non-po', (load_id) =>
    db.run(cds.ql.DELETE.from('jod.raw.T001').where({ load_id, BUKRS: 'S003' }))
  ), (error) => error.code === 'company_currency_missing' && error.records[0].company_code === 'S003' && error.records[0].field_name === 'WAERS');
});

test('an all-spaces company currency in T001 is the named missing problem, not a bare TCURX error', async () => {
  await assert.rejects(built('non-po', (load_id) =>
    db.run(cds.ql.UPDATE('jod.raw.T001').set({ WAERS: '   ' }).where({ load_id, BUKRS: 'S003' }))
  ), (error) => error.code === 'company_currency_missing' && error.records[0].company_code === 'S003' && error.records[0].field_name === 'WAERS');
});

test('a present but unusable company currency in T001 is malformed, never reported as missing', async () => {
  await assert.rejects(built('non-po', (load_id) =>
    db.run(cds.ql.UPDATE('jod.raw.T001').set({ WAERS: 'EU' }).where({ load_id, BUKRS: 'S003' }))
  ), (error) => error.code === 'malformed_value' && error.records[0].company_code === 'S003'
    && error.records[0].field_name === 'WAERS' && error.records[0].value === 'EU');
});

test('an item that is both open and cleared is refused', async () => {
  await assert.rejects(built('invoiced', async (load_id) => {
    const [open] = await db.run(SELECT.from('jod.raw.BSIK').where({ load_id, MANDT: '300', BELNR: '1900000002' }));
    await db.run(INSERT.into('jod.raw.BSAK').entries(open));
  }), /both open and cleared/);
});
