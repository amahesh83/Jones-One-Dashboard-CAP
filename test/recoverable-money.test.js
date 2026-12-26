import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import cds from '@sap/cds';
import { MAX_DOCUMENTS_TEXT, buildRecoverableMoneyFromLoad } from '../srv/core-recoverable-money.ts';
import { publishRecoverableMoney, rollbackRecoverableMoney, stageRecoverableMoney } from '../srv/recoverable-money-publish.ts';
import { RunProblem } from '../srv/run-problems.ts';

const model = await cds.load('db');
const { SELECT, INSERT } = cds.ql;
const YEAR = '2025';
const CLIENT = '300';
const SOURCE = 'qas-extract';
const AS_OF = '2025-06-30';

async function database() {
  const db = await cds.deploy(model).to({ kind: 'sqlite', credentials: { url: ':memory:' } });
  db.model = cds.compile.for.nodejs(model);
  return db;
}

function itemRow(load_id, overrides = {}) {
  return {
    load_id, source: SOURCE, MANDT: CLIENT, BUKRS: 'S001', BELNR: '1000000001', GJAHR: YEAR, BUZEI: '001',
    LIFNR: 'V0001', UMSKZ: '', AUGDT: '', AUGBL: '', BSCHL: '31', SHKZG: 'H', WAERS: 'EUR',
    WRBTR: '100.00', WMWST: '0.00', DMBTR: '100.00', MWSTS: '0.00', EBELN: '', EBELP: '', MWSKZ: '',
    REBZG: '', WSKTO: '0.00', ...overrides,
  };
}

function headerRow(load_id, overrides = {}) {
  return {
    load_id, source: SOURCE, MANDT: CLIENT, BUKRS: 'S001', BELNR: '1000000001', GJAHR: YEAR,
    BLART: 'KR', BUDAT: '20250115', WAERS: 'EUR', AWTYP: '', AWKEY: '', STBLG: '', XBLNR: '',
    BVORG: '', BKTXT: '', BLDAT: '', TCODE: '', ...overrides,
  };
}

async function seedLoad(db, { headers = [], open = [], cleared = [], currencies, year = YEAR } = {}) {
  const load_id = randomUUID();
  const now = new Date().toISOString();
  const tcurx = currencies ?? [{ CURRKEY: 'JPY', CURRDEC: 0 }];
  await db.run(INSERT.into('jod.raw.Loads').entries({ load_id, source: SOURCE, client: CLIENT, loaded_at: now }));
  await db.run(INSERT.into('jod.load.LoadHeader').entries({
    load_id, year, client: CLIENT, source: SOURCE, plan: 'test', started_at: now, state: 'complete',
  }));
  await db.run(INSERT.into('jod.load.LoadLog').entries({
    load_id, table_name: 'TCURX', started_at: now, finished_at: now, seconds: 0, slices: 1, retries: 0,
    source_rows: tcurx.length, loaded_rows: tcurx.length, trimmed_rows: 0, status: 'ok', note: 'test', complete: true,
  }));
  if (tcurx.length) {
    await db.run(INSERT.into('jod.raw.TCURX').entries(tcurx.map((row) => ({ load_id, source: SOURCE, ...row }))));
  }
  if (headers.length) {
    await db.run(INSERT.into('jod.raw.BKPF').entries(headers.map((row) => headerRow(load_id, row))));
  }
  if (open.length) await db.run(INSERT.into('jod.raw.BSIK').entries(open.map((row) => itemRow(load_id, row))));
  if (cleared.length) await db.run(INSERT.into('jod.raw.BSAK').entries(cleared.map((row) => itemRow(load_id, row))));
  return load_id;
}

async function problemOf(promise) {
  try {
    await promise;
  } catch (error) {
    assert.ok(error instanceof RunProblem, `expected a RunProblem, got ${error?.name}: ${error?.message}`);
    return error;
  }
  return assert.fail('expected a RunProblem');
}

test('possible duplicates, credits and advances follow the conservative rules and keep currencies separate', async () => {
  const db = await database();
  const headers = [
    // INV-1: three documents within the inclusive 90-day window (10 Jan, 20 Jan, 10 Apr), one 105 days out.
    { BELNR: '1000000001', BUDAT: '20250110', XBLNR: 'inv-1 ' },
    { BELNR: '1000000002', BUDAT: '20250120', XBLNR: 'INV-1' },
    { BELNR: '1000000003', BUDAT: '20250425', XBLNR: 'INV-1' },
    { BELNR: '1000000004', BUDAT: '20250410', XBLNR: 'INV-1' },
    // Same reference but a different amount is not a duplicate candidate.
    { BELNR: '1000000005', BUDAT: '20250111', XBLNR: 'INV-1' },
    // Blank reference is excluded from duplicate matching and counted.
    { BELNR: '1000000006', BUDAT: '20250112', XBLNR: '' },
    // Reversal-linked pair is excluded from duplicate matching and counted.
    { BELNR: '1000000007', BUDAT: '20250201', XBLNR: 'REV-1' },
    { BELNR: '1000000008', BUDAT: '20250202', XBLNR: 'REV-1', STBLG: '1000000007' },
    // One document split over two lines equals one document of 100.00 with the same reference.
    { BELNR: '1000000009', BUDAT: '20250301', XBLNR: 'SPLIT-1' },
    { BELNR: '1000000010', BUDAT: '20250305', XBLNR: 'SPLIT-1' },
    // Mixed supplier document is excluded from duplicate matching and counted.
    { BELNR: '1000000011', BUDAT: '20250310', XBLNR: 'MULTI' },
    // Net-zero document is excluded and counted.
    { BELNR: '1000000012', BUDAT: '20250312', XBLNR: 'NEG' },
    // Same document with two equal lines is one document, never a duplicate by itself.
    { BELNR: '1000000013', BUDAT: '20250315', XBLNR: 'SAME' },
    // Possible credits: open debit item, and one cleared after the key date; other directions and zero are not credits.
    { BELNR: '1000000020', BUDAT: '20250501', XBLNR: '' },
    { BELNR: '1000000021', BUDAT: '20250502', XBLNR: 'NEG-C' },
    { BELNR: '1000000022', BUDAT: '20250503', XBLNR: 'NEG-C2' },
    { BELNR: '1000000023', BUDAT: '20250504', XBLNR: '' },
    { BELNR: '1000000024', BUDAT: '20250505', XBLNR: 'NEG-C3' },
    // Possible advances: open down-payment debit items; request, cleared, credit sign and other special G/L stay out.
    { BELNR: '1000000030', BUDAT: '20250510', XBLNR: '' },
    { BELNR: '1000000031', BUDAT: '20250511', XBLNR: '' },
    { BELNR: '1000000032', BUDAT: '20250512', XBLNR: '' },
    { BELNR: '1000000033', BUDAT: '20250513', XBLNR: '' },
    { BELNR: '1000000034', BUDAT: '20250514', XBLNR: '' },
    // Posted after the key date: excluded and counted.
    { BELNR: '1000000040', BUDAT: '20250702', XBLNR: '' },
    // Another company in another currency.
    { BUKRS: 'S002', BELNR: '3000000001', BUDAT: '20250601', XBLNR: '', WAERS: 'JPY' },
  ];
  const open = [
    { BELNR: '1000000001', WRBTR: '100.00' },
    { BELNR: '1000000002', WRBTR: '100.00' },
    { BELNR: '1000000003', WRBTR: '100.00' },
    { BELNR: '1000000004', WRBTR: '100.00' },
    { BELNR: '1000000005', WRBTR: '99.99' },
    { BELNR: '1000000006', WRBTR: '100.00' },
    { BELNR: '1000000007', WRBTR: '100.00' },
    { BELNR: '1000000008', WRBTR: '100.00' },
    { BELNR: '1000000009', BUZEI: '001', WRBTR: '50.00' },
    { BELNR: '1000000009', BUZEI: '002', WRBTR: '50.00' },
    { BELNR: '1000000010', WRBTR: '100.00' },
    { BELNR: '1000000011', BUZEI: '001', LIFNR: 'V0001', WRBTR: '100.00' },
    { BELNR: '1000000011', BUZEI: '002', LIFNR: 'V0002', WRBTR: '100.00' },
    { BELNR: '1000000012', BUZEI: '001', WRBTR: '100.00', AUGDT: '20250201' },
    { BELNR: '1000000012', BUZEI: '002', SHKZG: 'S', WRBTR: '100.00', AUGDT: '20250201' },
    { BELNR: '1000000013', BUZEI: '001', WRBTR: '70.00' },
    { BELNR: '1000000013', BUZEI: '002', WRBTR: '70.00' },
    // Credits.
    { BELNR: '1000000020', SHKZG: 'S', WRBTR: '40.00' },
    { BELNR: '1000000022', SHKZG: 'S', WRBTR: '10.00', AUGDT: '20250701' },
    { BELNR: '1000000023', SHKZG: 'H', WRBTR: '10.00' },
    { BELNR: '1000000024', SHKZG: 'S', WRBTR: '0.00' },
    // Advances.
    { BELNR: '1000000030', UMSKZ: 'A', SHKZG: 'S', WRBTR: '50.00' },
    { BELNR: '1000000031', UMSKZ: 'F', SHKZG: 'S', WRBTR: '20.00' },
    { BELNR: '1000000033', UMSKZ: 'A', SHKZG: 'S', WRBTR: '25.00', AUGDT: '20250701' },
    { BELNR: '1000000034', UMSKZ: 'A', SHKZG: 'H', WRBTR: '25.00' },
    // After the key date: a normal item (would otherwise be a duplicate) and an advance.
    { BELNR: '1000000040', WRBTR: '100.00' },
    // S002 JPY: raw amount in 2-decimal base shifts to 0-decimal yen.
    { BUKRS: 'S002', BELNR: '3000000001', WAERS: 'JPY', UMSKZ: 'A', SHKZG: 'S', WRBTR: '12.00' },
  ];
  const cleared = [
    { BELNR: '1000000021', SHKZG: 'S', WRBTR: '30.00', AUGDT: '20250601' },
    { BELNR: '1000000032', UMSKZ: 'A', SHKZG: 'S', WRBTR: '15.00', AUGDT: '20250301' },
  ];
  const load_id = await seedLoad(db, { headers, open, cleared });
  const publication = await buildRecoverableMoneyFromLoad(db, load_id, { as_of: AS_OF });

  assert.equal(publication.as_of, AS_OF);
  assert.equal(publication.duplicate_window_days, 90);

  for (const row of publication.coverage) {
    assert.equal(row.source_items, row.items_after_as_of + row.normal_items + row.special_gl_items,
      'every source item is counted in exactly one posted-side bucket');
  }
  const s001Coverage = publication.coverage.find((row) => row.company_code === 'S001');
  assert.deepEqual(s001Coverage, {
    company_code: 'S001', as_of: AS_OF, duplicate_window_days: 90,
    source_items: 28, items_after_as_of: 1, normal_items: 22, special_gl_items: 5,
    excluded_no_supplier: 0, duplicate_docs_no_reference: 2, duplicate_docs_reversal_linked: 2,
    duplicate_docs_non_positive: 5, duplicate_docs_mixed: 1, duplicate_groups: 2, duplicate_documents: 5,
    credit_items: 2, advance_items: 2,
  });

  assert.deepEqual(publication.totals, [
    { company_code: 'S001', category: 'DUPLICATE', currency: 'EUR', amount_text: '300.00', item_count: 2 },
    { company_code: 'S001', category: 'CREDIT', currency: 'EUR', amount_text: '50.00', item_count: 2 },
    { company_code: 'S001', category: 'ADVANCE', currency: 'EUR', amount_text: '75.00', item_count: 2 },
    { company_code: 'S002', category: 'ADVANCE', currency: 'JPY', amount_text: '1200', item_count: 1 },
  ]);

  assert.deepEqual(publication.duplicates.map((row) => [
    row.company_code, row.group_no, row.supplier_id, row.invoice_reference, row.currency, row.document_amount,
    row.duplicate_amount, row.document_count, row.first_posting_date, row.last_posting_date, row.documents,
  ]), [
    ['S001', 1, 'V0001', 'INV-1', 'EUR', '100.00', '200.00', 3, '2025-01-10', '2025-04-10',
      '20251000000001 20251000000002 20251000000004'],
    ['S001', 2, 'V0001', 'SPLIT-1', 'EUR', '100.00', '100.00', 2, '2025-03-01', '2025-03-05',
      '20251000000009 20251000000010'],
  ]);
  assert.ok(publication.duplicates.every((row) => row.documents_truncated === false));

  assert.deepEqual(publication.credits.map((row) => [
    row.company_code, row.document_key, row.line_key, row.supplier_id, row.posting_date, row.currency, row.amount_text,
  ]), [
    ['S001', '20251000000020', '001', 'V0001', '2025-05-01', 'EUR', '40.00'],
    ['S001', '20251000000022', '001', 'V0001', '2025-05-03', 'EUR', '10.00'],
  ]);

  assert.deepEqual(publication.advances.map((row) => [
    row.company_code, row.document_key, row.line_key, row.supplier_id, row.posting_date, row.currency, row.amount_text,
    row.special_gl,
  ]), [
    ['S001', '20251000000030', '001', 'V0001', '2025-05-10', 'EUR', '50.00', 'A'],
    ['S001', '20251000000033', '001', 'V0001', '2025-05-13', 'EUR', '25.00', 'A'],
    ['S002', '20253000000001', '001', 'V0001', '2025-06-01', 'JPY', '1200', 'A'],
  ]);

  // No vendor names, only the supplier id carried from the loaded item.
  assert.equal(JSON.stringify(publication).includes('name'), false);
});

test('duplicate window boundaries and same-day ordering split clusters deterministically', async () => {
  const db = await database();
  const load_id = await seedLoad(db, {
    headers: [
      { BELNR: '1000000001', BUDAT: '20250101', XBLNR: 'WIN' },
      { BELNR: '1000000002', BUDAT: '20250401', XBLNR: 'WIN' }, // 90 days: same cluster
      { BELNR: '1000000003', BUDAT: '20250402', XBLNR: 'WIN' }, // 91 days from first: new cluster alone
    ],
    open: [
      { BELNR: '1000000001', WRBTR: '10.00' },
      { BELNR: '1000000002', WRBTR: '10.00' },
      { BELNR: '1000000003', WRBTR: '10.00' },
    ],
  });
  const publication = await buildRecoverableMoneyFromLoad(db, load_id, { as_of: AS_OF });
  assert.equal(publication.duplicates.length, 1);
  assert.equal(publication.duplicates[0].document_count, 2);
  assert.equal(publication.duplicates[0].duplicate_amount, '10.00');
  assert.equal(publication.coverage[0].duplicate_docs_no_reference, 0);
});

test('staging checks the stored CORE against the built publication and keeps the live version on refusal', async () => {
  const db = await database();
  const load_id = await seedLoad(db, {
    headers: [{ BELNR: '1000000001', BUDAT: '20250115', XBLNR: 'STAGE' }],
    open: [{ BELNR: '1000000001', WRBTR: '100.00' }],
  });
  const publication = await buildRecoverableMoneyFromLoad(db, load_id, { as_of: AS_OF });
  await assert.rejects(buildRecoverableMoneyFromLoad(db, load_id, { as_of: AS_OF }), /already been built/);
  const staged = await stageRecoverableMoney(db, load_id, publication);
  assert.deepEqual([staged.status, staged.version], ['checked', 1]);
  await publishRecoverableMoney(db, staged.version);
  let [active] = await db.run(SELECT.from('jod.mart.Active').where({ measure: 'recoverable-money' }));
  assert.equal(active.version, 1);
  await assert.rejects(stageRecoverableMoney(db, load_id, publication), /already been staged/);

  const secondLoad = await seedLoad(db, {
    headers: [{ BELNR: '1000000002', BUDAT: '20250116', XBLNR: 'STAGE2' }],
    open: [{ BELNR: '1000000002', SHKZG: 'S', WRBTR: '25.00' }],
  });
  const second = await buildRecoverableMoneyFromLoad(db, secondLoad, { as_of: AS_OF });
  const tampered = { ...second, totals: second.totals.map((row) => ({ ...row, amount_text: '99.00' })) };
  await assert.rejects(stageRecoverableMoney(db, secondLoad, tampered), /CORE differs from the built publication/);
  [active] = await db.run(SELECT.from('jod.mart.Active').where({ measure: 'recoverable-money' }));
  assert.equal(active.version, 1, 'the previously published version stays active');
  const versions = await db.run(SELECT.from('jod.mart.Versions').where({ measure: 'recoverable-money' }));
  assert.deepEqual(versions.map((row) => [row.version, row.status]), [[1, 'checked']]);

  // A later checked version publishes through the shared pointer and rolls back one step.
  const clean = await stageRecoverableMoney(db, secondLoad, second);
  assert.deepEqual([clean.status, clean.version], ['checked', 2]);
  await publishRecoverableMoney(db, clean.version);
  let [live] = await db.run(SELECT.from('jod.mart.Active').where({ measure: 'recoverable-money' }));
  assert.deepEqual([live.version, live.previous], [2, 1]);
  assert.equal(await rollbackRecoverableMoney(db), 1);
  [live] = await db.run(SELECT.from('jod.mart.Active').where({ measure: 'recoverable-money' }));
  assert.equal(live.version, 1);
});

test('truncated document lists stop on a document boundary and keep the true count', async () => {
  const db = await database();
  const numbers = Array.from({ length: 100 }, (_, index) => String(2000000000 + index));
  const load_id = await seedLoad(db, {
    headers: numbers.map((BELNR) => ({ BELNR, BUDAT: '20250115', XBLNR: 'LONG-1' })),
    open: numbers.map((BELNR) => ({ BELNR, WRBTR: '100.00' })),
  });
  const publication = await buildRecoverableMoneyFromLoad(db, load_id, { as_of: AS_OF });
  const [row] = publication.duplicates;
  assert.equal(row.document_count, numbers.length);
  assert.equal(row.duplicate_amount, '9900.00');
  assert.equal(row.documents_truncated, true);
  assert.ok(row.documents.length <= MAX_DOCUMENTS_TEXT, 'stored list stays inside the CORE width');
  const listed = row.documents.split(' ');
  const expected = numbers.map((BELNR) => `2025${BELNR}`);
  assert.ok(listed.length > 0 && listed.length < expected.length);
  assert.deepEqual(listed, expected.slice(0, listed.length), 'every listed key is a complete document number in order');
  assert.ok(listed.every((key) => /^2025\d{10}$/.test(key)), 'no key is cut in half');
  assert.ok(row.documents.length + 1 + expected[listed.length].length > MAX_DOCUMENTS_TEXT,
    'the next complete key would not fit, so the cut is on a boundary before the limit');
  assert.equal(publication.coverage[0].duplicate_documents, numbers.length, 'coverage counts all documents, not only the listed ones');
});

test('malformed source rows and invalid key dates refuse with named problems', async () => {
  const db = await database();
  const orphan = await seedLoad(db, { open: [{ BELNR: 'MISSING', WRBTR: '10.00' }] });
  const orphanError = await problemOf(buildRecoverableMoneyFromLoad(db, orphan, { as_of: AS_OF }));
  assert.equal(orphanError.code, 'orphan_item');
  assert.equal(orphanError.outcome, 'STOP');

  const duplicateItem = await seedLoad(db, {
    headers: [{ BELNR: '1000000001', BUDAT: '20250115' }],
    open: [{ BELNR: '1000000001' }],
    cleared: [{ BELNR: '1000000001', AUGDT: '20250201' }],
  });
  await assert.rejects(buildRecoverableMoneyFromLoad(db, duplicateItem, { as_of: AS_OF }), /both open and cleared/);

  const blankAmount = await seedLoad(db, {
    headers: [{ BELNR: '1000000001', BUDAT: '20250115' }],
    open: [{ BELNR: '1000000001', WRBTR: null }],
  });
  const blankError = await problemOf(buildRecoverableMoneyFromLoad(db, blankAmount, { as_of: AS_OF }));
  assert.equal(blankError.code, 'blank_amount_text');

  const badSign = await seedLoad(db, {
    headers: [{ BELNR: '1000000001', BUDAT: '20250115' }],
    open: [{ BELNR: '1000000001', SHKZG: 'X' }],
  });
  const signError = await problemOf(buildRecoverableMoneyFromLoad(db, badSign, { as_of: AS_OF }));
  assert.equal(signError.code, 'unknown_code');

  const outside = await seedLoad(db, {
    headers: [{ BELNR: '1000000001', BUDAT: '20250115' }],
    open: [{ BELNR: '1000000001' }],
  });
  await assert.rejects(buildRecoverableMoneyFromLoad(db, outside, { as_of: '2026-01-01' }), /load fiscal year 2025/);
  await assert.rejects(buildRecoverableMoneyFromLoad(db, outside, { as_of: '2025-02-30' }), /valid YYYY-MM-DD/);
  await assert.rejects(buildRecoverableMoneyFromLoad(db, outside, { as_of: AS_OF, window_days: 0 }), /window must be/);
  await assert.rejects(buildRecoverableMoneyFromLoad(db, outside, { as_of: AS_OF, window_days: 366 }), /window must be/);
});
