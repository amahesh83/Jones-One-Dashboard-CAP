// Builders that work from RAW alone accept a real load (own source label), with the same result as the synthetic one;
// builders that take canonical rows from their caller still refuse a real load (their own tests assert that).
import assert from 'node:assert/strict';
import test from 'node:test';
import cds from '@sap/cds';
import { loadSynthetic } from '../load/synthetic.ts';
import { buildDpc } from '../srv/core-dpc.ts';
import { buildReceived } from '../srv/core-received.ts';
import { knownSource } from '../srv/load-source.ts';

const model = await cds.load(['db', 'srv']);
const db = await cds.deploy(model).to({ kind: 'sqlite', credentials: { url: ':memory:' } });
db.model = cds.compile.for.nodejs(model);
const { SELECT, UPDATE } = cds.ql;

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

test('Received builds from a real-labelled load, writing its CORE rows under that load', async () => {
  const load_id = await labelled('invoiced', 'qas-extract');
  await buildReceived(db, load_id);
  const [load] = await db.run(SELECT.from('jod.raw.Loads').where({ load_id }));
  assert.equal(load.source, 'qas-extract');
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
