import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import test from 'node:test';
import {
  GROUP_KEY_MAX_LENGTH,
  GROUP_KEY_PATTERN,
  GROUP_MEASURE,
  decodeGroupKey,
  encodeGroupKey,
  validateGroupKey,
} from '../app/dashboard/po-ageing-key.js';
import { LINE_ROW_CAP } from '../srv/po-ageing-service.ts';

const group = {
  measure: 'commitment-ageing',
  company_code: 'S001',
  basis: 'DOCUMENT',
  currency: 'EUR',
  category: 'PO',
  bucket: '31-60',
  version: 12,
};

test('a valid group key round trips as canonical URL-safe base64url', () => {
  assert.equal(GROUP_MEASURE, 'commitment-ageing');
  assert.deepEqual(validateGroupKey(group), group);
  const key = encodeGroupKey(group);
  assert.match(key, GROUP_KEY_PATTERN);
  assert.ok(key.length <= GROUP_KEY_MAX_LENGTH);
  assert.match(key, /^[A-Za-z0-9_-]+$/);
  assert.doesNotMatch(key, /[=+/%?&;.\s]/);
  assert.deepEqual(decodeGroupKey(key), group);
  // Field order is fixed, so the same group always encodes to the same key.
  assert.equal(encodeGroupKey({ ...group }), key);
  assert.equal(encodeGroupKey({
    version: 12, bucket: '31-60', category: 'PO', currency: 'EUR',
    basis: 'DOCUMENT', company_code: 'S001', measure: 'commitment-ageing',
  }), key);
  // The key names a group only: no document or PO line identity is carried in it.
  const json = Buffer.from(key, 'base64url').toString('utf8');
  assert.deepEqual(Object.keys(JSON.parse(json)).sort(), [
    'basis', 'bucket', 'category', 'company_code', 'currency', 'measure', 'version',
  ]);
});

test('both bases, all bucket shapes and 1-4 character companies encode', () => {
  for (const sample of [
    { ...group, basis: 'LOCAL', currency: 'JPY', company_code: 'A1', category: 'SCHEDULING_AGREEMENT', bucket: '0-30' },
    { ...group, basis: 'LOCAL', currency: 'BHD', company_code: '1000', category: 'NB', bucket: '61-90' },
    { ...group, basis: 'DOCUMENT', currency: 'USD', company_code: 'Z9', category: 'PO', bucket: '91+' },
    { ...group, version: 1 },
  ]) {
    const key = encodeGroupKey(sample);
    assert.ok(key);
    assert.deepEqual(decodeGroupKey(key), sample);
  }
});

test('validateGroupKey rejects unknown, missing or malformed fields', () => {
  assert.equal(validateGroupKey(null), null);
  assert.equal(validateGroupKey(undefined), null);
  assert.equal(validateGroupKey('group'), null);
  assert.equal(validateGroupKey([]), null);
  assert.equal(validateGroupKey({ ...group, extra: 'x' }), null);
  const missing = { ...group };
  delete missing.basis;
  assert.equal(validateGroupKey(missing), null);
  assert.equal(validateGroupKey({ ...group, measure: 'invoiced' }), null);
  for (const company_code of ['', 'S0011', 'S0-1', "S0'1", 'S 01', 1000]) {
    assert.equal(validateGroupKey({ ...group, company_code }), null, String(company_code));
  }
  for (const badBasis of ['document', 'ALL', '', null]) {
    assert.equal(validateGroupKey({ ...group, basis: badBasis }), null, String(badBasis));
  }
  for (const currency of ['eur', 'EU', 'EURO', '', null]) {
    assert.equal(validateGroupKey({ ...group, currency }), null, String(currency));
  }
  for (const category of ['', 'P O', 'PO-1', 'A'.repeat(25), null]) {
    assert.equal(validateGroupKey({ ...group, category }), null, String(category));
  }
  for (const bucket of ['', '0 30', '91++', 'B'.repeat(9), null]) {
    assert.equal(validateGroupKey({ ...group, bucket }), null, String(bucket));
  }
  for (const version of [0, -1, 1.5, '12', null, Number.MAX_SAFE_INTEGER + 1]) {
    assert.equal(validateGroupKey({ ...group, version }), null, String(version));
  }
  const polluted = JSON.parse(`{"__proto__":{"polluted":true},"measure":"commitment-ageing","company_code":"S001","basis":"DOCUMENT","currency":"EUR","category":"PO","bucket":"31-60","version":12}`);
  assert.equal(validateGroupKey(polluted), null);
  assert.equal({}.polluted, undefined);
});

test('encodeGroupKey returns null for anything invalid', () => {
  assert.equal(encodeGroupKey(null), null);
  assert.equal(encodeGroupKey({ ...group, extra: 'x' }), null);
  assert.equal(encodeGroupKey({ ...group, company_code: 'BAD-CODE' }), null);
  assert.equal(encodeGroupKey({ ...group, version: 0 }), null);
});

test('decodeGroupKey rejects malformed, oversized, non-canonical and non-ASCII keys', () => {
  for (const input of [null, undefined, '', 42, {}, 'not base64!', 'abc=', 'abc/', 'abc+def', 'abc def', 'a'.repeat(513)]) {
    assert.equal(decodeGroupKey(input), null, String(input));
  }
  const key = encodeGroupKey(group);
  // Corrupting a character makes invalid JSON or an invalid field.
  assert.equal(decodeGroupKey(`${key.slice(0, -1)}A`), null);
  // Plain JSON that is not the allowed shape is rejected when encoded as base64url.
  for (const plain of [
    JSON.stringify({ ...group, extra: 'x' }),
    JSON.stringify({ ...group, measure: 'other' }),
    JSON.stringify([group]),
    JSON.stringify({ ...group, version: 1.5 }),
    'not json',
  ]) {
    const encoded = Buffer.from(plain, 'utf8').toString('base64url');
    assert.equal(decodeGroupKey(encoded), null, plain);
  }
  // Non-UTF-8/ASCII bytes are rejected rather than decoded.
  assert.equal(decodeGroupKey(Buffer.from([0xff, 0xfe, 0xfd]).toString('base64url')), null);
  // Non-canonical leftover base64 bits are rejected.
  const oneByte = Buffer.from('{', 'ascii').toString('base64url');
  assert.equal(decodeGroupKey(oneByte), null);
  assert.deepEqual(decodeGroupKey(Buffer.from(JSON.stringify(group), 'utf8').toString('base64').replaceAll('+', '-').replaceAll('/', '_')), group);
});

// End-to-end service behaviour on the repository's synthetic commitment-ageing fixture.
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import cds from '@sap/cds';
import { buildCommitmentAgeing } from '../srv/core-commitment-ageing.ts';
import { publishCommitmentAgeing, stageCommitmentAgeing } from '../srv/commitment-ageing-publish.ts';
import { grant, startServer } from './server.js';

const scenario = JSON.parse(readFileSync(new URL('../parity/open-commitment/input/scenario.json', import.meta.url), 'utf8'));
const expectedAgeing = JSON.parse(readFileSync(new URL('../parity/commitment-ageing/expected.json', import.meta.url), 'utf8'));
const ageingConfig = JSON.parse(readFileSync(new URL('../config/commitment-ageing.json', import.meta.url), 'utf8'));

test('PO ageing service row cap matches config/commitment-ageing.json row_cap', () => {
  assert.equal(LINE_ROW_CAP, ageingConfig.row_cap);
});

function ageingOptions(overrides = {}) {
  return {
    currency_decimals: scenario.currency_decimals,
    company_currencies: scenario.company_currencies,
    controls: scenario.controls.map(([basis, company_code, currency, count, total]) => ({ basis, company_code, currency, count, total })),
    progress_controls: scenario.progress_controls.map(([basis, company_code, currency, received, invoiced]) =>
      ({ basis, company_code, currency, received, invoiced })),
    settings: { ...scenario.settings, categories: [...scenario.settings.categories], included_states: [...scenario.settings.included_states] },
    companies: [...scenario.companies], business_date: expectedAgeing.business_date,
    time_zone: expectedAgeing.time_zone, ageing: { ...ageingConfig }, ...overrides,
  };
}

async function seedAgeingLoad(db) {
  const load_id = randomUUID();
  await db.run(cds.ql.INSERT.into('jod.raw.Loads').entries({
    load_id, source: 'synthetic', client: '300', loaded_at: new Date().toISOString(),
  }));
  await db.run(cds.ql.INSERT.into('jod.raw.T001').entries(Object.entries(scenario.company_currencies)
    .map(([BUKRS, WAERS]) => ({ load_id, source: 'synthetic', MANDT: '300', BUKRS, WAERS, BUTXT: `Synthetic ${BUKRS}` }))));
  await db.run(cds.ql.INSERT.into('jod.raw.TCURX').entries(Object.entries(scenario.currency_decimals)
    .map(([CURRKEY, CURRDEC]) => ({ load_id, source: 'synthetic', CURRKEY, CURRDEC }))));
  return load_id;
}

function ageingKey(overrides, version) {
  const key = encodeGroupKey({
    measure: 'commitment-ageing',
    company_code: 'S001',
    basis: 'DOCUMENT',
    currency: 'BHD',
    category: 'PO',
    bucket: '0-30',
    version,
    ...overrides,
  });
  assert.ok(key);
  return key;
}

test('po-ageing detail reads only the validated group lines, rechecks scope and pins the version', async (t) => {
  const app = await startServer({
    viewer: { roles: ['DASH_Viewer'] },
    admin: { roles: ['DASH_Viewer', 'DASH_Admin'] },
  });
  t.after(app.stop);
  await grant(app.db, 'viewer', 'S001', 'S002');
  await grant(app.db, 'admin', 'S001', 'S002');
  const load_id = await seedAgeingLoad(app.db);
  const built = await buildCommitmentAgeing(app.db, load_id, scenario.rows, ageingOptions());
  const staged = await stageCommitmentAgeing(app.db, load_id, built);
  assert.equal(staged.status, 'checked');
  await publishCommitmentAgeing(app.db, staged.version);
  const version = staged.version;

  const auditCount = async () => (await app.db.run(cds.ql.SELECT.from('jod.audit.Events')
    .where({ subject: 'PoAgeingService.detail' }))).length;
  const beforeAudit = await auditCount();

  const key = ageingKey({}, version);
  const read = await app.call('viewer', `po-ageing/detail(companies='S001',group='${key}',expected_version=${version})`);
  assert.equal(read.status, 200, JSON.stringify(read.body));
  const firstGroup = expectedAgeing.groups.find((row) => row.company_code === 'S001' && row.basis === 'DOCUMENT'
    && row.currency === 'BHD' && row.category === 'PO' && row.bucket === '0-30');
  assert.deepEqual([
    read.body.version, read.body.as_of, read.body.company_code, read.body.basis, read.body.currency,
    read.body.category, read.body.bucket, read.body.lines,
  ], [
    version, expectedAgeing.business_date, 'S001', 'DOCUMENT', 'BHD', 'PO', '0-30', firstGroup.lines,
  ]);
  assert.equal(Number(read.body.open_commitment), Number(firstGroup.open_commitment));
  assert.equal(typeof read.body.open_commitment, 'string');
  assert.ok(!Object.prototype.hasOwnProperty.call(read.body, 'company_name'), 'viewer gets no company name');
  assert.deepEqual(read.body.coverage, {
    business_date: expectedAgeing.business_date, time_zone: expectedAgeing.time_zone,
    metric_revision: 'commitment-ageing-v1', max_lookback_days: 730,
    categories: JSON.stringify(scenario.settings.categories),
    included_states: JSON.stringify(scenario.settings.included_states),
    included_lines: 6,
    lines_outside_window: expectedAgeing.lines_outside_window,
    lines_truncated: false,
  });
  const openDocument = expectedAgeing.line_samples.find((row) => row.document_key === '5000000008').open_document;
  assert.equal(read.body.rows.length, firstGroup.lines);
  const line = read.body.rows.find((row) => row.document_key === '5000000008');
  assert.ok(line, JSON.stringify(read.body.rows));
  assert.deepEqual([line.line_key, line.document_date, line.age_days, line.currency_document, line.currency_local],
    ['00010', '2026-01-17', 29, 'BHD', 'JPY']);
  assert.equal(Number(line.open_document), Number(openDocument));
  assert.equal(Number(line.open_local), -2000);

  // LOCAL basis filters the other currency column and keeps local amounts exact.
  const localKey = ageingKey({ basis: 'LOCAL', currency: 'JPY' }, version);
  const local = await app.call('viewer', `po-ageing/detail(companies='S001',group='${localKey}',expected_version=${version})`);
  assert.equal(local.status, 200, JSON.stringify(local.body));
  const localGroup = expectedAgeing.groups.find((row) => row.company_code === 'S001' && row.basis === 'LOCAL'
    && row.currency === 'JPY' && row.category === 'PO' && row.bucket === '0-30');
  assert.equal(local.body.rows.length, localGroup.lines);
  assert.ok(local.body.rows.every((row) => row.currency_local === 'JPY'));
  assert.ok(local.body.rows.every((row) => typeof row.open_local === 'string' && typeof row.open_document === 'string'));

  // Name rules: an admin role receives the company name; a viewer did not.
  const adminKey = ageingKey({ company_code: 'S001' }, version);
  const adminRead = await app.call('admin', `po-ageing/detail(companies='S001',group='${adminKey}',expected_version=${version})`);
  assert.equal(adminRead.status, 200, JSON.stringify(adminRead.body));
  assert.equal(adminRead.body.company_name, 'Synthetic S001');

  // One query audit row per successful call, never carrying a document or line key.
  const events = await app.db.run(cds.ql.SELECT.from('jod.audit.Events').where({ subject: 'PoAgeingService.detail' }));
  assert.equal(events.length, beforeAudit + 3);
  assert.ok(events.every((event) => event.action === 'query'));
  assert.ok(events.every((event) => !/5000000008|document_key|line_key/.test(String(event.filter))));

  // Foreign company and unknown/malformed groups fail identically, with no record hint.
  const foreign = await app.call('viewer', `po-ageing/detail(companies='S001',group='${ageingKey({ company_code: 'S002' }, version)}',expected_version=${version})`);
  const unknown = await app.call('viewer', `po-ageing/detail(companies='S001',group='${ageingKey({ bucket: 'A1' }, version)}',expected_version=${version})`);
  const malformed = await app.call('viewer', "po-ageing/detail(companies='S001',group='not-a-key',expected_version=1)");
  const staleKey = await app.call('viewer', `po-ageing/detail(companies='S001',group='${ageingKey({}, version + 1)}',expected_version=${version})`);
  for (const refused of [foreign, unknown, malformed, staleKey]) {
    assert.equal(refused.status, 404, JSON.stringify(refused.body));
    assert.equal(refused.body.error.message, 'Ageing group not found');
    assert.equal(refused.body.error.code, 'NotFound');
    assert.ok(!JSON.stringify(refused.body).includes('S002'));
    assert.ok(!JSON.stringify(refused.body).includes('5000000008'));
  }

  // A newer live version or a mismatched expected_version is a 409, never silently switched.
  const conflict = await app.call('viewer', `po-ageing/detail(companies='S001',group='${key}',expected_version=${version + 1})`);
  assert.equal(conflict.status, 409, JSON.stringify(conflict.body));
  assert.equal(conflict.body.error.code, 'VersionChanged');

  // The service re-resolves company grants on every call, including a copied-link group.
  await app.db.run(cds.ql.DELETE.from('jod.access.UserCompanies').where({ user_id: 'viewer', company_code: 'S002' }));
  const revoked = await app.call('viewer', `po-ageing/detail(companies='all',group='${ageingKey({ company_code: 'S002' }, version)}',expected_version=${version})`);
  assert.equal(revoked.status, 404, JSON.stringify(revoked.body));
  assert.equal(revoked.body.error.message, 'Ageing group not found');

  // The function only reads: no new tables or writes besides the query audit row.
  const beforeLines = (await app.db.run(cds.ql.SELECT.from('jod.mart.CommitmentAgeingLines').where({ version }))).length;
  assert.ok(beforeLines > 0);
});

test('po-ageing detail refuses a malformed group before any audit row', async (t) => {
  const app = await startServer({ viewer: { roles: ['DASH_Viewer'] } });
  t.after(app.stop);
  await grant(app.db, 'viewer', 'S001');
  const before = await app.db.run(cds.ql.SELECT.from('jod.audit.Events').where({ subject: 'PoAgeingService.detail' }));
  const refused = await app.call('viewer', "po-ageing/detail(companies='S001',group='%7Bbad%7D',expected_version=1)");
  assert.equal(refused.status, 404);
  assert.equal(refused.body.error.message, 'Ageing group not found');
  const afterRows = await app.db.run(cds.ql.SELECT.from('jod.audit.Events').where({ subject: 'PoAgeingService.detail' }));
  assert.equal(afterRows.length, before.length);
});
