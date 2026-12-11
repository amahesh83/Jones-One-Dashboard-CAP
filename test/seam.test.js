// The seam: staging, publishing and reading work for any measure name, and synthetic scenarios are
// found by folder. Invoiced is only the first measure to use it.
import assert from 'node:assert/strict';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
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

test('a row with extra fields cannot change whose control total it is', async () => {
  const load_id = await loadSynthetic(db, 'invoiced');
  const first = await stageMeasure(db, 'extra', load_id, [group], totals([group]));
  await publishMeasure(db, 'extra', first.version);
  // Each row carries fields that name another measure and version, as a careless callback could.
  const polluted = { ...group, measure: 'elsewhere', version: 1 };
  const second = await stageMeasure(db, 'extra', await loadSynthetic(db, 'invoiced'), [group], totals([polluted]));
  assert.deepEqual(second, { version: 2, status: 'checked', problem: '' });
  await publishMeasure(db, 'extra', 2);
  assert.equal((await liveVersion(db, ['S001'], 'extra')).version, 2);
  const kept = await db.run(cds.ql.SELECT.from('jod.mart.ControlTotals').columns('measure', 'version')
    .where({ measure: { in: ['extra', 'elsewhere'] } }).orderBy('version'));
  assert.deepEqual(kept, [{ measure: 'extra', version: 1 }, { measure: 'extra', version: 2 }]);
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

test('a root given without its closing slash loads from that folder, not from beside it', async () => {
  const real = new URL('../load/synthetic/', import.meta.url);
  const [header, ...lines] = readFileSync(new URL('invoiced/BKPF.csv', real), 'utf8').trim().split('\n');
  const outer = mkdtempSync(join(tmpdir(), 'jod-synthetic-'));
  try {
    // The same scenario name in the folder and in its parent, with different rows in each.
    for (const [dir, count] of [[join(outer, 'inner'), 2], [outer, 5]]) {
      mkdirSync(join(dir, 'probe'), { recursive: true });
      cpSync(new URL('masters/', real), join(dir, 'masters'), { recursive: true });
      writeFileSync(join(dir, 'probe', 'BKPF.csv'), [header, ...lines.slice(0, count)].join('\n'));
    }
    const rows = async (root) => {
      const load_id = await loadSynthetic(db, 'probe', root);
      return (await db.run(cds.ql.SELECT.from('jod.raw.BKPF').where({ load_id }))).length;
    };
    const inner = join(outer, 'inner');
    assert.deepEqual(scenarios(pathToFileURL(inner)), ['probe']);
    assert.equal(await rows(pathToFileURL(inner)), 2, 'without the slash');
    assert.equal(await rows(pathToFileURL(`${inner}/`)), 2, 'with the slash');
    assert.equal(await rows(pathToFileURL(outer)), 5, 'the parent, as itself');
  } finally {
    rmSync(outer, { recursive: true, force: true });
  }
});

test('a folder added next to the masters is a scenario, and the list shows only what loads', async () => {
  const real = new URL('../load/synthetic/', import.meta.url);
  const dir = mkdtempSync(join(tmpdir(), 'jod-synthetic-'));
  try {
    cpSync(new URL('masters/', real), join(dir, 'masters'), { recursive: true });
    for (const name of ['brand-new', 'review_scenario', 'Upper']) cpSync(new URL('invoiced/', real), join(dir, name), { recursive: true });
    const root = pathToFileURL(`${dir}/`);
    assert.deepEqual(scenarios(root), ['brand-new']);
    const load_id = await loadSynthetic(db, 'brand-new', root);
    assert.equal((await db.run(cds.ql.SELECT.from('jod.raw.Loads').where({ load_id }))).length, 1);
    for (const name of ['review_scenario', 'Upper', 'masters']) {
      await assert.rejects(loadSynthetic(db, name, root), /Unknown synthetic scenario/, name);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
