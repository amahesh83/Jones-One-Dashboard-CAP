// The pre-load table check task: its entry loads the model from db/ sources in development and from the packaged
// srv/csn.json in production, keeps the fallback narrow, and prints/returns only the table answers.
import assert from 'node:assert/strict';
import test from 'node:test';
import cds from '@sap/cds';
import { CHECKS, main } from '../load/check-new-tables.ts';

const model = await cds.load('db');
const allYes = `${CHECKS.map((c) => `${c.table} yes`).join('\n')}\n`;

async function runMain(load, db) {
  const originalLoad = cds.load;
  const originalConnectTo = cds.connect.to;
  const originalModel = cds.model;
  const originalWrite = process.stdout.write;
  let output = '';
  cds.load = load;
  cds.connect.to = async () => db;
  process.stdout.write = (chunk) => { output += chunk; return true; };
  try {
    const code = await main();
    return { code, output, loadedModel: cds.model };
  } finally {
    cds.load = originalLoad;
    cds.connect.to = originalConnectTo;
    cds.model = originalModel;
    process.stdout.write = originalWrite;
  }
}

const row = { run: async () => [{ c: '300' }] };

test('main() loads db in development, compiles it and prints one yes/no line per table', async () => {
  const loads = [];
  const { code, output, loadedModel } = await runMain(async (name) => {
    loads.push(name);
    if (name === 'db') return model;
    throw new Error(`unexpected model load: ${name}`);
  }, row);
  assert.deepEqual(loads, ['db']);
  assert.equal(code, 0);
  assert.equal(output, allYes);
  assert.ok(loadedModel.definitions['jod.raw.Loads']);
});

test('main() falls back to srv when the packaged app has no db/ model', async () => {
  const loads = [];
  const { code, output, loadedModel } = await runMain(async (name) => {
    loads.push(name);
    if (name === 'db') {
      const missing = new Error("Couldn't find a CDS model for 'db' in /home/vcap/app");
      missing.code = 'MODEL_NOT_FOUND';
      throw missing;
    }
    if (name === 'srv') return model;
    throw new Error(`unexpected model load: ${name}`);
  }, row);
  assert.deepEqual(loads, ['db', 'srv']);
  assert.equal(code, 0);
  assert.equal(output, allYes);
  assert.ok(loadedModel.definitions['jod.raw.Loads']);
});

test('main() does not hide model errors other than MODEL_NOT_FOUND', async () => {
  const loads = [];
  const broken = new Error('synthetic parse failure');
  broken.code = 'CDS_PARSE_ERROR';
  await assert.rejects(runMain(async (name) => {
    loads.push(name);
    throw broken;
  }, row), (error) => error === broken);
  assert.deepEqual(loads, ['db']);
});

test('main() reports srv errors as they are when the fallback model is missing too', async () => {
  const loads = [];
  const missingSrv = new Error("Couldn't find a CDS model for 'srv' in /home/vcap/app");
  missingSrv.code = 'MODEL_NOT_FOUND';
  await assert.rejects(runMain(async (name) => {
    loads.push(name);
    const missing = name === 'db' ? Object.assign(new Error("Couldn't find a CDS model for 'db'"), { code: 'MODEL_NOT_FOUND' }) : missingSrv;
    throw missing;
  }, row), (error) => error === missingSrv);
  assert.deepEqual(loads, ['db', 'srv']);
});

test('main() exits 2 when a needed table says no, with only the table answers on stdout', async () => {
  const loads = [];
  const { code, output } = await runMain(async (name) => {
    loads.push(name);
    if (name === 'db') {
      const missing = new Error("Couldn't find a CDS model for 'db'");
      missing.code = 'MODEL_NOT_FOUND';
      throw missing;
    }
    return model;
  }, { run: async () => [] });
  assert.deepEqual(loads, ['db', 'srv']);
  assert.equal(code, 2);
  assert.equal(output, `${CHECKS.map((c) => `${c.table} no`).join('\n')}\n`);
});
