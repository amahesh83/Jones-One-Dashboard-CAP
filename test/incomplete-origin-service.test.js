import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import cds from '@sap/cds';
import { buildIncompleteOrigin } from '../srv/core-incomplete-origin.ts';
import { publishIncompleteOrigin, stageIncompleteOrigin } from '../srv/incomplete-origin-publish.ts';
import { parseCsv } from '../srv/measures/csv.ts';
import { grant, startServer } from './server.js';

const folder = new URL('../parity/incomplete-origin/', import.meta.url);
const json = (file) => JSON.parse(readFileSync(new URL(file, folder), 'utf8'));
const [header, ...values] = parseCsv(readFileSync(new URL('input/ledger.csv', folder), 'utf8'));
const rows = values.map((value) => Object.fromEntries(header.map((field, index) => [field, value[index]])));
const controls = json('input/controls.json');
const settings = json('input/settings.json');
const options = { ...controls, settings };
const expected = json('expected.json');

function fixturePublication() {
  const groups = expected.map((row) => ({
    company_code: row.company_code, basis: row.basis, currency: row.currency,
    metric_revision: settings.metric_revision, expected_origins: settings.expected_origins.join(','),
    po_total: row.po_total, non_po_total: row.non_po_total, total_text: row.total,
    missing_origins: row.missing_origins.join(','),
  }));
  const details = expected.flatMap((row) => row.contributing_rows.flatMap(({ origin, row_keys }) =>
    row_keys.map((row_key) => ({ company_code: row.company_code, basis: row.basis, currency: row.currency, origin, row_key }))));
  const coverage = controls.controls.map(([basis, company_code, currency, source_rows, source_total_text]) => ({
    company_code, basis, currency, metric_revision: settings.metric_revision,
    expected_origins: settings.expected_origins.join(','), source_rows, source_total_text,
  }));
  return { companies: [...controls.companies].sort(), groups, details, coverage };
}

async function buildAndStage(db) {
  const load_id = randomUUID();
  await db.run(cds.ql.INSERT.into('jod.raw.Loads').entries({
    load_id, source: 'synthetic', client: '300', loaded_at: new Date().toISOString(),
  }));
  await buildIncompleteOrigin(db, load_id, rows, options);
  const staged = await stageIncompleteOrigin(db, load_id, fixturePublication());
  assert.equal(staged.status, 'checked');
  return staged.version;
}

const byGroup = (a, b) => [a.company_code, a.basis, a.currency].join('/').localeCompare([b.company_code, b.basis, b.currency].join('/'));
const groupTuple = ({ version, company_code, basis, currency, metric_revision, expected_origins, po_total, non_po_total, total_text, missing_origins }) =>
  [version, company_code, basis, currency, metric_revision, expected_origins, po_total, non_po_total, total_text, missing_origins];
const coverageTuple = ({ version, company_code, basis, currency, metric_revision, expected_origins, source_rows, source_total_text }) =>
  [version, company_code, basis, currency, metric_revision, expected_origins, source_rows, source_total_text];

test('Incomplete-origin service serves only the live published groups and coverage for authorised companies and audits reads', async (t) => {
  const app = await startServer({ viewer: { roles: ['DASH_Viewer'] } });
  t.after(app.stop);
  await grant(app.db, 'viewer', 'S001', 'S002');
  const auditRows = () => app.db.run(cds.ql.SELECT.from('jod.audit.Events').where({ action: 'query' }));

  for (const entity of ['Coverage', 'Groups']) {
    const unpublished = await app.call('viewer', `incomplete-origin/${entity}?companies=S001`);
    assert.equal(unpublished.status, 424, JSON.stringify(unpublished.body));
    assert.equal(unpublished.body.error.code, 'SourceNotPublished');
  }
  assert.equal((await auditRows()).length, 0, 'a refused unpublished read leaves no audit row');

  for (const [path, status] of [
    ['incomplete-origin/Coverage', 400],
    ['incomplete-origin/Coverage?companies=', 400],
    ['incomplete-origin/Coverage?companies=S999', 403],
    ['incomplete-origin/Groups?companies=S001,S999', 403],
  ]) {
    assert.equal((await app.call('viewer', path)).status, status, path);
  }
  assert.equal((await auditRows()).length, 0, 'an invalid scope leaves no audit row');

  const first = await buildAndStage(app.db);
  assert.equal((await app.call('viewer', 'incomplete-origin/Coverage?companies=S001')).status, 424, 'a checked but unpublished version is not served');
  await publishIncompleteOrigin(app.db, first);

  const coverage = await app.call('viewer', 'incomplete-origin/Coverage?companies=S001');
  assert.equal(coverage.status, 200);
  assert.deepEqual([...coverage.body.value].sort(byGroup).map(coverageTuple), [
    [1, 'S001', 'DOCUMENT', 'BHD', 'incomplete-origin-v1', 'PO,NON_PO', 4, '80'],
    [1, 'S001', 'DOCUMENT', 'EUR', 'incomplete-origin-v1', 'PO,NON_PO', 1, '0.00'],
    [1, 'S001', 'DOCUMENT', 'USD', 'incomplete-origin-v1', 'PO,NON_PO', 1, '12.34'],
    [1, 'S001', 'LOCAL', 'JPY', 'incomplete-origin-v1', 'PO,NON_PO', 6, '923'],
  ]);
  assert.deepEqual((await app.call('viewer', 'incomplete-origin/Coverage?companies=all')).body.value.map((row) => row.company_code).sort(),
    ['S001', 'S001', 'S001', 'S001', 'S002', 'S002', 'S002']);
  assert.equal((await app.call('viewer', 'incomplete-origin/Coverage?companies=S001&expected_version=1')).status, 200);

  const groups = await app.call('viewer', 'incomplete-origin/Groups?companies=S001');
  assert.equal(groups.status, 200);
  assert.deepEqual([...groups.body.value].sort(byGroup).map(groupTuple), [
    [1, 'S001', 'DOCUMENT', 'EUR', 'incomplete-origin-v1', 'PO,NON_PO', null, '0.00', null, 'PO'],
    [1, 'S001', 'DOCUMENT', 'USD', 'incomplete-origin-v1', 'PO,NON_PO', '12.34', null, null, 'NON_PO'],
  ]);
  // Every incomplete group has a null combined total and null missing-origin amount; an observed zero stays text.
  const allGroups = await app.call('viewer', 'incomplete-origin/Groups?companies=all');
  assert.equal(allGroups.status, 200);
  assert.equal(allGroups.body.value.length, 5);
  assert.ok(allGroups.body.value.every((row) => row.total_text === null));
  assert.ok(allGroups.body.value.every((row) => row.po_total === null || row.non_po_total === null));

  // Privacy: the Details entity and its row keys are not on the read surface at all.
  for (const body of [coverage.body, groups.body, allGroups.body]) {
    const text = JSON.stringify(body);
    assert.equal(text.includes('row_key'), false, 'a read leaked row_key');
    assert.equal(text.includes('00000000000000000007/001'), false, 'a read leaked a contributing row key');
  }
  const details = await app.call('viewer', 'incomplete-origin/Details?companies=S001');
  assert.ok(details.status >= 400, `Details returned ${details.status}`);

  const second = await buildAndStage(app.db);
  assert.equal(second, 2);
  assert.equal((await app.call('viewer', 'incomplete-origin/Coverage?companies=S001')).body.value[0].version, 1,
    'a newer unpublished version does not replace the live version');
  await publishIncompleteOrigin(app.db, second);
  const old = await app.call('viewer', 'incomplete-origin/Coverage?companies=S001&expected_version=1');
  assert.equal(old.status, 409);
  assert.equal(old.body.error.code, 'VersionChanged');
  assert.equal((await app.call('viewer', 'incomplete-origin/Coverage?companies=S001')).body.value[0].version, 2);
  assert.equal((await app.call('viewer', 'incomplete-origin/Coverage?companies=S001&expected_version=2')).status, 200);

  const trail = await auditRows();
  assert.ok(trail.length >= 7);
  assert.ok(trail.every((event) => event.user_id === 'viewer' && event.subject === 'IncompleteOriginService.IncompleteOrigin'));
  assert.ok(trail.some((event) => event.filter.startsWith('/Coverage?companies=S001')));
  assert.ok(trail.some((event) => event.filter.startsWith('/Groups?companies=S001')));
  assert.ok(trail.some((event) => event.filter.includes('expected_version=2')));
});

test('Incomplete-origin service exposes no write or export operations', async (t) => {
  const app = await startServer({ viewer: { roles: ['DASH_Viewer'] } });
  t.after(app.stop);
  await grant(app.db, 'viewer', 'S001');
  const metadata = await app.call('viewer', 'incomplete-origin/$metadata');
  assert.equal(metadata.status, 200);
  assert.doesNotMatch(metadata.body, /<(?:Action|Function)[\s>]/);
  assert.doesNotMatch(metadata.body, /row_key/);
  assert.doesNotMatch(metadata.body, /IncompleteOriginDetails|entity Details|EntitySet Name="Details"/);
  for (const [method, path] of [
    ['POST', 'incomplete-origin/Coverage'],
    ['PUT', "incomplete-origin/Coverage(version=1,company_code='S001',basis='DOCUMENT',currency='BHD')"],
    ['PATCH', "incomplete-origin/Coverage(version=1,company_code='S001',basis='DOCUMENT',currency='BHD')"],
    ['DELETE', "incomplete-origin/Coverage(version=1,company_code='S001',basis='DOCUMENT',currency='BHD')"],
    ['POST', 'incomplete-origin/Groups'],
    ['PATCH', "incomplete-origin/Groups(version=1,company_code='S001',basis='DOCUMENT',currency='EUR')"],
    ['DELETE', "incomplete-origin/Groups(version=1,company_code='S001',basis='DOCUMENT',currency='EUR')"],
  ]) {
    const response = await app.call('viewer', path, {
      method, headers: { 'content-type': 'application/json' }, body: method === 'DELETE' ? undefined : '{}',
    });
    assert.ok(response.status >= 400, `${method} ${path} returned ${response.status}`);
  }
});
