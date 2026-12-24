import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import cds from '@sap/cds';
import { buildCommitmentAgeing } from '../srv/core-commitment-ageing.ts';
import { publishCommitmentAgeing, stageCommitmentAgeing } from '../srv/commitment-ageing-publish.ts';
import { activeVersion } from '../srv/publish.ts';
import { parseDecimal, toFixedDecimal } from '../srv/measures/decimal.ts';
import { grant, startServer } from './server.js';
import { exportLimits } from '../srv/export.ts';

const scenario = JSON.parse(readFileSync(new URL('../parity/open-commitment/input/scenario.json', import.meta.url), 'utf8'));
const expected = JSON.parse(readFileSync(new URL('../parity/commitment-ageing/expected.json', import.meta.url), 'utf8'));
const config = JSON.parse(readFileSync(new URL('../config/commitment-ageing.json', import.meta.url), 'utf8'));

function options(overrides = {}) {
  return {
    currency_decimals: scenario.currency_decimals, company_currencies: scenario.company_currencies,
    controls: scenario.controls.map(([basis, company_code, currency, count, total]) => ({ basis, company_code, currency, count, total })),
    progress_controls: scenario.progress_controls.map(([basis, company_code, currency, received, invoiced]) =>
      ({ basis, company_code, currency, received, invoiced })),
    settings: { ...scenario.settings, categories: [...scenario.settings.categories], included_states: [...scenario.settings.included_states] },
    companies: [...scenario.companies], business_date: expected.business_date,
    time_zone: expected.time_zone, ageing: { ...config }, ...overrides,
  };
}

async function seedLoad(db, { companies = scenario.company_currencies, omitCompany, precisionOverrides = {} } = {}) {
  const load_id = randomUUID();
  await db.run(cds.ql.INSERT.into('jod.raw.Loads').entries({ load_id, source: 'synthetic', client: '300', loaded_at: new Date().toISOString() }));
  await db.run(cds.ql.INSERT.into('jod.raw.T001').entries(Object.entries(companies).filter(([BUKRS]) => BUKRS !== omitCompany)
    .map(([BUKRS, WAERS]) => ({ load_id, source: 'synthetic', MANDT: '300', BUKRS, WAERS, BUTXT: `Synthetic ${BUKRS}` }))));
  await db.run(cds.ql.INSERT.into('jod.raw.TCURX').entries(Object.entries(scenario.currency_decimals)
    .map(([CURRKEY, CURRDEC]) => ({ load_id, source: 'synthetic', CURRKEY, CURRDEC: precisionOverrides[CURRKEY] ?? CURRDEC }))));
  return load_id;
}

test('commitment ageing publishes complete groups and company coverage, reads and exports lines', async (t) => {
  const app = await startServer({ viewer: { roles: ['DASH_Viewer'] } });
  t.after(app.stop);
  await grant(app.db, 'viewer', 'S001', 'S002');
  const load_id = await seedLoad(app.db);
  const result = await buildCommitmentAgeing(app.db, load_id, scenario.rows, options());
  assert.deepEqual(result.groups, expected.groups);
  const staged = await stageCommitmentAgeing(app.db, load_id, result);
  assert.equal(staged.status, 'checked');
  await publishCommitmentAgeing(app.db, staged.version);

  const coverage = await app.call('viewer', 'commitment-ageing/Coverage?companies=S001');
  assert.equal(coverage.status, 200);
  assert.deepEqual(coverage.body.value.map(({ company_code, business_date, time_zone, included_lines, lines_outside_window, lines_truncated }) =>
    [company_code, business_date, time_zone, included_lines, lines_outside_window, lines_truncated]),
  [['S001', expected.business_date, expected.time_zone, 6, 0, false]]);
  const groups = await app.call('viewer', 'commitment-ageing/Groups?companies=S001');
  assert.equal(groups.status, 200);
  assert.deepEqual(groups.body.value.map(({ basis, company_code, currency, category, bucket, open_commitment, lines }) =>
    [basis, company_code, currency, category, bucket, open_commitment, lines]), expected.groups.filter(({ company_code }) => company_code === 'S001')
    .map(({ basis, company_code, currency, category, bucket, open_commitment, lines }) =>
      [basis, company_code, currency, category, bucket, toFixedDecimal(parseDecimal(open_commitment), 6), lines]));
  const lines = await app.call('viewer', 'commitment-ageing/Lines?companies=S001');
  assert.equal(lines.status, 200);
  assert.equal(lines.body.value.length, 6);
  assert.ok(lines.body.value.some(({ document_key, open_document }) => document_key === '5000000008' && open_document === '-20.000000'));

  const groupExport = await app.call('viewer', "commitment-ageing/exportGroups(companies='S001',format='csv',expected_version=1)?$format=json");
  assert.equal(groupExport.status, 200, JSON.stringify(groupExport.body));
  assert.match(groupExport.bytes.toString('utf8'), /S001,DOCUMENT,BHD,PO,0-30,-10\.000,2/);
  const lineExport = await app.call('viewer', "commitment-ageing/exportLines(companies='S001',format='csv',expected_version=1)?$format=json");
  assert.equal(lineExport.status, 200, JSON.stringify(lineExport.body));
  assert.match(lineExport.bytes.toString('utf8'), /S001,5000000008,00010,PO,2026-01-17,29,0-30,-20\.000,BHD,-2000,JPY/);

  // The line list is one company only: `all` and multi-company selections are refused with 400.
  assert.equal((await app.call('viewer', 'commitment-ageing/Lines?companies=all')).status, 400);
  for (const companies of ['all', 'ALL', 'S001,S002']) {
    const refused = await app.call('viewer',
      `commitment-ageing/exportLines(companies='${companies}',format='csv',expected_version=1)?$format=json`);
    assert.equal(refused.status, 400, `${companies}: ${JSON.stringify(refused.body)}`);
  }
  // Aggregates may still be exported across companies.
  const allGroups = await app.call('viewer', "commitment-ageing/exportGroups(companies='all',format='csv',expected_version=1)?$format=json");
  assert.equal(allGroups.status, 200, JSON.stringify(allGroups.body));
});

test('commitment ageing preserves every line per company after multi-company calculation', async (t) => {
  // The limit of a CSV file is 500,000 rows (test/export-paged.test.js). The boundary is checked here at 5,000.
  const limit = exportLimits.csv;
  exportLimits.csv = 5000;
  t.after(() => { exportLimits.csv = limit; });
  const app = await startServer({ viewer: { roles: ['DASH_Viewer'] } });
  t.after(app.stop);
  await grant(app.db, 'viewer', 'S001', 'S002');
  const load_id = await seedLoad(app.db);
  const first = scenario.rows.find(({ document_key }) => document_key === '5000000001');
  const rows = [...scenario.rows];
  for (let i = 0; i < 5_001; i += 1) rows.push({ ...first, document_key: String(6000000000 + i) });
  const base = options();
  const controls = base.controls.map((control) => control.basis === 'DOCUMENT' && control.company_code === 'S001' && control.currency === 'BHD'
    ? { ...control, count: control.count + 5_001, total: '502375.250' }
    : control.basis === 'LOCAL' && control.company_code === 'S001' && control.currency === 'JPY'
      ? { ...control, count: control.count + 5_001, total: '50179000' } : control);
  const progress_controls = base.progress_controls.map((control) => control.company_code === 'S001' &&
    control.currency === (control.basis === 'DOCUMENT' ? 'BHD' : 'JPY')
    ? { ...control, received: control.basis === 'DOCUMENT' ? '401480.000' : '40150000',
      invoiced: control.basis === 'DOCUMENT' ? '150204.000' : '15020900' } : control);
  const result = await buildCommitmentAgeing(app.db, load_id, rows, { ...base, controls, progress_controls });
  const s001 = result.coverage.find(({ company_code }) => company_code === 'S001');
  const s002 = result.coverage.find(({ company_code }) => company_code === 'S002');
  assert.equal(s001.included_lines, 5_007);
  assert.equal(s001.lines_truncated, false);
  assert.equal(s002.included_lines, 1);
  assert.equal(s002.lines_truncated, false);
  assert.equal(result.lines.filter(({ company_code }) => company_code === 'S001').length, 5_007);
  assert.equal(result.lines.filter(({ company_code }) => company_code === 'S002').length, 1);
  const staged = await stageCommitmentAgeing(app.db, load_id, result);
  assert.equal(staged.status, 'checked');
  await publishCommitmentAgeing(app.db, staged.version);
  const s002Lines = await app.call('viewer', 'commitment-ageing/Lines?companies=S002&$top=5000');
  assert.equal(s002Lines.status, 200);
  assert.equal(s002Lines.body.value.length, 1);
  assert.equal(s002Lines.body.value[0].company_code, 'S002');
  const s001Lines = await app.call('viewer', 'commitment-ageing/Lines?companies=S001&$top=1000');
  assert.equal(s001Lines.status, 200);
  assert.equal(s001Lines.body.value.length, 1_000);
  const s001Export = await app.call('viewer', "commitment-ageing/exportLines(companies='S001',format='csv',expected_version=1)?$format=json");
  assert.equal(s001Export.status, 422, JSON.stringify(s001Export.body));
  assert.equal(s001Export.body.error?.code, 'TooManyRows');
});

test('commitment ageing makes no line export of a list the build cut short (AUD-42)', async (t) => {
  const app = await startServer({ viewer: { roles: ['DASH_Viewer'] } });
  t.after(app.stop);
  await grant(app.db, 'viewer', 'S001', 'S002');
  const load_id = await seedLoad(app.db);
  const result = await buildCommitmentAgeing(app.db, load_id, scenario.rows, options());
  const staged = await stageCommitmentAgeing(app.db, load_id, result);
  await publishCommitmentAgeing(app.db, staged.version);
  // What the build that capped the list stored for a company with more lines than the cap.
  await app.db.run(cds.ql.UPDATE('jod.core.CommitmentAgeingCoverage')
    .set({ lines_truncated: true }).where({ load_id, company_code: 'S001' }));

  const exportLines = (user, company) => app.call(user,
    `commitment-ageing/exportLines(companies='${company}',format='csv',expected_version=1)?$format=json`);
  const refused = await exportLines('viewer', 'S001');
  assert.equal(refused.status, 422, JSON.stringify(refused.body));
  assert.equal(refused.body.error?.code, 'LineListIncomplete');
  // A company whose list is whole is still exported, and so are the aggregates of the cut one.
  assert.equal((await exportLines('viewer', 'S002')).status, 200);
  assert.equal((await app.call('viewer',
    "commitment-ageing/exportGroups(companies='S001',format='csv',expected_version=1)?$format=json")).status, 200);
  // Someone without the company is told only that, not whether its list is cut.
  await app.db.run(cds.ql.DELETE.from('jod.access.UserCompanies').where({ user_id: 'viewer', company_code: 'S001' }));
  assert.equal((await exportLines('viewer', 'S001')).status, 403);
});

test('commitment ageing publishes controlled outside-window counts with no bucket or line rows', async (t) => {
  const app = await startServer({ viewer: { roles: ['DASH_Viewer'] } });
  t.after(app.stop);
  await grant(app.db, 'viewer', 'S001');
  const load_id = await seedLoad(app.db);
  const result = await buildCommitmentAgeing(app.db, load_id, scenario.rows, options({ business_date: '2028-02-15' }));
  const s001 = result.coverage.find(({ company_code }) => company_code === 'S001');
  assert.deepEqual([s001.included_lines, s001.lines_outside_window, s001.lines_truncated, result.groups.length, result.lines.length],
    [0, 6, false, 0, 0]);
  const staged = await stageCommitmentAgeing(app.db, load_id, result);
  assert.equal(staged.status, 'checked');
  await publishCommitmentAgeing(app.db, staged.version);
  const read = await app.call('viewer', 'commitment-ageing/Coverage?companies=S001');
  assert.equal(read.status, 200);
  assert.equal(read.body.value[0].lines_outside_window, 6);
  assert.deepEqual((await app.call('viewer', 'commitment-ageing/Groups?companies=S001')).body.value, []);
  assert.deepEqual((await app.call('viewer', 'commitment-ageing/Lines?companies=S001')).body.value, []);
});

test('the drop guard refuses a version that loses a company whose only control is its AGEING marker', async (t) => {
  const app = await startServer({ viewer: { roles: ['DASH_Viewer'] } });
  t.after(app.stop);
  // Nothing is inside the look-back window, so there is no bucket group: each company's only
  // ControlTotals row is its count-only AGEING marker. Ignoring AGEING as a "marker" would let the
  // second version drop S002 without a word.
  const firstLoad = await seedLoad(app.db);
  const first = await buildCommitmentAgeing(app.db, firstLoad, scenario.rows, options({ business_date: '2028-02-15' }));
  assert.equal(first.groups.length, 0);
  const staged = await stageCommitmentAgeing(app.db, firstLoad, first);
  assert.equal(staged.status, 'checked');
  await publishCommitmentAgeing(app.db, staged.version);

  const secondLoad = await seedLoad(app.db, { companies: { S001: 'JPY' } });
  const base = options();
  const second = await buildCommitmentAgeing(app.db, secondLoad,
    scenario.rows.filter((row) => row.company_code === 'S001'), options({
      business_date: '2028-02-15', companies: ['S001'], company_currencies: { S001: 'JPY' },
      controls: base.controls.filter((row) => row.company_code === 'S001'),
      progress_controls: base.progress_controls.filter((row) => row.company_code === 'S001'),
    }));
  const next = await stageCommitmentAgeing(app.db, secondLoad, second);
  assert.equal(next.status, 'checked');
  await assert.rejects(publishCommitmentAgeing(app.db, next.version),
    /Version drops published company and month groups: S002 ALL/);
  assert.equal(await activeVersion(app.db, 'commitment-ageing'), staged.version, 'the last good version stays live');
});

test('commitment ageing refuses a non-synthetic load before writing coverage or groups', async (t) => {
  const app = await startServer({ viewer: { roles: ['DASH_Viewer'] } });
  t.after(app.stop);
  const load_id = await seedLoad(app.db);
  await app.db.run(cds.ql.UPDATE('jod.raw.Loads').set({ source: 'sap' }).where({ load_id }));
  await assert.rejects(buildCommitmentAgeing(app.db, load_id, scenario.rows, options()), /synthetic canonical ledger only/);
  assert.deepEqual(await app.db.run(cds.ql.SELECT.from('jod.core.CommitmentAgeingCoverage').where({ load_id })), []);
  assert.deepEqual(await app.db.run(cds.ql.SELECT.from('jod.core.CommitmentAgeingGroups').where({ load_id })), []);
});

test('commitment ageing checks same-load company currency, precision and full-period scope', async (t) => {
  const app = await startServer({ viewer: { roles: ['DASH_Viewer'] } });
  t.after(app.stop);
  const missingCompany = await seedLoad(app.db, { omitCompany: 'S002' });
  await assert.rejects(buildCommitmentAgeing(app.db, missingCompany, scenario.rows, options()), /company currency/);
  const wrongPrecision = await seedLoad(app.db, { precisionOverrides: { BHD: 2 } });
  await assert.rejects(buildCommitmentAgeing(app.db, wrongPrecision, scenario.rows, options()), /currency precision/);
  const bounded = await seedLoad(app.db);
  await assert.rejects(buildCommitmentAgeing(app.db, bounded, scenario.rows,
    options({ date_from: '2026-01-01', date_to: '2026-01-31' })), /full-period canonical ledger/);
  assert.deepEqual(await app.db.run(cds.ql.SELECT.from('jod.core.CommitmentAgeingCoverage')), []);
});

test('commitment ageing refuses a selected company without canonical rows and source controls', async (t) => {
  const app = await startServer({ viewer: { roles: ['DASH_Viewer'] } });
  t.after(app.stop);
  const load_id = await seedLoad(app.db, { companies: { ...scenario.company_currencies, S003: 'JPY' } });
  const selected = options({ companies: [...scenario.companies, 'S003'],
    company_currencies: { ...scenario.company_currencies, S003: 'JPY' } });
  await assert.rejects(buildCommitmentAgeing(app.db, load_id, scenario.rows, selected), /canonical rows and 4\.4 source controls/);
  assert.deepEqual(await app.db.run(cds.ql.SELECT.from('jod.core.CommitmentAgeingCoverage').where({ load_id })), []);
});

test('commitment ageing refuses canonical keys wider than its CORE columns before writing', async (t) => {
  const app = await startServer({ viewer: { roles: ['DASH_Viewer'] } });
  t.after(app.stop);
  const load_id = await seedLoad(app.db);
  const longDocument = scenario.rows.map((row, index) => index === 0 ? { ...row, document_key: 'LONG-DOCUMENT-01' } : row);
  const longLine = scenario.rows.map((row, index) => index === 0 ? { ...row, line_key: '000001' } : row);
  await assert.rejects(buildCommitmentAgeing(app.db, load_id, longDocument, options()), /keys exceed CORE storage width/);
  await assert.rejects(buildCommitmentAgeing(app.db, load_id, longLine, options()), /keys exceed CORE storage width/);
  assert.deepEqual(await app.db.run(cds.ql.SELECT.from('jod.core.CommitmentAgeingCoverage').where({ load_id })), []);
});

// Same database, but every SELECT answer is passed through a transform before the stage compares it.
function withReadTransform(db, transform) {
  return {
    run: async (query, ...rest) => {
      const rows = await db.run(query, ...rest);
      return Array.isArray(rows) ? transform(rows) : rows;
    },
    tx: (...args) => db.tx(...args),
  };
}

test('commitment ageing staging accepts stored CORE rows whatever column order the database returns them in', async (t) => {
  const app = await startServer({ viewer: { roles: ['DASH_Viewer'] } });
  t.after(app.stop);
  const load_id = await seedLoad(app.db);
  const result = await buildCommitmentAgeing(app.db, load_id, scenario.rows, options());
  const reversed = (rows) => rows.map((row) => Object.fromEntries(Object.entries(row).reverse()));
  const staged = await stageCommitmentAgeing(withReadTransform(app.db, reversed), load_id, result);
  assert.equal(staged.status, 'checked');
});

test('commitment ageing staging accepts stored CORE rows with upper-case column names and padded codes', async (t) => {
  const app = await startServer({ viewer: { roles: ['DASH_Viewer'] } });
  t.after(app.stop);
  const load_id = await seedLoad(app.db);
  const result = await buildCommitmentAgeing(app.db, load_id, scenario.rows, options());
  const upper = (rows) => rows.map((row) => row && typeof row === 'object'
    ? Object.fromEntries(Object.entries(row).map(([key, value]) => [key.toUpperCase(),
      typeof value === 'string' && key === 'time_zone' ? ` ${value} ` : value])) : row);
  const staged = await stageCommitmentAgeing(withReadTransform(app.db, upper), load_id, result);
  assert.equal(staged.status, 'checked');
});

test('commitment ageing staging rejects a case-colliding duplicate column', async (t) => {
  const app = await startServer({ viewer: { roles: ['DASH_Viewer'] } });
  t.after(app.stop);
  const load_id = await seedLoad(app.db);
  const result = await buildCommitmentAgeing(app.db, load_id, scenario.rows, options());
  const colliding = (rows) => rows.map((row) => row && typeof row === 'object' && 'included_lines' in row
    ? { ...row, INCLUDED_LINES: row.included_lines } : row);
  await assert.rejects(stageCommitmentAgeing(withReadTransform(app.db, colliding), load_id, result),
    /Commitment ageing CORE coverage differs from the calculated results/);
});

test('commitment ageing staging compares business_date whatever shape the database driver returns', async (t) => {
  const app = await startServer({ viewer: { roles: ['DASH_Viewer'] } });
  t.after(app.stop);
  const load_id = await seedLoad(app.db);
  const result = await buildCommitmentAgeing(app.db, load_id, scenario.rows, options());
  const asDate = (rows) => rows.map((row) => {
    if (!row || typeof row !== 'object' || !('business_date' in row)) return row;
    const day = String(row.business_date).slice(0, 10);
    return { ...row, business_date: row.company_code === 'S001'
      ? new Date(`${day}T00:00:00.000Z`) : `${day}T02:30:00+02:00` };
  });
  const staged = await stageCommitmentAgeing(withReadTransform(app.db, asDate), load_id, result);
  assert.equal(staged.status, 'checked');
});

test('commitment ageing staging rejects a malformed stored date instead of slicing it', async (t) => {
  const app = await startServer({ viewer: { roles: ['DASH_Viewer'] } });
  t.after(app.stop);
  const load_id = await seedLoad(app.db);
  const result = await buildCommitmentAgeing(app.db, load_id, scenario.rows, options());
  const malformed = (rows) => rows.map((row) => row && typeof row === 'object' && 'business_date' in row
    ? { ...row, business_date: `${String(row.business_date).slice(0, 10)}Tjunk` } : row);
  await assert.rejects(stageCommitmentAgeing(withReadTransform(app.db, malformed), load_id, result),
    /Commitment ageing CORE coverage differs from the calculated results/);
});

test('commitment ageing staging accepts stored booleans as 1/0 and integers as strings', async (t) => {
  const app = await startServer({ viewer: { roles: ['DASH_Viewer'] } });
  t.after(app.stop);
  const load_id = await seedLoad(app.db);
  const result = await buildCommitmentAgeing(app.db, load_id, scenario.rows, options());
  const { company_code } = result.coverage[0];
  result.coverage[0].lines_truncated = true;
  await app.db.run(cds.ql.UPDATE('jod.core.CommitmentAgeingCoverage')
    .set({ lines_truncated: true }).where({ load_id, company_code }));
  const variants = (rows) => rows.map((row) => {
    if (!row || typeof row !== 'object') return row;
    const next = { ...row };
    if ('lines_truncated' in next) next.lines_truncated = next.lines_truncated ? 1 : 0;
    for (const field of ['included_lines', 'lines_outside_window', 'max_lookback_days', 'age_days', 'lines']) {
      if (field in next && typeof next[field] === 'number') next[field] = String(next[field]);
    }
    return next;
  });
  const staged = await stageCommitmentAgeing(withReadTransform(app.db, variants), load_id, result);
  assert.equal(staged.status, 'checked');
});

test('commitment ageing staging rejects a blank stored count even when the calculated count is zero', async (t) => {
  const app = await startServer({ viewer: { roles: ['DASH_Viewer'] } });
  t.after(app.stop);
  const load_id = await seedLoad(app.db);
  const result = await buildCommitmentAgeing(app.db, load_id, scenario.rows, options({ business_date: '2028-02-15' }));
  assert.ok(result.coverage.every((row) => row.included_lines === 0));
  const blankCounts = (rows) => rows.map((row) => row && typeof row === 'object' && 'included_lines' in row
    ? { ...row, included_lines: '' } : row);
  await assert.rejects(stageCommitmentAgeing(withReadTransform(app.db, blankCounts), load_id, result),
    /Commitment ageing CORE coverage differs from the calculated results/);
  assert.equal((await app.db.run(cds.ql.SELECT.from('jod.mart.Versions').where({ measure: 'commitment-ageing' }))).length, 0);
});

test('commitment ageing staging rejects a garbage stored boolean even when the calculated value is false', async (t) => {
  const app = await startServer({ viewer: { roles: ['DASH_Viewer'] } });
  t.after(app.stop);
  const load_id = await seedLoad(app.db);
  const result = await buildCommitmentAgeing(app.db, load_id, scenario.rows, options());
  assert.ok(result.coverage.every((row) => row.lines_truncated === false));
  const garbage = (rows) => rows.map((row) => row && typeof row === 'object' && 'lines_truncated' in row
    ? { ...row, lines_truncated: 'garbage' } : row);
  await assert.rejects(stageCommitmentAgeing(withReadTransform(app.db, garbage), load_id, result),
    /Commitment ageing CORE coverage differs from the calculated results/);
  assert.equal((await app.db.run(cds.ql.SELECT.from('jod.mart.Versions').where({ measure: 'commitment-ageing' }))).length, 0);
});

test('commitment ageing staging still rejects a stored coverage value that differs from the calculated result', async (t) => {
  const app = await startServer({ viewer: { roles: ['DASH_Viewer'] } });
  t.after(app.stop);
  const load_id = await seedLoad(app.db);
  const result = await buildCommitmentAgeing(app.db, load_id, scenario.rows, options());
  await app.db.run(cds.ql.UPDATE('jod.core.CommitmentAgeingCoverage')
    .set({ included_lines: 999 }).where({ load_id, company_code: 'S001' }));
  await assert.rejects(stageCommitmentAgeing(app.db, load_id, result),
    /Commitment ageing CORE coverage differs from the calculated results/);
  assert.equal((await app.db.run(cds.ql.SELECT.from('jod.mart.Versions').where({ measure: 'commitment-ageing' }))).length, 0);
});
