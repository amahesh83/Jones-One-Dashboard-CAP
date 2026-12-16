import assert from 'node:assert/strict';
import test from 'node:test';
import cds from '@sap/cds';
import { loadSynthetic } from '../load/synthetic.ts';
import { buildInvoiced } from '../srv/core-invoiced.ts';
import { buildCommitted } from '../srv/core-committed.ts';
import { activeVersion, publishInvoiced, publishMeasure, rollbackInvoiced, stageCommitted, stageInvoiced } from '../srv/publish.ts';

const model = await cds.load('db');
const { SELECT } = cds.ql;

async function database() {
  const db = await cds.deploy(model).to({ kind: 'sqlite', credentials: { url: ':memory:' } });
  db.model = cds.compile.for.nodejs(model);
  return db;
}

// The source system's totals for the synthetic invoiced load, stated by hand.
const total = (company_code, basis, currency, lines, amount) =>
  ({ company_code, period: '2026-01', basis, currency, lines, total: amount });
const controls = [
  total('S001', 'DOCUMENT', 'BHD', 4, '80.000'),
  total('S001', 'LOCAL', 'JPY', 4, '800'),
  total('S002', 'DOCUMENT', 'JPY', 1, '100'),
  total('S002', 'LOCAL', 'BHD', 1, '0.250'),
];

async function invoicedLoad(db) {
  const load_id = await loadSynthetic(db, 'invoiced');
  await buildInvoiced(db, load_id);
  return load_id;
}

async function stage(db, expected = controls) {
  const load_id = await invoicedLoad(db);
  return stageInvoiced(db, load_id, expected);
}

const count = async (db, entity, where = {}) => (await db.run(SELECT.from(`jod.mart.${entity}`).where(where))).length;
const everything = async (db) => [await count(db, 'Versions'), await count(db, 'ControlTotals'), await count(db, 'InvoiceLines')];

test('a load that matches its control totals goes live only when published', async () => {
  const db = await database();
  assert.deepEqual(await stage(db), { version: 1, status: 'checked', problem: '' });
  assert.equal(await activeVersion(db), null);
  await publishInvoiced(db, 1);
  assert.equal(await activeVersion(db), 1);
  assert.equal(await count(db, 'InvoiceLines', { version: 1 }), 5);
  assert.equal(await count(db, 'ControlTotals', { version: 1 }), 4);
});

test('a failed batch never goes live and the last good version stays', async () => {
  const db = await database();
  await stage(db);
  await publishInvoiced(db, 1);
  const bad = {
    'one fils out': [{ ...controls[0], total: '80.001' }, ...controls.slice(1)],
    'a row missing': [{ ...controls[0], lines: 5 }, ...controls.slice(1)],
    'a group the source does not have': controls.slice(1),
    'a group we did not load': [...controls, total('S003', 'LOCAL', 'EUR', 1, '1.00')],
    'another month': controls.map((c) => ({ ...c, period: '2026-02' })),
    'a repeated total': [...controls, controls[0]],
    'no totals at all': [],
  };
  for (const [label, expected] of Object.entries(bad)) {
    const { version, status, problem } = await stage(db, expected);
    assert.equal(status, 'failed', label);
    assert.ok(problem, label);
    await assert.rejects(publishInvoiced(db, version), /Only a checked version/, label);
    assert.equal(await count(db, 'InvoiceLines', { version }), 0, label);
  }
  await assert.rejects(publishInvoiced(db, 99), /Only a checked version/);
  assert.equal(await activeVersion(db), 1);
});

test('a failed load cannot be restaged with replacement controls', async () => {
  const db = await database();
  const load_id = await invoicedLoad(db);
  const bad = [{ ...controls[0], total: '80.001' }, ...controls.slice(1)];
  const first = await stageInvoiced(db, load_id, bad);
  assert.equal(first.status, 'failed');
  await assert.rejects(stageInvoiced(db, load_id, controls), /Load has already been staged/);
  await assert.rejects(publishInvoiced(db, first.version), /Only a checked version/);
  assert.equal(await count(db, 'Versions'), 1);
  assert.equal(await activeVersion(db), null);
});

test('RAW BSIK amount survives CORE, staging and MART exactly', async () => {
  const db = await database();
  const load_id = await loadSynthetic(db, 'invoiced');
  const invoice = (DMBTR) => db.run(cds.ql.UPDATE('jod.raw.BSIK').set({ DMBTR })
    .where({ load_id, MANDT: '300', BELNR: '1900000002' }));
  // Sixteen significant digits: stock SQLite stores a different last digit.
  await assert.rejects(invoice('90071992547409.93'), /cannot hold this amount exactly/);
  // Independent BHD control: SAP DMBTR 9007199254740.03 shifts one decimal place to 900719925474.003.
  await invoice('9007199254740.03');
  const [{ DMBTR }] = await db.run(SELECT.from('jod.raw.BSIK').columns('DMBTR').where({
    load_id, MANDT: '300', BELNR: '1900000002',
  }));
  assert.equal(DMBTR, '9007199254740.03');
  await buildInvoiced(db, load_id);
  const [core] = await db.run(SELECT.from('jod.core.InvoiceLines').columns('net_local')
    .where({ load_id, company_code: 'S002' }));
  assert.equal(core.net_local, '900719925474.003000');
  const expected = controls.map((c) => (c.company_code === 'S002' && c.basis === 'LOCAL'
    ? { ...c, total: '900719925474.003' } : c));
  assert.deepEqual(await stageInvoiced(db, load_id, expected), { version: 1, status: 'checked', problem: '' });
  const [kept] = await db.run(SELECT.from('jod.mart.ControlTotals')
    .where({ version: 1, company_code: 'S002', basis: 'LOCAL' }));
  assert.equal(kept.total, '900719925474.003000');
});

test('the switch is all or nothing', async () => {
  const db = await database();
  await stage(db);
  await publishInvoiced(db, 1);
  await stage(db);
  // The connection drops after the pointer was written but before the commit.
  const broken = { tx: (work) => db.tx(async (tx) => { await work(tx); throw new Error('connection lost'); }) };
  await assert.rejects(publishInvoiced(broken, 2), /connection lost/);
  assert.equal(await activeVersion(db), 1);
  await publishInvoiced(db, 2);
  assert.equal(await activeVersion(db), 2);
});

test('rollback points back to the previous version and deletes nothing', async () => {
  const db = await database();
  await stage(db);
  await assert.rejects(rollbackInvoiced(db), /No previous version/);
  await publishInvoiced(db, 1);
  await assert.rejects(rollbackInvoiced(db), /No previous version/);
  await stage(db);
  await publishInvoiced(db, 2);
  await assert.rejects(publishInvoiced(db, 1), /use rollback/);
  const before = await everything(db);
  assert.equal(await rollbackInvoiced(db), 1);
  assert.equal(await activeVersion(db), 1);
  assert.deepEqual(await everything(db), before);
  await assert.rejects(rollbackInvoiced(db), /No previous version/);
  await publishInvoiced(db, 2);
  assert.equal(await activeVersion(db), 2);
});

const committedRawControls = [
  { basis: 'DOCUMENT', company_code: 'S003', currency: 'EUR', count: 2, total: '20.00' },
  { basis: 'LOCAL', company_code: 'S003', currency: 'EUR', count: 2, total: '20.00' },
  { basis: 'DOCUMENT', company_code: 'S004', currency: 'EUR', count: 1, total: '27.50' },
  { basis: 'LOCAL', company_code: 'S004', currency: 'EUR', count: 1, total: '27.50' },
];
const committedTotals = [
  total('S003', 'DOCUMENT', 'EUR', 2, '10.00'),
  total('S003', 'LOCAL', 'EUR', 2, '10.00'),
  total('S004', 'DOCUMENT', 'EUR', 1, '27.50'),
  total('S004', 'LOCAL', 'EUR', 1, '27.50'),
];
const committedZeroTotals = committedTotals.map((control) => ({ ...control, lines: 0, total: '0' }));

test('the drop guard ignores marker rows but still refuses a company or month that really leaves', async () => {
  const db = await database();
  // Version 1 carries count-only markers (UNVALUED/AGEING/COVERAGE) in months no valued group holds.
  const markers = [
    { company_code: 'S003', period: '2025-11', basis: 'UNVALUED', currency: 'XXX', lines: 1, total: '0' },
    { company_code: 'S003', period: '2025-12', basis: 'AGEING', currency: 'XXX', lines: 1, total: '0' },
    { company_code: 'S004', period: '2025-12', basis: 'COVERAGE', currency: 'XXX', lines: 1, total: '0' },
  ];
  const firstLoad = await loadSynthetic(db, 'committed');
  await buildCommitted(db, firstLoad, committedRawControls);
  const first = await stageCommitted(db, firstLoad, committedTotals, { markers });
  assert.deepEqual([first.status, first.problem], ['checked', '']);
  await publishMeasure(db, 'committed', first.version);

  // The markers are gone from version 2: they are not company/month groups, so publishing is allowed.
  const secondLoad = await loadSynthetic(db, 'committed');
  await buildCommitted(db, secondLoad, committedRawControls);
  const second = await stageCommitted(db, secondLoad, committedTotals);
  assert.deepEqual([second.status, second.problem], ['checked', '']);
  await publishMeasure(db, 'committed', second.version);
  assert.equal(await activeVersion(db, 'committed'), second.version);

  // A real month change (the PO dates move to February) is still refused, naming the dropped groups.
  const thirdLoad = await loadSynthetic(db, 'committed');
  await db.run(cds.ql.UPDATE('jod.raw.EKKO').set({ BEDAT: '20260210' }).where({ load_id: thirdLoad }));
  await buildCommitted(db, thirdLoad, committedRawControls);
  const third = await stageCommitted(db, thirdLoad, committedTotals.map((row) => ({ ...row, period: '2026-02' })));
  assert.equal(third.status, 'checked');
  await assert.rejects(publishMeasure(db, 'committed', third.version),
    /Version drops published company and month groups: S003 2026-01; S004 2026-01/);
  assert.equal(await activeVersion(db, 'committed'), second.version, 'the last good version stays live');
});

test('a reconciled zero-eligible Committed load can replace live rows, while missing totals still fail', async () => {
  const db = await database();
  const firstLoad = await loadSynthetic(db, 'committed');
  await buildCommitted(db, firstLoad, committedRawControls);
  const first = await stageCommitted(db, firstLoad, committedTotals);
  assert.equal(first.status, 'checked');
  await publishMeasure(db, 'committed', first.version);
  assert.equal(await activeVersion(db, 'committed'), first.version);

  const replacementLoad = await loadSynthetic(db, 'committed');
  await db.run(cds.ql.UPDATE('jod.raw.EKKO').set({ MEMORY: 'X' }).where({ load_id: replacementLoad, MANDT: '300' }));
  await buildCommitted(db, replacementLoad, committedRawControls);
  const replacement = await stageCommitted(db, replacementLoad, committedZeroTotals);
  assert.deepEqual(replacement, { version: 2, status: 'checked', problem: '' });
  await publishMeasure(db, 'committed', replacement.version);
  assert.equal(await activeVersion(db, 'committed'), replacement.version);
  assert.equal(await count(db, 'CommittedLines', { version: replacement.version }), 0);

  const missingLoad = await loadSynthetic(db, 'committed');
  await db.run(cds.ql.UPDATE('jod.raw.EKKO').set({ MEMORY: 'X' }).where({ load_id: missingLoad, MANDT: '300' }));
  await buildCommitted(db, missingLoad, committedRawControls);
  const missing = await stageCommitted(db, missingLoad, []);
  assert.equal(missing.status, 'failed');
  await assert.rejects(publishMeasure(db, 'committed', missing.version), /Only a checked version/);
  assert.equal(await activeVersion(db, 'committed'), replacement.version);
});
