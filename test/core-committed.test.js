import assert from 'node:assert/strict';
import test from 'node:test';
import cds from '@sap/cds';
import { loadSynthetic } from '../load/synthetic.ts';
import { buildCommitted, committedState } from '../srv/core-committed.ts';

const model = await cds.load('db');

async function database(t) {
  const db = await cds.deploy(model).to({ kind: 'sqlite', credentials: { url: ':memory:' } });
  db.model = cds.compile.for.nodejs(model);
  t.after(() => db.disconnect());
  return db;
}

const controls = [
  { basis: 'DOCUMENT', company_code: 'S003', currency: 'EUR', count: 2, total: '20.00' },
  { basis: 'LOCAL', company_code: 'S003', currency: 'EUR', count: 2, total: '20.00' },
  { basis: 'DOCUMENT', company_code: 'S004', currency: 'EUR', count: 1, total: '27.50' },
  { basis: 'LOCAL', company_code: 'S004', currency: 'EUR', count: 1, total: '27.50' },
];

test('SAP held state takes precedence over the blocked deletion indicator', () => {
  assert.equal(committedState({ LOEKZ: 'S' }, { MEMORY: 'X' }), 'HELD');
  assert.equal(committedState({ LOEKZ: 'S' }, { MEMORY: '' }), 'BLOCKED');
});

test('the RAW adapter refuses a seven-place currency even when its amount fits six places', async (t) => {
  const db = await database(t);
  const load_id = await loadSynthetic(db, 'committed');
  await db.run(cds.ql.INSERT.into('jod.raw.TCURX').entries({
    load_id, source: 'synthetic', CURRKEY: 'EUR', CURRDEC: 7,
  }));
  await db.run(cds.ql.UPDATE('jod.raw.EKPO').set({ NETWR: '100000.00' }).where({
    load_id, MANDT: '300', EBELN: '4500000091', EBELP: '00010',
  }));

  // F7 (ruling 5): an unusable CURRDEC is the named malformed_value STOP, not the helper's bare sentence
  // (the same update the DPC TCURX tests carry). The refusal is unchanged; only its name is now asserted.
  await assert.rejects(buildCommitted(db, load_id, controls), (error) =>
    error.code === 'malformed_value' && error.records[0].table_name === 'TCURX' && error.records[0].field_name === 'CURRDEC');
  assert.equal((await db.run(cds.ql.SELECT.from('jod.core.CommittedLines').where({ load_id }))).length, 0);
});
