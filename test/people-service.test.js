import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import cds from '@sap/cds';
import { buildPeople } from '../srv/core-people.ts';
import { setSetting } from '../srv/admin-settings.ts';
import { publishPeople, stagePeople } from '../srv/people-publish.ts';
import { grant, startServer } from './server.js';

const source = new URL('../parity/people/', import.meta.url);
const parity = JSON.parse(readFileSync(new URL('expected.json', source), 'utf8'));
const [header, ...lines] = readFileSync(new URL('input/ledger.csv', source), 'utf8').trim().split(/\r?\n/);
const columns = header.split(',');
const rows = lines.map((line) => Object.fromEntries(line.split(',').map((cell, index) => [columns[index], cell])));
const identities = { technicalUsers: new Set(['BATCH02']), requesterAliases: new Map([['TEAM ALPHA', 'U0009']]) };
const creatorList = { technical: new Set(['BATCH01']), business: new Set(['U0009', 'U0100']) };
const input = { rows, identities, creatorList, companies: new Set(['C1', 'C3']), start: '2026-01-01', end: '2026-01-31' };
const expectedGroups = parity.groups.map((row) => ({
  company_code: row.company, document_kind: row.kind, currency_code: row.currency,
  classification: row.classification, amount_text: row.amount, documents: row.documents,
  basis: row.basis, label: row.label, ruleset: row.ruleset,
}));
const controls = {
  groups: expectedGroups,
  coverage: [
    { company_code: 'C1', date_from: input.start, date_to: input.end, state: 'available',
      documents: 6, unclassified_documents: 1, reason: '', ruleset: 'creator-classification-v1' },
    { company_code: 'C3', date_from: input.start, date_to: input.end, state: 'available',
      documents: 0, unclassified_documents: 0, reason: '', ruleset: 'creator-classification-v1' },
  ],
};

async function buildAndStage(db, loadInput, expected) {
  const load_id = randomUUID();
  await db.run(cds.ql.INSERT.into('jod.raw.Loads').entries({
    load_id, source: 'synthetic', client: '300', loaded_at: new Date().toISOString(),
  }));
  await buildPeople(db, load_id, loadInput);
  const staged = await stagePeople(db, load_id, expected);
  assert.equal(staged.status, 'checked');
  return staged.version;
}

test('People service serves only the live published aggregates for authorised companies and audits reads', async (t) => {
  const app = await startServer({ viewer: { roles: ['DASH_Viewer'] } });
  t.after(app.stop);
  await grant(app.db, 'viewer', 'C1', 'C3', 'C4');
  const auditRows = () => app.db.run(cds.ql.SELECT.from('jod.audit.Events').where({ action: 'query' }));

  for (const entity of ['Coverage', 'Groups']) {
    const unpublished = await app.call('viewer', `people/${entity}?companies=C1`);
    assert.equal(unpublished.status, 424, JSON.stringify(unpublished.body));
    assert.equal(unpublished.body.error.code, 'SourceNotPublished');
  }
  assert.equal((await auditRows()).length, 0, 'a refused unpublished read leaves no audit row');

  for (const [path, status] of [
    ['people/Coverage', 400],
    ['people/Coverage?companies=', 400],
    ['people/Coverage?companies=C2', 403],
    ['people/Groups?companies=C1,C2', 403],
  ]) {
    assert.equal((await app.call('viewer', path)).status, status, path);
  }
  assert.equal((await auditRows()).length, 0, 'an invalid scope leaves no audit row');

  const first = await buildAndStage(app.db, input, controls);
  assert.equal((await app.call('viewer', 'people/Coverage?companies=C1')).status, 424, 'a checked but unpublished version is not served');
  await publishPeople(app.db, first);

  const coverage = await app.call('viewer', 'people/Coverage?companies=C1');
  assert.equal(coverage.status, 200);
  assert.deepEqual(coverage.body.value.map(({ version, company_code, date_from, date_to, state, documents, unclassified_documents, reason }) =>
    [version, company_code, date_from, date_to, state, documents, unclassified_documents, reason]),
  [[1, 'C1', '2026-01-01', '2026-01-31', 'available', 6, 1, '']]);
  assert.deepEqual((await app.call('viewer', 'people/Coverage?companies=all')).body.value.map((row) => row.company_code).sort(),
    ['C1', 'C3']);
  assert.equal((await app.call('viewer', 'people/Coverage?companies=C4')).status, 424, 'an authorised company absent from the live version is not served');
  assert.deepEqual((await app.call('viewer', 'people/Coverage?companies=C1,C4')).body.value.map((row) => row.company_code),
    ['C1'], 'rows for a company outside the live version are withheld');

  const groups = await app.call('viewer', 'people/Groups?companies=C1');
  assert.equal(groups.status, 200);
  assert.deepEqual(groups.body.value.map(({ version, company_code, document_kind, currency_code, classification, amount_text, documents }) =>
    [version, company_code, document_kind, currency_code, classification, amount_text, documents]), expectedGroups.map((row) =>
    [1, row.company_code, row.document_kind, row.currency_code, row.classification, row.amount_text, row.documents]));
  for (const id of ['BATCH01', 'BATCH02', 'U0001', 'U0009', 'U0100']) {
    assert.equal(JSON.stringify([coverage.body, groups.body]).includes(id), false, `a read leaked ${id}`);
  }

  const second = await buildAndStage(app.db, input, controls);
  assert.equal(second, 2);
  assert.equal((await app.call('viewer', 'people/Coverage?companies=C1')).body.value[0].version, 1,
    'a newer unpublished version does not replace the live version');
  await publishPeople(app.db, second);
  const old = await app.call('viewer', 'people/Coverage?companies=C1&expected_version=1');
  assert.equal(old.status, 409);
  assert.equal(old.body.error.code, 'VersionChanged');
  assert.equal((await app.call('viewer', 'people/Coverage?companies=C1')).body.value[0].version, 2);
  assert.equal((await app.call('viewer', 'people/Coverage?companies=C1&expected_version=2')).status, 200);

  const trail = await auditRows();
  assert.ok(trail.length >= 7);
  assert.ok(trail.every((event) => event.user_id === 'viewer' && event.subject === 'PeopleService.People'));
  assert.ok(trail.some((event) => event.filter.startsWith('/Coverage?companies=C1')));
  assert.ok(trail.some((event) => event.filter.startsWith('/Groups?companies=C1')));
  assert.ok(trail.some((event) => event.filter.includes('expected_version=2')));
});

test('People service exposes no write or export operations', async (t) => {
  const app = await startServer({ viewer: { roles: ['DASH_Viewer'] } });
  t.after(app.stop);
  await grant(app.db, 'viewer', 'C1');
  const metadata = await app.call('viewer', 'people/$metadata');
  assert.equal(metadata.status, 200);
  assert.doesNotMatch(metadata.body, /<(?:Action|Function)[\s>]/);
  for (const [method, path] of [
    ['POST', 'people/Coverage'],
    ['PATCH', "people/Coverage(version=1,company_code='C1')"],
    ['DELETE', "people/Coverage(version=1,company_code='C1')"],
  ]) {
    const response = await app.call('viewer', path, {
      method, headers: { 'content-type': 'application/json' }, body: method === 'DELETE' ? undefined : '{}',
    });
    assert.ok(response.status >= 400, `${method} ${path} returned ${response.status}`);
  }
});

test('People service returns not_available coverage counts without inventing zero class figures', async (t) => {
  const app = await startServer({ viewer: { roles: ['DASH_Viewer'] } });
  t.after(app.stop);
  await grant(app.db, 'viewer', 'C1');
  const unavailableInput = {
    ...input, companies: new Set(['C1']),
    identities: { technicalUsers: new Set(), requesterAliases: new Map() },
    creatorList: { technical: new Set(), business: new Set(['U0009']) },
  };
  const reason = 'creator classification not available: no technical-creator list supplied';
  const expected = {
    groups: [],
    coverage: [{ company_code: 'C1', date_from: input.start, date_to: input.end, state: 'not_available',
      documents: 6, unclassified_documents: null, reason, ruleset: 'creator-classification-v1' }],
  };
  await publishPeople(app.db, await buildAndStage(app.db, unavailableInput, expected));
  const coverage = await app.call('viewer', 'people/Coverage?companies=C1');
  assert.equal(coverage.status, 200);
  assert.deepEqual(coverage.body.value.map(({ company_code, state, documents, unclassified_documents, reason: shown }) =>
    [company_code, state, documents, unclassified_documents, shown]), [['C1', 'not_available', 6, null, reason]]);
  const groups = await app.call('viewer', 'people/Groups?companies=C1');
  assert.equal(groups.status, 200);
  assert.deepEqual(groups.body.value, []);
});

test('People service returns exact amount text without numeric coercion', async (t) => {
  const app = await startServer({ viewer: { roles: ['DASH_Viewer'] } });
  t.after(app.stop);
  await grant(app.db, 'viewer', 'C1');
  const preciseInput = { ...input, rows: [{ ...rows[0], amount: '1E-7' }], companies: new Set(['C1']) };
  const expected = {
    groups: [{ company_code: 'C1', document_kind: 'PR', currency_code: 'EUR', classification: 'TECHNICAL',
      amount_text: '1E-7', documents: 1, basis: 'exact', label: '', ruleset: 'creator-classification-v1' }],
    coverage: [{ company_code: 'C1', date_from: input.start, date_to: input.end, state: 'available',
      documents: 1, unclassified_documents: 0, reason: '', ruleset: 'creator-classification-v1' }],
  };
  await publishPeople(app.db, await buildAndStage(app.db, preciseInput, expected));
  const groups = await app.call('viewer', 'people/Groups?companies=C1');
  assert.equal(groups.status, 200);
  assert.equal(groups.body.value.length, 1);
  assert.equal(groups.body.value[0].amount_text, '1E-7');
  assert.equal(typeof groups.body.value[0].amount_text, 'string');
});

test('people.show_creator keeps creator IDs out of the service by default and lists them row by row when enabled', async (t) => {
  const app = await startServer({ viewer: { roles: ['DASH_Viewer'] } });
  t.after(app.stop);
  await grant(app.db, 'viewer', 'C1', 'C3');

  await publishPeople(app.db, await buildAndStage(app.db, input, controls));
  const off = await app.call('viewer', 'people/Groups?companies=C1');
  assert.equal(off.status, 200);
  assert.ok(off.body.value.length > 0);
  for (const row of off.body.value) assert.equal('creator_id' in row, false, 'creator_id is not returned while off');
  assert.equal((await app.call('viewer', 'people/Creators?companies=C1')).status, 403);
  assert.equal((await app.call('viewer', 'people/Creators/$count?companies=C1')).status, 403);
  const hidden = await app.call('viewer', 'people/Coverage?companies=C1&$select=version,company_code,ids_shown');
  assert.deepEqual(hidden.body.value.map((row) => row.ids_shown), [false]);

  await setSetting(app.db, 'root', 'people.show_creator', 'true');
  await publishPeople(app.db, await buildAndStage(app.db, input, controls));
  const on = await app.call('viewer', 'people/Creators?companies=C1&$count=true');
  assert.equal(on.status, 200);
  assert.deepEqual(on.body.value.map((row) => row.creator_id).sort(), ['BATCH01', 'BATCH02', 'U0001', 'U0009', 'U0100']);
  assert.equal(on.body['@odata.count'], 5, 'the count is of creator rows');
  const version = on.body.value[0].version;
  const page = await app.call('viewer',
    `people/Creators?companies=C1&$orderby=creator_id&$top=2&$skip=2&$count=true&expected_version=${version}`);
  assert.deepEqual(page.body.value.map((row) => row.creator_id), ['U0001', 'U0009'], 'a page is of creator rows');
  assert.equal(page.body['@odata.count'], 5);
  assert.equal((await app.call('viewer', 'people/Creators?companies=C3')).body.value.every((row) => row.company_code === 'C3'), true);
  assert.equal((await app.call('viewer', 'people/Creators?companies=C2')).status, 403, 'another company stays refused');

  // Totals by class never carry an ID, whatever is asked for.
  const groups = await app.call('viewer', 'people/Groups?companies=C1&$count=true');
  assert.equal(groups.body.value.length, groups.body['@odata.count']);
  for (const row of groups.body.value) assert.equal('creator_id' in row, false);
  const shownFlag = await app.call('viewer', 'people/Coverage?companies=C1&$select=version,company_code,ids_shown');
  assert.deepEqual(shownFlag.body.value.map((row) => row.ids_shown), [true]);

  // Switched off again: refused at the next read, although the publication holds the rows.
  await setSetting(app.db, 'root', 'people.show_creator', 'false');
  assert.equal((await app.call('viewer', 'people/Creators?companies=C1')).status, 403);
});
