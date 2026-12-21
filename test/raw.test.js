import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import test from 'node:test';
import cds from '@sap/cds';
import { loadSynthetic, parseCsv, scenarios } from '../load/synthetic.ts';

const model = await cds.load('db');
const db = await cds.deploy(model).to({ kind: 'sqlite', credentials: { url: ':memory:' } });
db.model = cds.compile.for.nodejs(model);
const { SELECT } = cds.ql;
const read = (table, where) => db.run(SELECT.from(`jod.raw.${table}`).where(where));

function csvRows(folder) {
  const url = new URL(`../load/synthetic/${folder}/`, import.meta.url);
  return readdirSync(url).map((file) => [file.replace(/\.csv$/, ''), parseCsv(readFileSync(new URL(file, url), 'utf8')).rows]);
}

test('every synthetic scenario loads into RAW with its load id, source and client', async () => {
  for (const scenario of scenarios()) {
    const load_id = await loadSynthetic(db, scenario);
    const [load] = await read('Loads', { load_id });
    assert.deepEqual([load.source, load.client], ['synthetic', '300'], scenario);
    for (const [table, rows] of [...csvRows('masters'), ...csvRows(scenario)]) {
      const stored = await read(table, { load_id });
      assert.equal(stored.length, rows.length, `${scenario}/${table}`);
      assert.ok(stored.every((row) => row.source === 'synthetic'), `${scenario}/${table}`);
    }
  }
});

test('RAW keeps SAP text and exact amounts, and keeps earlier loads', async () => {
  const first = await loadSynthetic(db, 'invoiced');
  const second = await loadSynthetic(db, 'invoiced');
  for (const load_id of [first, second]) {
    const lines = await read('RSEG', { load_id, BELNR: '5100000001' });
    assert.deepEqual(lines.map((l) => [l.MANDT, l.BUZEI, l.WRBTR]).sort(), [['100', '000001', '9999.00'], ['300', '000001', '1001.25']]);
    const [open] = await read('BSIK', { load_id, MANDT: '300', BELNR: '1900000002' });
    assert.deepEqual([open.AUGDT, open.UMSKZ, open.DMBTR], ['00000000', '', '2.50']);
  }
});

test('a column RAW does not know refuses the whole load', async () => {
  const before = (await read('Loads', {})).length;
  const broken = { tx: db.tx.bind(db), model: { definitions: { ...db.model.definitions, 'jod.raw.TCURX': { elements: {} } } } };
  await assert.rejects(loadSynthetic(broken, 'invoiced'), /RAW has no TCURX column/);
  assert.equal((await read('Loads', {})).length, before);
  await assert.rejects(loadSynthetic(db, '../parity'), /Unknown synthetic scenario/);
});

test('RAW EKKO carries the purchasing group and creator ID columns', () => {
  const elements = db.model.definitions['jod.raw.EKKO'].elements;
  assert.equal(elements.EKGRP.type, 'cds.String');
  assert.equal(elements.EKGRP.length, 3);
  assert.equal(elements.ERNAM.type, 'cds.String');
  assert.equal(elements.ERNAM.length, 12);
});
