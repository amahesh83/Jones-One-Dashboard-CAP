// PO-line ledger from RAW: valuation, history roll-up, deleted-line consumption and exclusions, with figures worked by hand
// from load/synthetic/purchasing (see the comments) and the rules in docs/test-evidence/measure-inventory.md.
import assert from 'node:assert/strict';
import test from 'node:test';
import cds from '@sap/cds';
import { loadSynthetic } from '../load/synthetic.ts';
import { currencyOffenders, poLedger, poLedgerLines } from '../srv/po-ledger.ts';
import { ledgerAdjustments, ledgerMarkers } from '../srv/po-reconciliation.ts';
import { reconcileRow, COMMITTED_FIELDS } from '../srv/measures/reconcile.ts';
import { calculateOpenCommitment } from '../srv/measures/openCommitment.ts';

const model = await cds.load(['db', 'srv']);
const { DELETE, INSERT, UPDATE } = cds.ql;

async function database(t, { withFactor = true } = {}) {
  const db = await cds.deploy(model).to({ kind: 'sqlite', credentials: { url: ':memory:' } });
  db.model = cds.compile.for.nodejs(model);
  t.after(() => db.disconnect());
  const load_id = await loadSynthetic(db, 'purchasing');
  // Company S001 is in JPY and buys in BHD; the scenario only has the reverse factor, so add BHD to JPY (valid from 2026-01-01).
  if (withFactor) await db.run(INSERT.into('jod.raw.TCURF').entries({ load_id, source: 'synthetic', MANDT: '300', KURST: 'M',
    FCURR: 'BHD', TCURR: 'JPY', GDATU: '79739898', FFACT: 1, TFACT: 1 }));
  return { db, load_id };
}
const line = (ledger, document, item = '00010') => ledger.lines.find((l) => l.document_key === document && l.line_key === item);

test('a foreign-currency PO is valued at its own rate, with receipts and invoices rolled up per line', async (t) => {
  const { db, load_id } = await database(t);
  const ledger = await poLedger(db, load_id, '2026');
  // 4500000001/10: BHD (3 decimals), company JPY, rate 9.992. Net 1001.25 stored = 100.125 BHD = 1000.449 -> 1000 JPY.
  // Receipts 50 + 20 - 10 pieces at 1.000 = 60.000 BHD; local per event 500 + 200 - 100 = 600. Invoice 400.00 stored = 40.000 BHD / 400 JPY.
  assert.deepEqual(line(ledger, '4500000001'), {
    company_code: 'S001', document_key: '4500000001', line_key: '00010', document_date: '2026-01-10', document_category: 'PO',
    item_state: 'ACTIVE', return_item: 'N', vendor: '0000900001', loekz: '',
    net_document: '100.125', currency_document: 'BHD', net_local: '1000', currency_local: 'JPY',
    consumed_document: '', consumed_local: '', delivery_completed: 'N', final_invoice: 'N', invoice_expected: 'Y',
    received_document: '60.000', received_local: '600', invoiced_document: '40.000', invoiced_local: '400',
    history_settled: 'N',
  });
  // 4500000006/10: JPY PO in a BHD company, indirect rate -4: 100 JPY * 1 / (4 * 100) = 0.250 BHD. Invoice 1.20 stored JPY = 120.
  const indirect = line(ledger, '4500000006');
  assert.deepEqual([indirect.net_document, indirect.net_local, indirect.received_local, indirect.invoiced_document, indirect.invoiced_local],
    ['100', '0.250', '0.250', '120', '0.300']);
});

test('a deleted line keeps what was consumed before deletion, never more than its net; returns turn the history sign', async (t) => {
  const { db, load_id } = await database(t);
  const ledger = await poLedger(db, load_id, '2026');
  // 4500000002/10 is deleted: net 50.000 / 500; received 20.000 / 200, invoiced 20.000 / 200 -> consumed 20.000 / 200.
  const deleted = line(ledger, '4500000002');
  assert.deepEqual([deleted.item_state, deleted.net_document, deleted.consumed_document, deleted.consumed_local], ['DELETED', '50.000', '20.000', '200']);
  // 4500000001/20 is a return item with no history: nothing received or invoiced.
  const returned = line(ledger, '4500000001', '00020');
  assert.deepEqual([returned.return_item, returned.net_document, returned.received_document, returned.invoiced_document], ['Y', '10.000', '0.000', '0.000']);
  // A line that is not deleted carries no consumed value.
  assert.equal(line(ledger, '4500000001').consumed_document, '');
});

test('history_settled proves a deleted line only from exact raw zero history legs', async (t) => {
  const { db, load_id } = await database(t);
  const event = (fields) => ({ load_id, source: 'synthetic', MANDT: '300', EBELN: '4500000002', EBELP: '00010',
    ZEKKN: '00', GJAHR: '2026', BUZEI: '0001', BUDAT: '20260201', WAERS: 'BHD', WRBTR: '0.00', DMBTR: '0.00',
    HSWAE: 'JPY', BPMNG: '0.000', MENGE: '0.000', ...fields });
  // Fixture history: receipt +20 BHD, invoice 200.00 BHD / 2.00 JPY. Matching reversals make every raw leg zero.
  await db.run(INSERT.into('jod.raw.EKBE').entries([
    event({ VGABE: '1', BELNR: '5000000901', SHKZG: 'H', BPMNG: '20.000', MENGE: '20.000' }),
    event({ VGABE: '2', BELNR: '5100000901', SHKZG: 'H', WRBTR: '200.00', DMBTR: '2.00', BPMNG: '20.000', MENGE: '20.000' }),
  ]));
  const proven = line(await poLedger(db, load_id, '2026'), '4500000002');
  assert.deepEqual([proven.history_settled, proven.consumed_document, proven.consumed_local], ['Y', '0.000', '0']);
  // An active line, or a deleted line with no history, is not 'Y'.
  assert.equal(line(await poLedger(db, load_id, '2026'), '4500000001').history_settled, 'N');
  await db.run(DELETE.from('jod.raw.EKBE').where({ load_id, EBELN: '4500000002' }));
  const noHistory = line(await poLedger(db, load_id, '2026'), '4500000002');
  assert.deepEqual([noHistory.history_settled, noHistory.consumed_document], ['', '0.000']);
  // A negative raw receipt leg that floors to zero is still not settled.
  await db.run(INSERT.into('jod.raw.EKBE').entries([
    event({ VGABE: '1', BELNR: '5000000902', SHKZG: 'H', BPMNG: '20.000', MENGE: '20.000' }),
  ]));
  const negative = line(await poLedger(db, load_id, '2026'), '4500000002');
  assert.deepEqual([negative.history_settled, negative.consumed_document, negative.received_document], ['N', '0.000', '0.000']);
});

test('states, categories and flags come from the PO, and the cohort is the year of the PO date', async (t) => {
  const { db, load_id } = await database(t);
  const ledger = await poLedger(db, load_id, '2026');
  const state = (document) => [line(ledger, document)?.document_category, line(ledger, document)?.item_state];
  assert.deepEqual(state('4500000003'), ['PO', 'HELD']);
  assert.deepEqual(state('4500000004'), ['PO', 'BLOCKED']);
  assert.deepEqual(state('4500000005'), ['PO', 'UNRELEASED']);
  assert.deepEqual(state('5500000001'), ['CONTRACT', 'ACTIVE']);
  assert.deepEqual(state('5600000001'), ['SCHEDULING_AGREEMENT', 'ACTIVE']);
  assert.equal(line(ledger, '5600000001').delivery_completed, 'Y');
  assert.equal(line(ledger, '4500000008').final_invoice, 'Y');
  assert.equal(line(ledger, '4500000009').invoice_expected, 'N');
  assert.deepEqual((await poLedger(db, load_id, '2025')).lines, []);
  // The other client's PO (MANDT 100) is never read.
  assert.equal(ledger.lines.filter((l) => l.document_key === '4500000001').length, 2);
});

test('lines that cannot be valued are listed with a reason, not dropped or guessed', async (t) => {
  const { db, load_id } = await database(t, { withFactor: false });
  const without = await poLedger(db, load_id, '2026');
  const reasons = (ledger, document) => ledger.excluded.filter((e) => e.document_key === document).map((e) => e.reason);
  assert.deepEqual(reasons(without, '4500000001'), ['no PO rate', 'no PO rate']); // BHD to JPY has no factor in this load
  assert.deepEqual(reasons(without, '4500000010'), ['no PO rate']); // EUR with PO rate 0
  assert.ok(line(without, '4500000006'), 'a line with its factor is still valued');

  // History booked in another currency than the company's: the whole line is listed.
  await db.run(INSERT.into('jod.raw.TCURF').entries({ load_id, source: 'synthetic', MANDT: '300', KURST: 'M', FCURR: 'BHD', TCURR: 'JPY', GDATU: '79739898', FFACT: 1, TFACT: 1 }));
  await db.run(UPDATE('jod.raw.EKBE').set({ HSWAE: 'EUR' }).where({ load_id, EBELN: '4500000009' }));
  const mixed = await poLedger(db, load_id, '2026');
  assert.deepEqual(reasons(mixed, '4500000009'), ['history currency']);
  assert.equal(line(mixed, '4500000009'), undefined);
});

test('TCURX rows for keys that are not in use never stop the ledger, but a used currency with unusable places does', async (t) => {
  // QAS TCURX holds rows like key 14 with 14 places. The first full run on jod-dev refused every PO measure because the ledger checked the whole table.
  const { db, load_id } = await database(t);
  const before = await poLedger(db, load_id, '2026');
  await db.run(INSERT.into('jod.raw.TCURX').entries([{ load_id, source: 'synthetic', CURRKEY: '14', CURRDEC: 14 }, { load_id, source: 'synthetic', CURRKEY: '11', CURRDEC: 11 }]));
  assert.deepEqual(await poLedger(db, load_id, '2026'), before, 'unused junk keys change nothing');
  await db.run(UPDATE('jod.raw.TCURX').set({ CURRDEC: 7 }).where({ load_id, CURRKEY: 'BHD' }));
  // F7 (ruling 5): an unusable CURRDEC is a named malformed_value STOP, not the helper's bare sentence.
  await assert.rejects(poLedger(db, load_id, '2026'), (error) => error.code === 'malformed_value'
    && error.records[0].table_name === 'TCURX' && error.records[0].field_name === 'CURRDEC'
    && error.records[0].value === 'BHD');
});

test('a load with an unknown source label is refused', async (t) => {
  const { db, load_id } = await database(t);
  await db.run(UPDATE('jod.raw.Loads').set({ source: 'Bad Label!' }).where({ load_id }));
  await assert.rejects(poLedger(db, load_id, '2026'), /no recognised source label/);
  await assert.rejects(poLedger(db, load_id, '26'), /four-digit year/);
});

test('Committed builds a load with foreign-currency POs and deleted lines, valuing them from the ledger', async (t) => {
  const { db, load_id } = await database(t);
  const { buildCommitted } = await import('../srv/core-committed.ts');
  const ledger = await poLedger(db, load_id, '2026');
  // The build's own control: count and unsigned net of every ledger line per basis, company and currency
  // (the run takes these from the source; here they are added up from the ledger's lines to exercise the wiring).
  const totals = new Map();
  const add = (basis, company, currency, amount, places) => {
    const key = JSON.stringify([basis, company, currency]);
    const found = totals.get(key) ?? { basis, company_code: company, currency, count: 0, units: 0n, places };
    found.count += 1; found.units += BigInt(amount.replace('.', ''));
    totals.set(key, found);
  };
  const places = { BHD: 3, JPY: 0, EUR: 2 };
  for (const l of ledger.lines) {
    add('DOCUMENT', l.company_code, l.currency_document, l.net_document, places[l.currency_document]);
    add('LOCAL', l.company_code, l.currency_local, l.net_local, places[l.currency_local]);
  }
  const text = (u, p) => (p === 0 ? String(u) : `${u / 10n ** BigInt(p)}.${String(u % 10n ** BigInt(p)).padStart(p, '0')}`);
  const controls = [...totals.values()].map((c) => ({ basis: c.basis, company_code: c.company_code, currency: c.currency, count: c.count, total: text(c.units, c.places) }));
  await buildCommitted(db, load_id, controls, { year: '2026' });
  const lines = await db.run(cds.ql.SELECT.from('jod.core.CommittedLines').where({ load_id }));
  const one = (document) => lines.find((l) => l.document_key === document);
  // The foreign-currency PO counts its full net in both currencies; the deleted PO only what was consumed (20.000 BHD / 200 JPY).
  assert.deepEqual([one('4500000001').amount_document, one('4500000001').amount_local], ['100.125000', '1000.000000']);
  // The lines the ledger could not value are counted per company and reason (S001's EUR PO has no rate).
  const notes = await db.run(cds.ql.SELECT.from('jod.core.LedgerNotes').where({ load_id }));
  assert.deepEqual(notes.map(({ measure, company_code, reason, items }) => [measure, company_code, reason, items]), [['committed', 'S001', 'no PO rate', 1]]);
  assert.deepEqual([one('4500000002').amount_document, one('4500000002').amount_local], ['20.000000', '200.000000']);
});

const sorted = (rows) => [...rows].sort((a, b) => `${a.document_key}/${a.line_key}`.localeCompare(`${b.document_key}/${b.line_key}`));

test('the ledger reads items and history in blocks of PO numbers, never a whole table, and the block size does not change the result', async (t) => {
  const { db, load_id } = await database(t);
  const whole = await poLedger(db, load_id, '2026');
  assert.ok(whole.lines.length > 3);

  // A block of one PO at a time: every EKPO and EKBE read names its POs, and the lines and exclusions are the same.
  const seen = [];
  const run = db.run.bind(db);
  db.run = (query, ...rest) => { seen.push(JSON.stringify(query)); return run(query, ...rest); };
  const small = await poLedger(db, load_id, '2026', { block: 1 });
  db.run = run;
  assert.deepEqual(sorted(small.lines), sorted(whole.lines));
  assert.deepEqual(sorted(small.excluded), sorted(whole.excluded));
  const bigReads = seen.filter((sql) => /jod\.raw\.(EKPO|EKBE)/.test(sql));
  assert.ok(bigReads.length > 2, 'items and history were read');
  for (const read of bigReads) assert.match(read, /"in"/, 'an EKPO or EKBE read without a PO list would load the whole table');
  assert.ok(seen.every((sql) => !/jod\.raw\.EKBE/.test(sql) || /"VGABE"|VGABE/.test(sql)), 'history reads only the receipt and invoice kinds');
  await assert.rejects(poLedger(db, load_id, '2026', { block: 0 }), /block size/);
});

const keyOf = ({ document_key, line_key }) => ({ document_key, line_key });
// Runs `work` and gives the rows each raw table returned to it.
async function rowsRead(db, work) {
  const read = {};
  const run = db.run.bind(db);
  db.run = async (query, ...rest) => {
    const rows = await run(query, ...rest);
    const table = query?.SELECT?.from?.ref?.[0]?.replace('jod.raw.', '');
    if (table && !JSON.stringify(query.SELECT.columns ?? '').includes('count')) (read[table] ??= []).push(...rows);
    return rows;
  };
  try {
    return { result: await work(), read };
  } finally {
    db.run = run;
  }
}

test('named lines are answered as the whole ledger answers them, reading only their items and history', async (t) => {
  const { db, load_id } = await database(t);
  const whole = await poLedger(db, load_id, '2026');
  const all = [...whole.lines, ...whole.excluded].map(keyOf);
  const answer = await poLedgerLines(db, load_id, all);
  assert.deepEqual(sorted(answer.lines), sorted(whole.lines));
  assert.deepEqual(sorted(answer.excluded), sorted(whole.excluded));
  assert.deepEqual([answer.refused, answer.tooMuchHistory], [[], false]);

  // One line of an order with two, and one of another order; asking twice for a line answers it once.
  const asked = [keyOf(line(whole, '4500000001')), keyOf(line(whole, '4500000002'))];
  const { result, read } = await rowsRead(db, () => poLedgerLines(db, load_id, [...asked, asked[0]]));
  assert.deepEqual(sorted(result.lines), sorted([line(whole, '4500000001'), line(whole, '4500000002')]));
  const wanted = new Set(asked.map((key) => `${key.document_key}/${key.line_key}`));
  for (const table of ['EKPO', 'EKBE']) {
    assert.ok(read[table].length, table);
    assert.ok(read[table].every((row) => wanted.has(`${row.EBELN}/${row.EBELP}`)), `${table}: only the asked lines`);
  }
  assert.deepEqual(read.EKKO.map((row) => row.EBELN).sort(), ['4500000001', '4500000002']);
  assert.deepEqual(await poLedgerLines(db, load_id, []), { lines: [], excluded: [], refused: [], tooMuchHistory: false });
  await assert.rejects(poLedgerLines(db, load_id, Array.from({ length: 501 }, (_, i) => ({ document_key: `${i}`, line_key: '1' }))),
    /too many lines/);
});

test('above the history limit no line is answered and no history is read', async (t) => {
  const { db, load_id } = await database(t);
  const asked = [{ document_key: '4500000001', line_key: '00010' }];
  const history = (await db.run(cds.ql.SELECT.from('jod.raw.EKBE')
    .where({ load_id, MANDT: '300', EBELN: '4500000001', EBELP: '00010', VGABE: { in: ['1', '2'] } }))).length;
  assert.ok(history > 1);
  const at = await poLedgerLines(db, load_id, asked, { historyLimit: history });
  assert.deepEqual([at.lines.length, at.tooMuchHistory], [1, false]);
  const { result, read } = await rowsRead(db, () => poLedgerLines(db, load_id, asked, { historyLimit: history - 1 }));
  assert.deepEqual(result, { lines: [], excluded: [], refused: [], tooMuchHistory: true });
  assert.equal(read.EKBE, undefined);
});

test('a line the rules would stop a build for is refused on its own, as is one the load does not hold', async (t) => {
  const { db, load_id } = await database(t);
  const good = { document_key: '4500000002', line_key: '00010' };
  const bad = { document_key: '4500000001', line_key: '00010' };
  const unknown = { document_key: '4500000001', line_key: '99990' };
  const check = async (what) => {
    const answer = await poLedgerLines(db, load_id, [bad, unknown, good]);
    assert.deepEqual(answer.lines.map(keyOf), [good], what);
    assert.deepEqual(answer.excluded, [], what);
    assert.deepEqual(answer.refused, [bad, unknown], what);
  };
  const { UPDATE: update } = cds.ql;
  const where = { load_id, EBELN: bad.document_key, EBELP: bad.line_key };
  await db.run(update('jod.raw.EKPO').set({ LOEKZ: 'Q' }).where({ ...where, MANDT: '300' }));
  await assert.rejects(poLedger(db, load_id, '2026'));
  await check('an unknown deletion mark');
  await db.run(update('jod.raw.EKPO').set({ LOEKZ: '' }).where({ ...where, MANDT: '300' }));

  await db.run(update('jod.raw.EKKO').set({ BEDAT: '20261340' }).where({ load_id, EBELN: bad.document_key }));
  await assert.rejects(poLedger(db, load_id, '2026'));
  await check('an unreadable order date');
});

test('an item whose PO header is missing is refused wherever it sits in the load', async (t) => {
  const { db, load_id } = await database(t);
  const [item] = await db.run(cds.ql.SELECT.from('jod.raw.EKPO').where({ load_id, MANDT: '300', EBELN: '4500000001', EBELP: '00010' }));
  await db.run(INSERT.into('jod.raw.EKPO').entries({ ...item, EBELN: '4599999999' }));
  // F7 (ruling 2): with no EKBE evidence for the orphan PO, nothing proves it sits outside the load
  // window, so both cohorts refuse with the named orphan_item STOP (the LIST branch is covered in
  // test/f7-named-stops.test.js with other-year EKBE evidence).
  const orphanStop = (error) => error.code === 'orphan_item' && error.outcome === 'STOP'
    && error.records.some((record) => record.table_name === 'EKPO' && record.document === '4599999999'
      && record.item === '00010' && record.field_name === 'EBELN');
  await assert.rejects(poLedger(db, load_id, '2026'), orphanStop);
  await assert.rejects(poLedger(db, load_id, '2025'), orphanStop);
});

test('a PO with no currency is listed as blank PO currency, never stops the ledger; a malformed currency or an unknown company still does, naming the codes', async (t) => {
  const { db, load_id } = await database(t);
  await db.run(UPDATE('jod.raw.EKKO').set({ WAERS: '' }).where({ load_id, EBELN: '4500000001' }));
  const ledger = await poLedger(db, load_id, '2026');
  assert.deepEqual(ledger.excluded.filter((row) => row.document_key === '4500000001').map((row) => row.reason),
    ['blank PO currency', 'blank PO currency'], 'listed with the specific reason, not no PO rate');
  assert.equal(line(ledger, '4500000001'), undefined, 'and not valued');
  assert.ok(line(ledger, '4500000006'), 'the other POs are still valued');
  const { db: bad, load_id: badLoad } = await database(t);
  await bad.run(UPDATE('jod.raw.EKKO').set({ WAERS: 'eu' }).where({ load_id: badLoad, EBELN: '4500000001' }));
  // A present but malformed PO currency is the named malformed_value STOP (F7 review), raw code in the record.
  await assert.rejects(poLedger(bad, badLoad, '2026'), (error) => error.code === 'malformed_value'
    && error.records[0].company_code === 'S001' && error.records[0].table_name === 'EKKO'
    && error.records[0].field_name === 'WAERS' && error.records[0].document === '4500000001'
    && error.records[0].value === 'eu');
  const { db: other, load_id: otherLoad } = await database(t);
  await other.run(UPDATE('jod.raw.EKKO').set({ BUKRS: 'ZZ99' }).where({ load_id: otherLoad, EBELN: '4500000001' }));
  // A company with no T001 row is the named company_currency_missing STOP, naming the company.
  await assert.rejects(poLedger(other, otherLoad, '2026'), (error) => error.code === 'company_currency_missing'
    && error.records[0].company_code === 'ZZ99' && error.records[0].table_name === 'T001'
    && error.records[0].field_name === 'WAERS');
});

test('a PO with a blank or 00000000 date is listed as blank mandatory date in every year, never forced into one', async (t) => {
  const { db, load_id } = await database(t);
  await db.run(UPDATE('jod.raw.EKKO').set({ BEDAT: '00000000' }).where({ load_id, EBELN: '4500000001' }));
  const listed = async (year) => (await poLedger(db, load_id, year)).excluded.filter((row) => row.document_key === '4500000001');
  const rows2026 = await listed('2026');
  assert.equal(rows2026.length, 2, 'both PO items of the blank-date PO are listed');
  assert.ok(rows2026.every((row) => row.reason === 'blank mandatory date' && row.period === undefined), 'period unknown, never a sentinel month');
  assert.ok(rows2026.every((row) => row.document?.currency === 'BHD' && row.local === undefined), 'the document net is known; the local one is not guessed');
  assert.equal((await listed('2025')).length, 2, 'a blank date belongs to no year, so the year filter never drops it');
  const ledger = await poLedger(db, load_id, '2026');
  assert.equal(line(ledger, '4500000001'), undefined, 'and it is not valued');
  assert.ok(ledger.lines.every((row) => row.document_date.startsWith('2026')), 'no line gets a fake period');
  // A date that is present but malformed is still a refusal, not a listing: the named
  // malformed_value STOP naming EKKO/BEDAT (F7 review), never the bare sapDate sentence.
  await db.run(UPDATE('jod.raw.EKKO').set({ BEDAT: '20261340' }).where({ load_id, EBELN: '4500000001' }));
  await assert.rejects(poLedger(db, load_id, '2026'), (error) => error.code === 'malformed_value'
    && error.records[0].table_name === 'EKKO' && error.records[0].field_name === 'BEDAT'
    && error.records[0].document === '4500000001' && error.records[0].value === '20261340');
});

test('a PO with a blank vendor keeps its line under the NO_SUPPLIER bucket', async (t) => {
  const { db, load_id } = await database(t);
  await db.run(UPDATE('jod.raw.EKKO').set({ LIFNR: '' }).where({ load_id, EBELN: '4500000001' }));
  const ledger = await poLedger(db, load_id, '2026');
  assert.deepEqual(ledger.lines.filter((row) => row.document_key === '4500000001').map((row) => row.vendor),
    ['NO_SUPPLIER', 'NO_SUPPLIER']);
  assert.ok(ledger.lines.filter((row) => row.document_key !== '4500000001').every((row) => row.vendor !== 'NO_SUPPLIER'));
});

test('a malformed mandatory PO date refuses even when its year is not the requested one', async (t) => {
  const { db, load_id } = await database(t);
  await db.run(UPDATE('jod.raw.EKKO').set({ BEDAT: '20261340' }).where({ load_id, EBELN: '4500000001' }));
  // The year filter runs after validation: a bad date of another year must not be silently skipped.
  // Both cohorts refuse with the same named malformed_value STOP (F7 review).
  const malformedBedat = (error) => error.code === 'malformed_value'
    && error.records[0].table_name === 'EKKO' && error.records[0].field_name === 'BEDAT'
    && error.records[0].value === '20261340';
  await assert.rejects(poLedger(db, load_id, '2025'), malformedBedat);
  await assert.rejects(poLedger(db, load_id, '2026'), malformedBedat);
});

test('a listed return with a negative net keeps its exact signed contributions and is never a marker', async (t) => {
  const { db, load_id } = await database(t);
  // 4500000001/20 is a return item with no history: make its net negative so the ledger lists it.
  await db.run(UPDATE('jod.raw.EKPO').set({ NETWR: '-100' }).where({ load_id, EBELN: '4500000001', EBELP: '00020' }));
  const ledger = await poLedger(db, load_id, '2026');
  const listed = ledger.excluded.find((row) => row.document_key === '4500000001' && row.line_key === '00020');
  assert.equal(listed.reason, 'negative net');
  // The net is exact and negative (it used to be suppressed into a marker).
  assert.equal(listed.document.net, '-10.000');
  // Committed counts the return turned: -(-10) = +10. Open is clamped at zero, and the history is exactly zero.
  assert.equal(listed.document.committed, '10.000');
  assert.equal(listed.document.open, '0.000');
  assert.deepEqual([listed.document.received, listed.document.invoiced], ['0', '0']);
  // The local side is exact too (the BHD to JPY rate is known): magnitude converted, sign kept.
  assert.equal(listed.local.net, '-100');
  assert.equal(listed.local.committed, '100');
  assert.deepEqual(ledgerMarkers(ledger.excluded, 'period'), [], 'a known-currency row is an adjustment, not a marker');

  // The adjusted source control matches the built rows with the signed contribution, and not with the unsigned net.
  const actual = { company_code: 'S001', basis: 'DOCUMENT', currency: 'BHD', lines: 1, total: '90.000' };
  const expected = { ...actual, lines: 2, total: '100.000' }; // source still holds the listed return's +10
  const adjustment = ledgerAdjustments(ledger.excluded).find((row) => row.company_code === 'S001' && row.basis === 'DOCUMENT' && row.currency === 'BHD');
  assert.deepEqual([adjustment.total, adjustment.committed], ['-10.000', '10.000']);
  assert.equal(reconcileRow(actual, expected, [adjustment], 'none', COMMITTED_FIELDS), 'adjusted');
  assert.equal(reconcileRow(actual, expected, [{ ...adjustment, committed: undefined }], 'none', COMMITTED_FIELDS), 'none',
    'without the exact signed contribution the group never reconciles');
});

test('a listed line contributes the measure\'s own open amount, by the canonical invoice_expected flag', async (t) => {
  const { db, load_id } = await database(t);
  const v2 = (row) => ({
    company_code: row.company_code, document_key: row.document_key, line_key: row.line_key,
    document_date: row.document_date, document_category: row.document_category, item_state: row.item_state,
    return_item: row.return_item, net_document: row.net_document, currency_document: row.currency_document,
    net_local: row.net_local, currency_local: row.currency_local, consumed_document: row.consumed_document,
    consumed_local: row.consumed_local, delivery_completed: row.delivery_completed, final_invoice: row.final_invoice,
    invoice_expected: row.invoice_expected, received_document: row.received_document, received_local: row.received_local,
    invoiced_document: row.invoiced_document, invoiced_local: row.invoiced_local,
  });
  // The measure's own open total for one line, with its net and progress controls read from that line.
  const measureOpen = (row) => Object.fromEntries(calculateOpenCommitment([row], {
    currency_decimals: { BHD: 3, JPY: 0 },
    company_currencies: { [row.company_code]: row.currency_local },
    controls: [
      { basis: 'DOCUMENT', company_code: row.company_code, currency: row.currency_document, count: 1, total: row.net_document },
      { basis: 'LOCAL', company_code: row.company_code, currency: row.currency_local, count: 1, total: row.net_local },
    ],
    progress_controls: [
      { basis: 'DOCUMENT', company_code: row.company_code, currency: row.currency_document, received: row.received_document, invoiced: row.invoiced_document },
      { basis: 'LOCAL', company_code: row.company_code, currency: row.currency_local, received: row.received_local, invoiced: row.invoiced_local },
    ],
    settings: { metric_revision: 'committed-v1', categories: ['PO', 'SCHEDULING_AGREEMENT'], included_states: ['ACTIVE'] },
    companies: [row.company_code],
  }).map((group) => [group.basis, group.total]));
  // 4500000011 is invoice-expected (REPOS X) but delivered complete with no history: its open limit is received = 0.
  await db.run(UPDATE('jod.raw.EKPO').set({ ELIKZ: 'X' }).where({ load_id, EBELN: '4500000011' }));
  const valued = await poLedger(db, load_id, '2026');
  const rows = { '4500000009': v2(line(valued, '4500000009')), '4500000011': v2(line(valued, '4500000011')) };
  // Listed without changing their values: an unknown PO category keeps every amount exact.
  await db.run(UPDATE('jod.raw.EKKO').set({ BSTYP: 'Z' }).where({ load_id, EBELN: { in: ['4500000009', '4500000011'] } }));
  const listed = (ledger, document) => ledger.excluded.find((row) => row.document_key === document);
  const open = (row) => ({ DOCUMENT: row.document.open, LOCAL: row.local.open });

  // 4500000009 has REPOS blank and history: not expected, so its open is zero whatever the history says.
  const withHistory = listed(await poLedger(db, load_id, '2026'), '4500000009');
  assert.deepEqual([withHistory.document.net, withHistory.local.net], ['8.000', '80']);
  assert.deepEqual(open(withHistory), measureOpen(rows['4500000009']));
  assert.deepEqual([withHistory.document.received, withHistory.document.invoiced], [undefined, undefined], 'a partial history total is never claimed');

  // No history: the open limit is the net, but a blank REPOS line is still not expected, so its open is zero, not net.
  await db.run(DELETE.from('jod.raw.EKBE').where({ load_id, EBELN: '4500000009' }));
  const noHistory = listed(await poLedger(db, load_id, '2026'), '4500000009');
  assert.deepEqual([noHistory.document.net, noHistory.local.net], ['8.000', '80']);
  assert.deepEqual([noHistory.document.open, noHistory.local.open], ['0.000', '0']);
  assert.deepEqual([noHistory.document.received, noHistory.document.invoiced], ['0', '0']);
  assert.deepEqual(open(noHistory), measureOpen(rows['4500000009']));
  assert.equal(ledgerAdjustments([noHistory]).find((row) => row.basis === 'DOCUMENT').open, '0.000', 'the adjustment carries the measure\'s open, not the net');

  // 4500000011 is REPOS X: the flag never zeroes it; delivered complete with no history, its limit is zero.
  const delivered = listed(await poLedger(db, load_id, '2026'), '4500000011');
  assert.deepEqual([delivered.document.net, delivered.local.net], ['400', '0.100']);
  assert.deepEqual(open(delivered), measureOpen(rows['4500000011']));
});

test('listed-row adjustments sum each contribution exactly and never claim a partial progress total, in any order', () => {
  const row = (overrides) => ({ company_code: 'S001', document_key: '1', line_key: '10', reason: 'negative net',
    state: 'ACTIVE', return_item: 'N', ...overrides });
  const withProgress = row({ document: { currency: 'EUR', net: '5.00', committed: '5.00', open: '5.00', received: '5.00', invoiced: '0.00' } });
  const noProgress = row({ document_key: '2', document: { currency: 'EUR', net: '7.00', committed: '-7.00', open: '0.00' } });
  for (const list of [[withProgress, noProgress], [noProgress, withProgress]]) {
    const [group] = ledgerAdjustments(list);
    assert.deepEqual([group.lines, group.total, group.committed, group.open, group.received, group.invoiced],
      [2, '12.00', '-2.00', '5.00', undefined, undefined],
      'a row without progress makes the whole group incomplete, whatever the order');
  }
  const [deleted] = ledgerAdjustments([row({ state: 'DELETED', return_item: 'Y',
    document: { currency: 'EUR', net: '10.00', committed: '0.00', open: '0.00' } })]);
  assert.deepEqual([deleted.committed, deleted.open], ['0.00', '0.00'], 'a deleted line contributes consumed (zero), never its net');
});

test('markers aggregate by their own shape key, so several months never repeat a key', () => {
  const listed = (period) => ({ company_code: 'S001', document_key: '1', line_key: '10', reason: 'blank PO currency', period });
  const exclusions = [listed('2026-01'), listed('2026-02'), listed(undefined)];
  assert.deepEqual(ledgerMarkers(exclusions, 'period').map((m) => [m.period, m.lines]),
    [['2026-01', 1], ['2026-02', 1], ['UNKNOWN', 1]]);
  assert.deepEqual(ledgerMarkers(exclusions, 'all').map((m) => [m.period, m.lines]), [['ALL', 3]]);
  assert.deepEqual(ledgerMarkers(exclusions, 'build').map((m) => [m.count, m.total]), [[3, '0']]);
  assert.deepEqual(ledgerMarkers(exclusions, 'progress').map((m) => [m.received, m.invoiced]), [['0', '0']]);
});

test('currencyOffenders lists distinct bad company and currency pairs with counts, most frequent first, capped', () => {
  const companies = new Map([['A001', 'EUR'], ['B001', 'GBP'], ['C001', 'x']]);
  const orders = [
    { BUKRS: 'A001', WAERS: 'EUR' }, { BUKRS: 'A001', WAERS: 'EU' }, { BUKRS: 'A001', WAERS: 'EU' }, { BUKRS: 'Q', WAERS: 'GBP' },
    { BUKRS: 'C001', WAERS: 'USD' }, { BUKRS: 'B001', WAERS: null }, { BUKRS: 'B001', WAERS: '' },
  ];
  assert.equal(currencyOffenders(orders, companies),
    '"A001": PO currency "EU" (2 POs); "C001": company currency "x" (1 POs); "Q": company not in T001 (1 POs)');
  assert.equal(currencyOffenders([{ BUKRS: 'A001', WAERS: 'EUR' }], companies), 'none found in the cohort');
  assert.match(currencyOffenders(orders, companies, 2), /; and 1 more$/);
});
