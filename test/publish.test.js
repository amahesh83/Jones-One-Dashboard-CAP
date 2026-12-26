import assert from 'node:assert/strict';
import test from 'node:test';
import cds from '@sap/cds';
import { loadSynthetic } from '../load/synthetic.ts';
import { JOBS } from '../load/run-now.ts';
import { clearUnpublished } from '../load/rebuild.ts';
import { buildInvoiced } from '../srv/core-invoiced.ts';
import { buildCommitted } from '../srv/core-committed.ts';
import { activeVersion, publishInvoiced, publishMeasure, rollbackInvoiced, stageCommitted, stageInvoiced, stageMeasure } from '../srv/publish.ts';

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

const invoicedJob = JOBS.find((job) => job.measure === 'invoiced');
const runCtx = (db, load_id) => ({ db, load_id, year: '2026', client: '300' });
const noControls = { read: async () => [] };

// Every invoice row is listed for its blank document currency, with an unknown month so
// each contribution is UNVALUED (a count-only marker): zero invoice lines are counted.
async function allListedInvoiced(db) {
  const load_id = await loadSynthetic(db, 'invoiced');
  await db.run(cds.ql.UPDATE('jod.raw.EKBE').set({ WAERS: '', HSWAE: '', BUDAT: '' }).where({ load_id, MANDT: '300', VGABE: '2' }));
  await db.run(cds.ql.UPDATE('jod.raw.BSIK').set({ WAERS: '' }).where({ load_id, MANDT: '300' }));
  await db.run(cds.ql.UPDATE('jod.raw.BSAK').set({ WAERS: '' }).where({ load_id, MANDT: '300' }));
  await db.run(cds.ql.UPDATE('jod.raw.BKPF').set({ BUDAT: '' }).where({ load_id, MANDT: '300' }));
  return load_id;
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

test('staging rejects a control-total basis longer than the ControlTotals column', async () => {
  const db = await database();
  const load_id = 'long-basis';
  await db.run(cds.ql.INSERT.into('jod.raw.Loads').entries({ load_id, source: 'synthetic', client: '300', loaded_at: new Date().toISOString() }));
  const good = { company_code: 'S001', period: '2026-01', basis: 'DOCUMENT', currency: 'EUR', lines: 1, total: '1.00' };
  const long = { ...good, basis: 'SPECIAL_GL' }; // 10 characters: the column holds 8
  await assert.rejects(stageMeasure(db, 'invoiced', load_id, [long], async () => [good]),
    /control total basis is at most 8 characters: 'SPECIAL_GL'/);
  await assert.rejects(stageMeasure(db, 'invoiced', load_id, [good], async () => [long]),
    /control total basis is at most 8 characters: 'SPECIAL_GL'/);
  assert.equal(await count(db, 'Versions'), 0, 'nothing is staged on a refusal');
  assert.equal(await count(db, 'ControlTotals'), 0, 'no control total is written');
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

test('an all-listed Invoiced load with no source control totals cannot certify an empty population', async () => {
  const probe = await database();
  const probeLoad = await allListedInvoiced(probe);
  const { exceptions } = await buildInvoiced(probe, probeLoad);
  assert.equal(exceptions.length > 0, true, 'the rows are listed');
  assert.equal(exceptions.every((exception) => exception.contributions.length > 0
    && exception.contributions.every((item) => item.basis === 'UNVALUED')), true, 'every contribution is a count-only marker');
  const lines = await probe.run(SELECT.from('jod.core.InvoiceLines').where({ load_id: probeLoad }));
  assert.equal(lines.length, 0, 'no listed row is counted');

  const db = await database();
  const load_id = await allListedInvoiced(db);
  await assert.rejects(invoicedJob.run(db, load_id, noControls, runCtx(db, load_id)),
    /No Invoiced control totals from the source: the listed rows cannot certify an empty population/);
  const [listed] = await db.run(SELECT.from('jod.core.DataNotes').where({ load_id, measure: 'invoiced', reason: 'blank_document_currency' }));
  assert.equal(Boolean(listed), true, 'the listed rows stay visible');
  assert.equal(await activeVersion(db), null);
  assert.equal(await count(db, 'Versions'), 0);
});

test('an established Invoiced version survives an all-listed refusal', async () => {
  const db = await database();
  const good = await stage(db);
  assert.equal(good.status, 'checked');
  await publishInvoiced(db, good.version);
  assert.equal(await activeVersion(db), 1);
  const load_id = await allListedInvoiced(db);
  await assert.rejects(invoicedJob.run(db, load_id, noControls, runCtx(db, load_id)),
    /No Invoiced control totals from the source: the listed rows cannot certify an empty population/);
  assert.equal(await activeVersion(db), 1, 'the last good version stays live');
});

test('a listed blank local currency is reconciled against the source and published', async () => {
  const db = await database();
  const load_id = await loadSynthetic(db, 'invoiced');
  // EKBE-DMBTR is always the company currency: with HSWAE blank the local amount is still known.
  await db.run(cds.ql.UPDATE('jod.raw.EKBE').set({ HSWAE: '' }).where({ load_id, MANDT: '300', BELNR: '5100000001', BUZEI: '000001' }));
  const { exceptions } = await buildInvoiced(db, load_id);
  const listed = exceptions.filter((exception) => exception.code === 'blank_local_currency');
  assert.equal(listed.length, 1);
  assert.deepEqual(listed[0].contributions.map((item) => [item.set, item.basis, item.period, item.currency, item.amount]), [
    ['total', 'DOCUMENT', '2026-01', 'BHD', '100.125'],
    ['total', 'LOCAL', '2026-01', 'JPY', '1000'],
  ], 'both bases are valued, so both controls can be taken down exactly');
  const staged = await stageInvoiced(db, load_id, controls, { exceptions });
  assert.equal(staged.status, 'checked');
  await publishInvoiced(db, staged.version);
  assert.equal(await activeVersion(db), staged.version);
});

test('a listed row that cannot be reconciled is held: the last good version stays live', async () => {
  const db = await database();
  const good = await invoicedLoad(db);
  const first = await stageInvoiced(db, good, controls);
  assert.equal(first.status, 'checked');
  await publishInvoiced(db, first.version);
  // A second load, changed in RAW before its one build: building the same load twice would collide on its keys.
  const bad = await loadSynthetic(db, 'invoiced');
  await db.run(cds.ql.UPDATE('jod.raw.EKBE').set({ WAERS: '' }).where({ load_id: bad, MANDT: '300', BELNR: '5100000001', BUZEI: '000001' }));
  const { exceptions } = await buildInvoiced(db, bad);
  assert.equal(exceptions.some((exception) => exception.code === 'blank_document_currency'), true);
  // The document basis of the listed row is unvalued, so the pinned document control cannot be taken down: it holds.
  const failed = await stageInvoiced(db, bad, controls, { exceptions });
  assert.equal(failed.status, 'failed');
  await assert.rejects(publishInvoiced(db, failed.version), /Only a checked version/);
  assert.equal(await activeVersion(db), first.version, 'the published version is untouched');
});

test('a rebuild on the same load clears the measure\'s report first and writes each listed row once', async () => {
  const db = await database();
  const load_id = await loadSynthetic(db, 'invoiced');
  await db.run(cds.ql.UPDATE('jod.raw.EKBE').set({ HSWAE: '' }).where({ load_id, MANDT: '300', BELNR: '5100000001', BUZEI: '000001' }));
  const notes = () => db.run(SELECT.from('jod.core.DataNotes').where({ load_id, measure: 'invoiced' }).orderBy('reason', 'company_code'));
  const first = await buildInvoiced(db, load_id);
  const staged = await stageInvoiced(db, load_id, controls, { exceptions: first.exceptions });
  assert.equal(staged.status, 'checked');
  const before = await notes();
  assert.equal(before.length > 0, true);
  assert.equal(new Set(before.map((note) => `${note.reason}\0${note.company_code}`)).size, before.length, 'one row per listed code and company');
  assert.deepEqual(await clearUnpublished(db, load_id, 'invoiced'), { cleared: true, reason: 'Retired checked version 1' });
  assert.deepEqual(await notes(), [], 'the rebuild starts from an empty report for this measure');
  const second = await buildInvoiced(db, load_id);
  assert.deepEqual(second.exceptions, first.exceptions, 'the same rows are listed');
  const restaged = await stageInvoiced(db, load_id, controls, { exceptions: second.exceptions });
  assert.equal(restaged.status, 'checked');
  assert.deepEqual(await notes(), before, 'each row once, never doubled');
});

test('staging refuses a currency with no TCURX row when the load\'s TCURX extract is not known complete', async () => {
  const db = await database();
  const load_id = await invoicedLoad(db);
  // After the build: the BHD row is gone and the load log no longer says the extract was complete.
  await db.run(cds.ql.DELETE.from('jod.raw.TCURX').where({ load_id, CURRKEY: 'BHD' }));
  await db.run(cds.ql.UPDATE('jod.load.LoadLog').set({ source_rows: 5 }).where({ load_id, table_name: 'TCURX' }));
  // F7: an incomplete TCURX extract is the named reference_table_incomplete STOP, not the helper's bare sentence.
  await assert.rejects(stageInvoiced(db, load_id, controls), (error) =>
    error.code === 'reference_table_incomplete' && error.records[0].table_name === 'TCURX' && error.records[0].field_name === 'CURRDEC');
  assert.equal(await count(db, 'Versions'), 0, 'nothing is staged on a refusal');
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

test('staging reads raw CURRDEC: a null row is refused, never read as zero places', async () => {
  const db = await database();
  const load_id = await invoicedLoad(db);
  await db.run(cds.ql.UPDATE('jod.raw.TCURX').set({ CURRDEC: null }).where({ load_id, CURRKEY: 'BHD' }));
  // F7: an unusable CURRDEC is the named malformed_value STOP, not the helper's bare sentence.
  await assert.rejects(stageInvoiced(db, load_id, controls), (error) =>
    error.code === 'malformed_value' && error.records[0].table_name === 'TCURX' && error.records[0].field_name === 'CURRDEC');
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

test('the drop guard ignores the listed-line marker but still refuses a company or month that really leaves', async () => {
  const db = await database();
  // Version 1 carries a count-only UNVALUED marker in a month no valued group holds. (AGEING and
  // COVERAGE are not discounted either: their refusal tests are in test/commitment-ageing-service.test.js
  // and test/po-counts-service.test.js.)
  const markers = [
    { company_code: 'S003', period: '2025-11', basis: 'UNVALUED', currency: 'XXX', lines: 1, total: '0' },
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
