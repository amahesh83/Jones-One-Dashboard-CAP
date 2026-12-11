// The seam: staging, publishing and reading work for any measure name, and synthetic scenarios are
// found by folder. Invoiced is only the first measure to use it.
import assert from 'node:assert/strict';
import test from 'node:test';
import cds from '@sap/cds';
import { loadSynthetic, scenarios } from '../load/synthetic.ts';
import { activeVersion, publishMeasure, rollbackMeasure, stageMeasure } from '../srv/publish.ts';
import { checkVersion, liveVersion } from '../srv/summary.ts';

const model = await cds.load('db');
const db = await cds.deploy(model).to({ kind: 'sqlite', credentials: { url: ':memory:' } });
db.model = cds.compile.for.nodejs(model);

const group = { company_code: 'S001', period: '2026-01', basis: 'DOCUMENT', currency: 'BHD', lines: 2, total: '10.000' };
const totals = (groups) => async () => groups;

test('a second measure stages, publishes and rolls back on its own pointer', async () => {
  const load_id = await loadSynthetic(db, 'invoiced');
  const staged = await stageMeasure(db, 'paid', load_id, [group], totals([group]));
  assert.deepEqual(staged, { version: 1, status: 'checked', problem: '' });
  assert.equal(await activeVersion(db, 'paid'), null);
  await publishMeasure(db, 'paid', 1);
  assert.equal(await activeVersion(db, 'paid'), 1);
  assert.equal(await activeVersion(db), null, 'Invoiced has its own pointer');
  const second = await loadSynthetic(db, 'invoiced');
  assert.equal((await stageMeasure(db, 'paid', second, [group], totals([group]))).version, 2);
  await publishMeasure(db, 'paid', 2);
  assert.equal(await rollbackMeasure(db, 'paid'), 1);
  assert.equal(await activeVersion(db, 'paid'), 1);
});

test('a measure name the version table could not hold is refused', async () => {
  const load_id = await loadSynthetic(db, 'invoiced');
  for (const name of ['a-measure-name-that-is-too-long', 'Paid', '', 'pa id']) {
    await assert.rejects(stageMeasure(db, name, load_id, [group], totals([group])), /lowercase and at most 20/, name);
  }
});

test('totals that differ from the source fail the version for any measure', async () => {
  const load_id = await loadSynthetic(db, 'invoiced');
  const staged = await stageMeasure(db, 'paid', load_id, [group], totals([{ ...group, total: '10.001' }]));
  assert.equal(staged.status, 'failed');
  assert.match(staged.problem, /Control totals differ: S001 2026-01 DOCUMENT BHD/);
  await assert.rejects(publishMeasure(db, 'paid', staged.version), /Only a checked version/);
});

test('reading a measure takes its own live version, and says which one is not published', async () => {
  const live = await liveVersion(db, ['S001', 'S002'], 'paid');
  assert.deepEqual([live.version, live.published, live.missing], [1, ['S001'], ['S002']]);
  await assert.rejects(liveVersion(db, ['S001']), /Invoiced has not been published/);
  await assert.rejects(liveVersion(db, ['S001'], 'down-payment-chains'), /Down-payment-chains has not been published/);
  await assert.rejects(liveVersion(db, ['S009'], 'paid'), /Paid has not been published/);
});

test('a view that asks for another version than the live one is refused', async () => {
  const live = await liveVersion(db, ['S001'], 'paid');
  checkVersion(live, undefined);
  checkVersion(live, '1');
  assert.throws(() => checkVersion(live, 2), /changed since this view was loaded/);
});

test('synthetic scenarios are the folders next to the masters, and nothing else loads', async () => {
  const found = scenarios();
  assert.ok(found.includes('invoiced') && found.includes('down-payments'));
  assert.ok(!found.includes('masters'));
  for (const name of ['masters', 'nope', '../synthetic/invoiced', 'Invoiced', '']) {
    await assert.rejects(loadSynthetic(db, name), /Unknown synthetic scenario/, name);
  }
});
