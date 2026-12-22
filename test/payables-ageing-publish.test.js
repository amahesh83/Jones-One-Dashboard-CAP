import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import cds from '@sap/cds';
import { parseCsv } from '../srv/measures/csv.ts';
import { buildPayablesAgeing } from '../srv/core-payables-ageing.ts';
import { publishPayablesAgeing, stagePayablesAgeing } from '../srv/payables-ageing-publish.ts';

const model = await cds.load('db');
const { SELECT, INSERT } = cds.ql;
const csv = parseCsv(readFileSync(new URL('../parity/payables-ageing/input/open-items.csv', import.meta.url), 'utf8'));
const [header, ...values] = csv;
const rows = values.map((value) => {
  const row = Object.fromEntries(header.map((field, index) => [field, value[index]]));
  return { ...row, dates: { posting_date: row.posting_date } };
});
const golden = JSON.parse(readFileSync(new URL('../parity/payables-ageing/expected.json', import.meta.url), 'utf8'));
const options = { settings: { age_basis: 'posting_date' }, as_of: '2026-06-30', currencyDecimals: { EUR: 2, JPY: 0 } };
const controls = [
  { company_code: 'S001', basis: 'DOCUMENT', currency: 'EUR', as_of: options.as_of, source_rows: 3, open_rows: 2, cleared_rows: 1 },
  { company_code: 'S001', basis: 'LOCAL', currency: 'EUR', as_of: options.as_of, source_rows: 1, open_rows: 1, cleared_rows: 0 },
  { company_code: 'S002', basis: 'DOCUMENT', currency: 'JPY', as_of: options.as_of, source_rows: 1, open_rows: 1, cleared_rows: 0 },
  { company_code: 'S003', basis: 'DOCUMENT', currency: 'EUR', as_of: options.as_of, source_rows: 0, open_rows: 0, cleared_rows: 0 },
  { company_code: 'S003', basis: 'LOCAL', currency: 'EUR', as_of: options.as_of, source_rows: 0, open_rows: 0, cleared_rows: 0 },
];
const expected = {
  groups: golden.groups.map(({ basis, company_code, currency, bucket, total, line_count }) => ({
    company_code, basis, currency, bucket, age_basis: 'posting_date', as_of: options.as_of, total_text: total, line_count,
  })),
  coverage: [
    { ...controls[0], age_basis: 'posting_date', as_of: options.as_of, eligible_rows: 2, zero_open_rows: 0 },
    { ...controls[1], age_basis: 'posting_date', as_of: options.as_of, eligible_rows: 1, zero_open_rows: 0 },
    { ...controls[2], age_basis: 'posting_date', as_of: options.as_of, eligible_rows: 1, zero_open_rows: 0 },
    { ...controls[3], age_basis: 'posting_date', as_of: options.as_of, eligible_rows: 0, zero_open_rows: 0 },
    { ...controls[4], age_basis: 'posting_date', as_of: options.as_of, eligible_rows: 0, zero_open_rows: 0 },
  ],
};

async function database() {
  const db = await cds.deploy(model).to({ kind: 'sqlite', credentials: { url: ':memory:' } });
  db.model = cds.compile.for.nodejs(model);
  return db;
}

async function syntheticLoad(db) {
  const load_id = randomUUID();
  await db.run(INSERT.into('jod.raw.Loads').entries({
    load_id, source: 'synthetic', client: '300', loaded_at: new Date().toISOString(),
  }));
  return load_id;
}

test('synthetic payables buckets stage and publish exact aggregates without item keys', async () => {
  const db = await database();
  const load_id = await syntheticLoad(db);
  const injectedControls = controls.map((control) => ({ ...control, document_key: '1900000001', load_id: 'not-the-checked-load' }));
  const publication = await buildPayablesAgeing(db, load_id, rows, injectedControls, options);
  assert.deepEqual(publication, expected);
  const core = [
    ...(await db.run(SELECT.from('jod.core.PayablesAgeGroups').where({ load_id }))),
    ...(await db.run(SELECT.from('jod.core.PayablesAgeCoverage').where({ load_id }))),
  ];
  const stored = JSON.stringify(core);
  for (const itemKey of ['1900000001', '1900000002', '1900000003', '1900000004', '1900000005']) {
    assert.equal(stored.includes(itemKey), false, `stored Payables output leaked ${itemKey}`);
  }
  assert.equal(Object.keys(core[0]).includes('row_keys'), false);
  assert.ok(core.every((row) => row.load_id === load_id));
  const staged = await stagePayablesAgeing(db, load_id, expected);
  assert.equal(staged.status, 'checked');
  const markers = await db.run(SELECT.from('jod.mart.ControlTotals').where({ measure: 'payables-ageing', version: staged.version }));
  assert.equal(markers.length, controls.length);
  assert.ok(markers.every((row) => row.period === 'ALL' && row.total === '0.000000'));
  assert.equal((await db.run(SELECT.from('jod.mart.Active').where({ measure: 'payables-ageing' }))).length, 0);
  await publishPayablesAgeing(db, staged.version);
  const groups = await db.run(SELECT.from('jod.mart.PayablesAgeGroups').where({ version: staged.version }));
  const coverage = await db.run(SELECT.from('jod.mart.PayablesAgeCoverage').where({ version: staged.version }));
  assert.equal(groups.length, 4);
  assert.equal(coverage.length, 5, 'verified zero rows remain coverage, not zero-valued ageing groups');
  const tuples = (rows) => rows.map(({ company_code, basis, currency, bucket, total_text, line_count }) =>
    [company_code, basis, currency, bucket, total_text, Number(line_count)])
    .sort((left, right) => JSON.stringify(left).localeCompare(JSON.stringify(right)));
  assert.deepEqual(tuples(groups), tuples(expected.groups));
  assert.equal(JSON.stringify([...groups, ...coverage]).includes('1900000001'), false);
});

test('source controls and explicit 0.9 basis are required before CORE writes', async () => {
  const db = await database();
  const load_id = await syntheticLoad(db);
  await assert.rejects(buildPayablesAgeing(db, load_id, rows, controls.slice(1), options), /do not cover/);
  await assert.rejects(buildPayablesAgeing(db, load_id, rows, controls, { ...options, settings: {} }), /must explicitly set/);
  await assert.rejects(buildPayablesAgeing(db, load_id, rows, controls.map((row) => ({ ...row, as_of: '2026-06-29' })), options), /Invalid Payables ageing source control/);
  await assert.rejects(buildPayablesAgeing(db, load_id, rows, [], options), /requires rows and explicit source controls/);
  assert.equal((await db.run(SELECT.from('jod.core.PayablesAgeGroups').where({ load_id }))).length, 0);
});

test('payables ageing accepts more than the former 5,000 source controls', async () => {
  const db = await database();
  const load_id = await syntheticLoad(db);
  const currencyAt = (index) => {
    let n = index;
    let text = '';
    for (let i = 0; i < 3; i += 1) {
      text = String.fromCharCode(65 + (n % 26)) + text;
      n = Math.floor(n / 26);
    }
    return text;
  };
  const extraControls = Array.from({ length: 5_001 }, (_, index) => ({
    company_code: 'S009', basis: 'DOCUMENT', currency: currencyAt(index), as_of: options.as_of,
    source_rows: 0, open_rows: 0, cleared_rows: 0,
  }));
  const publication = await buildPayablesAgeing(db, load_id, rows, [...controls, ...extraControls], options);
  assert.deepEqual(publication.groups, expected.groups);
  assert.equal(publication.coverage.length, controls.length + 5_001);
});

test('calculator date errors are sanitized and a changed CORE group cannot be staged', async () => {
  const db = await database();
  const load_id = await syntheticLoad(db);
  const futureRows = [{ ...rows[0], dates: { posting_date: '2026-07-01' } }];
  const futureControls = [{ ...controls[0], source_rows: 1, open_rows: 1, cleared_rows: 0 }];
  await assert.rejects(buildPayablesAgeing(db, load_id, futureRows, futureControls, options), (error) => {
    assert.match(error.message, /rejected the supplied synthetic as-of position/);
    assert.equal(error.message.includes('1900000001'), false);
    return true;
  });
  assert.equal((await db.run(SELECT.from('jod.core.PayablesAgeGroups').where({ load_id }))).length, 0);

  const built = await buildPayablesAgeing(db, load_id, rows, controls, options);
  await db.run(cds.ql.UPDATE('jod.core.PayablesAgeGroups').set({ total_text: '11.00' })
    .where({ load_id, company_code: 'S001', basis: 'DOCUMENT', bucket: '0-30' }));
  await assert.rejects(stagePayablesAgeing(db, load_id, built), /CORE differs from synthetic fixture controls/);
  assert.equal((await db.run(SELECT.from('jod.mart.Versions').where({ measure: 'payables-ageing' }))).length, 0);
});

test('net-zero signed buckets retain lines and large exact JPY totals survive CORE', async () => {
  const db = await database();
  const zeroLoad = await syntheticLoad(db);
  const zeroRows = [rows[0], { ...rows[0], document_key: '2000000001', open_amount: '-10.25' }];
  const zeroControls = [{ ...controls[0], source_rows: 2, open_rows: 2, cleared_rows: 0 }];
  const zeroExpected = {
    groups: [{ company_code: 'S001', basis: 'DOCUMENT', currency: 'EUR', bucket: '0-30',
      age_basis: 'posting_date', as_of: options.as_of, total_text: '0.00', line_count: 2 }],
    coverage: [{ ...zeroControls[0], age_basis: 'posting_date', as_of: options.as_of, eligible_rows: 2, zero_open_rows: 0 }],
  };
  await buildPayablesAgeing(db, zeroLoad, zeroRows, zeroControls, options);
  const zeroStage = await stagePayablesAgeing(db, zeroLoad, zeroExpected);
  assert.equal(zeroStage.status, 'checked');
  await publishPayablesAgeing(db, zeroStage.version);
  const [zeroGroup] = await db.run(SELECT.from('jod.mart.PayablesAgeGroups').where({ version: zeroStage.version }));
  assert.deepEqual([zeroGroup.total_text, zeroGroup.line_count], ['0.00', 2]);

  const largeDb = await database();
  const largeLoad = await syntheticLoad(largeDb);
  const large = '9'.repeat(64);
  const largeOptions = { ...options, currencyDecimals: { JPY: 0 } };
  const largeRows = [{ ...rows[3], open_amount: large }];
  const largeControls = [{ ...controls[2], source_rows: 1, open_rows: 1, cleared_rows: 0 }];
  const largeExpected = {
    groups: [{ company_code: 'S002', basis: 'DOCUMENT', currency: 'JPY', bucket: '91+',
      age_basis: 'posting_date', as_of: options.as_of, total_text: large, line_count: 1 }],
    coverage: [{ ...largeControls[0], age_basis: 'posting_date', as_of: options.as_of, eligible_rows: 1, zero_open_rows: 0 }],
  };
  await buildPayablesAgeing(largeDb, largeLoad, largeRows, largeControls, largeOptions);
  const largeStage = await stagePayablesAgeing(largeDb, largeLoad, largeExpected);
  assert.equal(largeStage.status, 'checked');
  await publishPayablesAgeing(largeDb, largeStage.version);
  const [largeGroup] = await largeDb.run(SELECT.from('jod.mart.PayablesAgeGroups').where({ version: largeStage.version }));
  assert.equal(largeGroup.total_text, large);
});
