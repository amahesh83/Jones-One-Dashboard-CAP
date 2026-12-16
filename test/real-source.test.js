// Builders that work from RAW alone accept a real load (own source label), with the same result as the synthetic one;
// builders that take canonical rows from their caller still refuse a real load (their own tests assert that).
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import cds from '@sap/cds';
import { loadSynthetic } from '../load/synthetic.ts';
import { buildDpc } from '../srv/core-dpc.ts';
import { buildReceived } from '../srv/core-received.ts';
import { buildTiming } from '../srv/core-timing.ts';
import { knownSource } from '../srv/load-source.ts';

const model = await cds.load(['db', 'srv']);
const db = await cds.deploy(model).to({ kind: 'sqlite', credentials: { url: ':memory:' } });
db.model = cds.compile.for.nodejs(model);
const { SELECT, UPDATE, INSERT } = cds.ql;

const rawTables = Object.entries(db.model.definitions)
  .filter(([n, d]) => n.startsWith('jod.raw.') && d.kind === 'entity' && n !== 'jod.raw.Loads').map(([n]) => n);

// A synthetic scenario that carries a real source label, as a real load does: fixture rows, relabelled for the test only.
async function labelled(scenario, source) {
  const load_id = await loadSynthetic(db, scenario);
  for (const table of rawTables) await db.run(UPDATE(table).set({ source }).where({ load_id }));
  await db.run(UPDATE('jod.raw.Loads').set({ source }).where({ load_id }));
  return load_id;
}

const input = {
  windows: { period: { from: '2025-01-01', through: '2025-01-31' }, running_total: { from: '2025-01-01', through: '2025-01-31' } },
  source_counts: [{ company_code: 'S003', chain_rows: 2, document_rows: 8, segment_rows: 16 }],
  fi_controls: [{ BUKRS: 'S003', CURRENCY: 'EUR', POSTING_KEY: '39', SP_GL_IND: 'K', SHKZG: 'H', AMT_DOCCUR_NET: '1.00' }],
};

test('DPC builds from a real-labelled load and gets what the synthetic load gets', async () => {
  const synthetic = await buildDpc(db, await loadSynthetic(db, 'down-payments'), input);
  const real = await buildDpc(db, await labelled('down-payments', 'qas-extract'), input);
  assert.deepEqual(real, synthetic);
  assert.ok(real.chains.length > 0);
});

test('DPC reads only the rows that carry its load label', async () => {
  const load_id = await labelled('down-payments', 'qas-extract');
  // The same chain rows under another label are not this load's rows: coverage counts then differ and the build refuses.
  await db.run(UPDATE('jod.raw.SAPPCE_TDPC21').set({ source: 'other-extract' }).where({ load_id }));
  await assert.rejects(buildDpc(db, load_id, input), /coverage does not match/);
});

// A small receipts load under any label; `stray` adds a receipt row that carries another label.
async function receiptsLoad(load_id, source, stray = false) {
  const put = (table, entries) => db.run(INSERT.into(table).entries(entries.map((e) => ({ load_id, source, ...e }))));
  await db.run(INSERT.into('jod.raw.Loads').entries({ load_id, source, client: '300', loaded_at: new Date().toISOString() }));
  await put('jod.raw.T001', [{ MANDT: '300', BUKRS: 'S001', WAERS: 'JPY', BUTXT: 'Synthetic' }]);
  await put('jod.raw.TCURX', [{ CURRKEY: 'JPY', CURRDEC: 0 }, { CURRKEY: 'BHD', CURRDEC: 3 }]);
  await put('jod.raw.EKKO', [{ MANDT: '300', EBELN: '4500000001', BUKRS: 'S001', BSTYP: 'F', WAERS: 'BHD', BEDAT: '20260110', WKURS: '2.00000' }]);
  await put('jod.raw.EKPO', [{ MANDT: '300', EBELN: '4500000001', EBELP: '00010', NETWR: '100.00', NETPR: '10.00', PEINH: 1 }]);
  await put('jod.raw.TCURF', [{ MANDT: '300', KURST: 'M', FCURR: 'BHD', TCURR: 'JPY', GDATU: '79739898', FFACT: 1, TFACT: 1 }]);
  const event = (BELNR, BPMNG, src = source) => ({ source: src, MANDT: '300', EBELN: '4500000001', EBELP: '00010', ZEKKN: '00', VGABE: '1',
    GJAHR: '2026', BELNR, BUZEI: '0001', BUDAT: '20260120', SHKZG: 'S', WAERS: 'BHD', WRBTR: '0.00', DMBTR: '0.00', HSWAE: 'JPY', BPMNG, MENGE: BPMNG });
  await put('jod.raw.EKBE', [event('5000000001', '2.000'), event('5000000002', '1.000'), ...(stray ? [event('5000000003', '9.000', 'dev-extract')] : [])]);
  return load_id;
}

test('Received on a real label writes what the synthetic load writes, and ignores rows with another label', async () => {
  const strip = (rows) => rows.map((row) => Object.fromEntries(Object.entries(row).filter(([k]) => k !== 'load_id' && k !== 'source')))
    .sort((x, y) => JSON.stringify(x).localeCompare(JSON.stringify(y)));
  const read = (load_id) => db.run(SELECT.from('jod.core.ReceivedEvents').where({ load_id }));
  // The PO ledger refuses a load key that is not plain (it is interpolated into SQL), so these are UUIDs.
  const synthetic = randomUUID();
  await buildReceived(db, await receiptsLoad(synthetic, 'synthetic'));
  const expected = strip(await read(synthetic));
  assert.equal(expected.length, 2);

  const real = randomUUID();
  await buildReceived(db, await receiptsLoad(real, 'qas-extract'));
  assert.deepEqual(strip(await read(real)), expected);

  // A third receipt under another label is not this load's row: the result stays the same.
  const stray = randomUUID();
  await buildReceived(db, await receiptsLoad(stray, 'qas-extract', true));
  assert.deepEqual(strip(await read(stray)), expected);
});

test('Timing still refuses a real-labelled load', async () => {
  const load_id = await labelled('invoiced', 'qas-extract');
  await assert.rejects(buildTiming(db, load_id, [], [{}]), /synthetic loads only/);
});

test('a load without a recognised label is refused', async () => {
  const load_id = await loadSynthetic(db, 'down-payments');
  for (const bad of ['', 'Bad Label!', 'x']) {
    assert.equal(knownSource(bad), false, bad);
  }
  for (const good of ['synthetic', 'qas-extract', 'dev-extract']) assert.equal(knownSource(good), true, good);
  await db.run(UPDATE('jod.raw.Loads').set({ source: 'Bad Label!' }).where({ load_id }));
  await assert.rejects(buildDpc(db, load_id, input), /no recognised source label/);
  await assert.rejects(buildReceived(db, load_id), /no recognised source label/);
});
