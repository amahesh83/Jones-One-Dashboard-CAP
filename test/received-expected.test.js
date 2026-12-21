// Drift guard for the F3 expected-receipt set: expectedReceivedReceipts (RAW only, the control side of the
// Received key-diff) must select exactly the events buildReceived selects, up to valuation. The selection
// is deliberately duplicated in the two functions (the expected set must never read the app's own CORE
// rows), so this pins them together: a change to either selection fails here instead of silently diverging.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import cds from '@sap/cds';
import { buildReceived, expectedReceivedReceipts } from '../srv/core-received.ts';

const model = await cds.load('db');
const { SELECT, INSERT, DELETE } = cds.ql;

const KEY_FIELDS = ['company_code', 'document_key', 'line_key', 'year_key', 'receipt_key', 'receipt_line', 'account_assignment'];

const base = { source: 'synthetic', MANDT: '300' };

async function emptyDb() {
  const db = await cds.deploy(model).to({ kind: 'sqlite', credentials: { url: ':memory:' } });
  db.model = cds.compile.for.nodejs(model);
  return db;
}

async function seed(db, load_id, { headers = [['4500000001', 'F']], items = [['4500000001', '00010']], events }) {
  await db.run(INSERT.into('jod.raw.Loads').entries({ load_id, source: 'synthetic', client: '300', loaded_at: new Date().toISOString() }));
  await db.run(INSERT.into('jod.raw.T001').entries({ ...base, load_id, BUKRS: 'S001', WAERS: 'JPY', BUTXT: 'Synthetic' }));
  await db.run(INSERT.into('jod.raw.TCURX').entries([
    { ...base, load_id, CURRKEY: 'JPY', CURRDEC: 0 },
    { ...base, load_id, CURRKEY: 'BHD', CURRDEC: 3 },
  ]));
  await db.run(INSERT.into('jod.raw.TCURF').entries({ ...base, load_id, KURST: 'M', FCURR: 'BHD', TCURR: 'JPY', GDATU: '79739898', FFACT: 1, TFACT: 1 }));
  await db.run(INSERT.into('jod.raw.EKKO').entries(headers.map(([EBELN, BSTYP]) => ({
    ...base, load_id, EBELN, BSTYP, BUKRS: 'S001', WAERS: 'BHD', BEDAT: '20260110', WKURS: '2.00000',
  }))));
  if (items.length) await db.run(INSERT.into('jod.raw.EKPO').entries(items.map(([EBELN, EBELP]) => ({ ...base, load_id, EBELN, EBELP, NETWR: '100.00', NETPR: '10.00', PEINH: 1 }))));
  await db.run(INSERT.into('jod.raw.EKBE').entries(events.map((row) => ({
    ...base, load_id, VGABE: '1', EBELP: '00010', ZEKKN: '00', GJAHR: '2026', BUZEI: '0001', SHKZG: 'S',
    WAERS: 'BHD', WRBTR: '0.00', DMBTR: '0.00', HSWAE: 'JPY', BPMNG: '1.000', MENGE: '1.000', ...row,
  }))));
}

// The receipt key both sides are compared on: ReceivedEvents' `key` fields (db/core-received.cds), load_id aside.
const keyOf = (row) => KEY_FIELDS.map((field) => String(row[field])).join('\0');

test('expected and built receipt keys agree on category, EKPO item, identity keys and BUDAT', async () => {
  const db = await emptyDb();
  const load_id = randomUUID();
  await seed(db, load_id, {
    headers: [['4500000001', 'F'], ['4500000002', 'K']],
    items: [['4500000001', '00010'], ['4500000002', '00010']],
    events: [
      { EBELN: '4500000001', BELNR: '5000000001', BUDAT: '20260120' },                   // valid control event: both
      { EBELN: '4500000001', BELNR: '5000000002', BUDAT: '20260121', HSWAE: 'EUR' },     // selected, listed: expected only
      { EBELN: '4500000002', BELNR: '5000000003', BUDAT: '20260122' },                   // non-F category: neither
    ],
  });
  const expected = await expectedReceivedReceipts(db, load_id);
  await buildReceived(db, load_id);
  const built = await db.run(SELECT.from('jod.core.ReceivedEvents').where({ load_id }));
  const expectedKeys = new Set(expected.map(keyOf));
  const builtKeys = new Set(built.map(keyOf));

  // The valid event is in BOTH, with an identical key tuple, field for field.
  const validExpected = expected.find((row) => row.receipt_key === '5000000001');
  const validBuilt = built.find((row) => row.receipt_key === '5000000001');
  assert.ok(validExpected && validBuilt, 'the valid event is selected by both');
  assert.deepEqual(KEY_FIELDS.map((field) => validBuilt[field]), KEY_FIELDS.map((field) => validExpected[field]));
  // Every event the build valued is expected (build is a subset of expected).
  for (const key of builtKeys) assert.ok(expectedKeys.has(key), `built receipt ${key} is missing from the expected set`);
  // The only expected event the build lacks is the HSWAE-mismatch one: expected keeps events the build
  // lists for a currency reason (valuation), which is exactly the difference the diagnosis reports.
  const mismatchKey = keyOf(expected.find((row) => row.receipt_key === '5000000002'));
  assert.deepEqual([...expectedKeys].filter((key) => !builtKeys.has(key)), [mismatchKey]);
  assert.deepEqual([builtKeys.size, expectedKeys.size], [1, 2]);
  // Non-F category: in NEITHER set. (A blank identity key or an unusable BUDAT on a mismatched-currency
  // event is no longer a skip: identity and dates are validated first and STOP -- see the refusal table.)
  for (const receipt_key of ['5000000003']) {
    assert.ok(!expected.some((row) => row.receipt_key === receipt_key), `expected must not hold ${receipt_key}`);
    assert.ok(!built.some((row) => row.receipt_key === receipt_key), `built must not hold ${receipt_key}`);
  }

  // With category K requested, both select the K event as well.
  await db.run(DELETE.from('jod.core.ReceivedEvents').where({ load_id }));
  await db.run(DELETE.from('jod.core.DataNotes').where({ load_id }));
  const expectedK = await expectedReceivedReceipts(db, load_id, ['F', 'K']);
  await buildReceived(db, load_id, ['F', 'K']);
  const builtK = await db.run(SELECT.from('jod.core.ReceivedEvents').where({ load_id }));
  const expectedKKeys = new Set(expectedK.map(keyOf));
  const builtKKeys = new Set(builtK.map(keyOf));
  for (const key of builtKKeys) assert.ok(expectedKKeys.has(key), `built receipt ${key} is missing from the expected set`);
  const kKey = keyOf(expectedK.find((row) => row.receipt_key === '5000000003'));
  assert.ok(expectedKKeys.has(kKey) && builtKKeys.has(kKey), 'BSTYP K is selected by both when requested');
});

// Identity and posting-date refusals: HSWAE equals the local currency (T001-WAERS, JPY), so the receipts
// are otherwise valuable. Both selections must refuse the event: expected leaves it out (presentIdentity /
// dateProblem) and the build throws the named malformed_value STOP (requiredIdentity / dateProblem),
// writing no CORE row. A structural key that is non-string, blank or untrimmed is refused, not trimmed
// into shape; both sides share exactly that predicate. Since F4 the build validates identity before its
// currency classification, so a mismatched HSWAE no longer skips these checks (it is listed instead).
// Each named assertion checks the EKBE field the record names (F7 review: stronger than the old bare
// sentence regexes, refusal still asserted).
const malformedOn = (field_name) => (error) => error.code === 'malformed_value' && error.outcome === 'STOP'
  && error.records[0].table_name === 'EKBE' && error.records[0].field_name === field_name;
for (const [label, patch, message] of [
  ['untrimmed BELNR', { BELNR: ' 5000000010 ' }, malformedOn('BELNR')],
  ['blank BELNR', { BELNR: '  ' }, malformedOn('BELNR')],
  ['untrimmed BUZEI', { BUZEI: ' 0001 ' }, malformedOn('BUZEI')],
  ['blank EBELN', { EBELN: '' }, malformedOn('EBELN')],
  ['blank EBELP', { EBELP: '' }, malformedOn('EBELP')],
  ['blank GJAHR', { GJAHR: '  ' }, malformedOn('GJAHR')],
  ['blank BUZEI', { BUZEI: '   ' }, malformedOn('BUZEI')],
  ['blank ZEKKN', { ZEKKN: '' }, malformedOn('ZEKKN')],
  // F7 (ruling 2): a receipt with no PO header in the load is a named orphan STOP (no LoadHeader
  // here, so no other-year excuse can be proved), whatever the old bare sentence said.
  ['missing PO header', { EBELN: '4500009999' }, (error) => error.code === 'orphan_item' && error.outcome === 'STOP'],
  ['unusable BUDAT', { BUDAT: '20260230' }, malformedOn('BUDAT')],
  ['blank BUDAT', { BUDAT: '' }, malformedOn('BUDAT')],
]) {
  test(`drift guard: ${label} is refused by both selections`, async () => {
    const db = await emptyDb();
    const load_id = randomUUID();
    await seed(db, load_id, {
      events: [{ EBELN: '4500000001', BELNR: '5000000020', BUDAT: '20260120', HSWAE: 'JPY', ...patch }],
    });
    assert.deepEqual(await expectedReceivedReceipts(db, load_id), [], 'expected must not hold the refused event');
    await assert.rejects(buildReceived(db, load_id), message);
    assert.deepEqual(await db.run(SELECT.from('jod.core.ReceivedEvents')), [], 'the refusing build wrote nothing');
  });
}

test('an event without its EKPO item is not expected, and the build refuses it leaving no CORE rows', async () => {
  const db = await emptyDb();
  const load_id = randomUUID();
  await seed(db, load_id, { items: [], events: [{ EBELN: '4500000001', BELNR: '5000000009', BUDAT: '20260120' }] });
  assert.deepEqual(await expectedReceivedReceipts(db, load_id), []);
  // F7 (ruling 2): a receipt with no PO item is the named orphan STOP, as for a missing header.
  await assert.rejects(buildReceived(db, load_id), (error) => error.code === 'orphan_item' && error.outcome === 'STOP');
  assert.deepEqual(await db.run(SELECT.from('jod.core.ReceivedEvents')), []);
});
