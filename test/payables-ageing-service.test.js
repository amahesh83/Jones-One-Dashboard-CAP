import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import cds from '@sap/cds';
import { buildPayablesAgeing } from '../srv/core-payables-ageing.ts';
import { publishPayablesAgeing, stagePayablesAgeing } from '../srv/payables-ageing-publish.ts';
import { parseCsv } from '../srv/measures/csv.ts';
import { grant, startServer } from './server.js';

const csv = parseCsv(readFileSync(new URL('../parity/payables-ageing/input/open-items.csv', import.meta.url), 'utf8'));
const [header, ...values] = csv;
const rows = values.map((value) => {
  const row = Object.fromEntries(header.map((field, index) => [field, value[index]]));
  return { ...row, dates: { posting_date: row.posting_date } };
});

function controlsFor(asOf) {
  return [
    { company_code: 'S001', basis: 'DOCUMENT', currency: 'EUR', as_of: asOf, source_rows: 3, open_rows: 2, cleared_rows: 1 },
    { company_code: 'S001', basis: 'LOCAL', currency: 'EUR', as_of: asOf, source_rows: 1, open_rows: 1, cleared_rows: 0 },
    { company_code: 'S002', basis: 'DOCUMENT', currency: 'JPY', as_of: asOf, source_rows: 1, open_rows: 1, cleared_rows: 0 },
    { company_code: 'S003', basis: 'DOCUMENT', currency: 'EUR', as_of: asOf, source_rows: 0, open_rows: 0, cleared_rows: 0 },
    { company_code: 'S003', basis: 'LOCAL', currency: 'EUR', as_of: asOf, source_rows: 0, open_rows: 0, cleared_rows: 0 },
  ];
}

async function seedLoad(db) {
  const load_id = randomUUID();
  await db.run(cds.ql.INSERT.into('jod.raw.Loads').entries({
    load_id, source: 'synthetic', client: '300', loaded_at: new Date().toISOString(),
  }));
  return load_id;
}

async function stage(db, asOf = '2026-06-30') {
  const load_id = await seedLoad(db);
  const publication = await buildPayablesAgeing(db, load_id, rows, controlsFor(asOf), {
    settings: { age_basis: 'posting_date' }, as_of: asOf, currencyDecimals: { EUR: 2, JPY: 0 },
  });
  const staged = await stagePayablesAgeing(db, load_id, publication);
  assert.equal(staged.status, 'checked');
  return { ...staged, publication };
}

async function publish(db, asOf = '2026-06-30') {
  const staged = await stage(db, asOf);
  await publishPayablesAgeing(db, staged.version);
  return staged;
}

const coverageTuple = ({ version, company_code, basis, currency, age_basis, as_of, source_rows, open_rows, cleared_rows, eligible_rows, zero_open_rows }) =>
  [version, company_code, basis, currency, age_basis, as_of, source_rows, open_rows, cleared_rows, eligible_rows, zero_open_rows];
const groupTuple = ({ version, company_code, basis, currency, bucket, age_basis, as_of, total_text, line_count }) =>
  [version, company_code, basis, currency, bucket, age_basis, as_of, total_text, line_count];
const byTuple = (left, right) => JSON.stringify(left).localeCompare(JSON.stringify(right));

test('Payables Ageing service scopes companies to the live publication, passes age_basis and as_of through, and audits reads', async (t) => {
  const app = await startServer({ viewer: { roles: ['DASH_Viewer'] } });
  t.after(app.stop);
  await grant(app.db, 'viewer', 'S001', 'S002');
  const auditRows = () => app.db.run(cds.ql.SELECT.from('jod.audit.Events').where({ action: 'query' }));

  for (const entity of ['Coverage', 'Groups']) {
    const unpublished = await app.call('viewer', `payables-ageing/${entity}?companies=S001`);
    assert.equal(unpublished.status, 424, JSON.stringify(unpublished.body));
    assert.equal(unpublished.body.error.code, 'SourceNotPublished');
  }
  assert.equal((await auditRows()).length, 0, 'a refused unpublished read leaves no audit row');

  for (const [path, status] of [
    ['payables-ageing/Coverage', 400],
    ['payables-ageing/Coverage?companies=', 400],
    ['payables-ageing/Coverage?companies=S999', 403],
    ['payables-ageing/Groups?companies=S001,S999', 403],
  ]) {
    assert.equal((await app.call('viewer', path)).status, status, path);
  }
  assert.equal((await auditRows()).length, 0, 'an invalid scope leaves no audit row');

  const first = await stage(app.db);
  assert.equal((await app.call('viewer', 'payables-ageing/Coverage?companies=S001')).status, 424, 'a checked but unpublished version is not served');
  await publishPayablesAgeing(app.db, first.version);

  const coverage = await app.call('viewer', 'payables-ageing/Coverage?companies=S001');
  assert.equal(coverage.status, 200, JSON.stringify(coverage.body));
  assert.deepEqual(coverage.body.value.map(coverageTuple).sort(byTuple),
    first.publication.coverage.filter(({ company_code }) => company_code === 'S001')
      .map((row) => coverageTuple({ version: first.version, ...row })).sort(byTuple));
  assert.ok(coverage.body.value.every(({ age_basis, as_of }) => age_basis === 'posting_date' && as_of === '2026-06-30'),
    'age_basis and as_of are returned exactly as published');

  const groups = await app.call('viewer', 'payables-ageing/Groups?companies=S001');
  assert.equal(groups.status, 200, JSON.stringify(groups.body));
  assert.deepEqual(groups.body.value.map(groupTuple).sort(byTuple),
    first.publication.groups.filter(({ company_code }) => company_code === 'S001')
      .map((row) => groupTuple({ version: first.version, ...row })).sort(byTuple));
  assert.ok(groups.body.value.every(({ age_basis, as_of }) => age_basis === 'posting_date' && as_of === '2026-06-30'));

  const all = await app.call('viewer', 'payables-ageing/Coverage?companies=all');
  assert.equal(all.status, 200);
  assert.deepEqual([...new Set(all.body.value.map(({ company_code }) => company_code))].sort(), ['S001', 'S002'],
    'S003 is published in the version but the viewer has no grant for it');
  const s002 = await app.call('viewer', 'payables-ageing/Groups?companies=S002');
  assert.equal(s002.status, 200);
  assert.deepEqual(s002.body.value.map(groupTuple), [[1, 'S002', 'DOCUMENT', 'JPY', '91+', 'posting_date', '2026-06-30', '100', 1]]);
  assert.equal((await app.call('viewer', 'payables-ageing/Groups?companies=S001&expected_version=1')).status, 200);

  const trail = await auditRows();
  assert.ok(trail.length >= 5);
  assert.ok(trail.every((event) => event.user_id === 'viewer' && event.subject === 'PayablesAgeingService.PayablesAgeing'));
  assert.ok(trail.some((event) => event.filter.startsWith('/Coverage?companies=S001')));
  assert.ok(trail.some((event) => event.filter.startsWith('/Groups?companies=S001')));
  assert.ok(trail.some((event) => event.filter.includes('expected_version=1')));
});

test('Payables Ageing service pins the live version, requires expected_version for later pages, and returns 409/424', async (t) => {
  const app = await startServer({ viewer: { roles: ['DASH_Viewer'] } });
  t.after(app.stop);
  await grant(app.db, 'viewer', 'S001');

  assert.equal((await app.call('viewer', 'payables-ageing/Coverage?companies=S001')).status, 424);
  const first = await publish(app.db);
  assert.equal(first.version, 1);
  assert.equal((await app.call('viewer', 'payables-ageing/Coverage?companies=S001&expected_version=1')).status, 200);
  const stale = await app.call('viewer', 'payables-ageing/Coverage?companies=S001&expected_version=2');
  assert.equal(stale.status, 409);
  assert.equal(stale.body.error.code, 'VersionChanged');
  const later = await app.call('viewer', 'payables-ageing/Coverage?companies=S001&$skip=1');
  assert.equal(later.status, 400);
  assert.match(later.body.error.message, /expected_version is required/);
  assert.equal((await app.call('viewer', 'payables-ageing/Coverage?companies=S001&expected_version=1&$skip=1')).status, 200);

  const second = await publish(app.db, '2026-07-15');
  assert.equal(second.version, 2);
  for (const entity of ['Coverage', 'Groups']) {
    const old = await app.call('viewer', `payables-ageing/${entity}?companies=S001&expected_version=1`);
    assert.equal(old.status, 409, entity);
    assert.equal(old.body.error.code, 'VersionChanged');
  }

  const coverage = await app.call('viewer', 'payables-ageing/Coverage?companies=S001');
  assert.equal(coverage.status, 200);
  assert.ok(coverage.body.value.every(({ version, age_basis, as_of }) =>
    version === 2 && age_basis === 'posting_date' && as_of === '2026-07-15'),
  'the new as_of and age_basis are returned verbatim, not defaulted to the previous publication');
  const groups = await app.call('viewer', 'payables-ageing/Groups?companies=S001&expected_version=2');
  assert.equal(groups.status, 200);
  assert.ok(groups.body.value.every(({ version, age_basis, as_of }) =>
    version === 2 && age_basis === 'posting_date' && as_of === '2026-07-15'));
});

test('Payables Ageing service exposes no write or export operations and no name or item-key columns', async (t) => {
  const app = await startServer({ viewer: { roles: ['DASH_Viewer'] } });
  t.after(app.stop);
  await grant(app.db, 'viewer', 'S001');
  await publish(app.db);

  const metadata = await app.call('viewer', 'payables-ageing/$metadata');
  assert.equal(metadata.status, 200);
  assert.doesNotMatch(metadata.body, /<Action[\s>]/);
  // The one function reads: the payable in EUR over the chosen companies, which the server adds up (decisions 37 and 38).
  assert.deepEqual([...metadata.body.matchAll(/<Function\s+Name="([^"]+)"/g)].map((found) => found[1]), ['totalsEur']);
  assert.doesNotMatch(metadata.body, /export/i);
  assert.doesNotMatch(metadata.body, /company_name/i);
  assert.doesNotMatch(metadata.body, /document_key|line_key|row_keys/i);

  for (const [method, path] of [
    ['POST', 'payables-ageing/Coverage'],
    ['PUT', "payables-ageing/Coverage(version=1,company_code='S001',basis='DOCUMENT',currency='EUR')"],
    ['PATCH', "payables-ageing/Coverage(version=1,company_code='S001',basis='DOCUMENT',currency='EUR')"],
    ['DELETE', "payables-ageing/Coverage(version=1,company_code='S001',basis='DOCUMENT',currency='EUR')"],
    ['POST', 'payables-ageing/Groups'],
    ['PATCH', "payables-ageing/Groups(version=1,company_code='S001',basis='DOCUMENT',currency='EUR',bucket='0-30')"],
    ['DELETE', "payables-ageing/Groups(version=1,company_code='S001',basis='DOCUMENT',currency='EUR',bucket='0-30')"],
    ['POST', 'payables-ageing/GroupsEur'],
    ['PATCH', "payables-ageing/GroupsEur(version=1,company_code='S001',bucket='0-30',rate_type='EURX')"],
    ['DELETE', "payables-ageing/GroupsEur(version=1,company_code='S001',bucket='0-30',rate_type='EURX')"],
  ]) {
    const response = await app.call('viewer', path, {
      method, headers: { 'content-type': 'application/json' }, body: method === 'DELETE' ? undefined : '{}',
    });
    assert.ok(response.status >= 400, `${method} ${path} returned ${response.status}`);
  }

  const exported = await app.call('viewer', "payables-ageing/exportGroups(companies='S001',format='csv',expected_version=1)?$format=json");
  assert.ok(exported.status >= 400, `exportGroups returned ${exported.status}`);

  for (const entity of ['Coverage', 'Groups']) {
    const read = await app.call('viewer', `payables-ageing/${entity}?companies=S001`);
    assert.equal(read.status, 200);
    const text = JSON.stringify(read.body);
    assert.equal(text.includes('company_name'), false, 'a read leaked company_name');
    assert.equal(text.includes('document_key'), false, 'a read leaked item keys');
    assert.equal(text.includes('1900000001'), false, 'a read leaked a source item key');
    assert.equal(text.includes('row_keys'), false, 'a read leaked contributing row keys');
  }
});
