// Creator names: who is served them, and what never carries them.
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

test('creator names are served only to a role that may see names, and only while creator display is on', async (t) => {
  const app = await startServer({ viewer: { roles: ['DASH_Viewer'] }, auditor: { roles: ['DASH_Viewer', 'DASH_Admin'] } });
  t.after(app.stop);
  await grant(app.db, 'viewer', 'C1');
  await grant(app.db, 'auditor', 'C1');
  await setSetting(app.db, 'root', 'people.show_creator', 'true');
  const version = await buildAndStage(app.db, input, controls);
  const [batch] = await app.db.run(cds.ql.SELECT.from('jod.mart.Versions').where({ version, measure: 'people' }));
  await app.db.run(cds.ql.INSERT.into('jod.core.PeopleCreatorNames')
    .entries({ load_id: batch.load_id, creator_id: 'U0001', creator_name: 'Test Person One' }));
  await publishPeople(app.db, version);
  const flags = async (user) => (await app.call(user, 'people/Coverage?companies=C1&$select=version,company_code,ids_shown,labels_shown'))
    .body.value.map((row) => [row.ids_shown, row.labels_shown]);

  const named = await app.call('auditor', 'people/Creators?companies=C1');
  assert.equal(named.status, 200);
  assert.equal(named.body.value.length, 5, 'a creator with no name stays listed');
  assert.deepEqual(named.body.value.filter((row) => row.creator_name).map((row) => [row.creator_id, row.creator_name]),
    [['U0001', 'Test Person One']]);
  assert.deepEqual(await flags('auditor'), [[true, true]]);

  const plain = await app.call('viewer', 'people/Creators?companies=C1');
  assert.equal(plain.status, 200);
  assert.equal(plain.body.value.length, 5);
  for (const row of plain.body.value) assert.equal('creator_name' in row, false);
  for (const query of ['$select=creator_name', "$filter=creator_name eq 'Test Person One'", '$orderby=creator_name']) {
    assert.equal((await app.call('viewer', `people/Creators?companies=C1&${query}`)).status, 403, query);
  }
  assert.deepEqual((await app.call('viewer', 'people/Creators?companies=C1&$search=Test')).body.value, [],
    'a name matches nothing for a role that may not see it');
  assert.deepEqual(await flags('viewer'), [[true, false]]);

  await app.call('auditor', "people/Creators?companies=C1&$filter=creator_name eq 'Test Person One'");
  const audit = await app.db.run(cds.ql.SELECT.from('jod.audit.Events'));
  assert.ok(!JSON.stringify(audit).includes('Test Person'), 'no name reaches the audit log');

  await setSetting(app.db, 'root', 'people.show_creator', 'false');
  assert.equal((await app.call('auditor', 'people/Creators?companies=C1')).status, 403, 'the switch also withholds names from an admin');
  assert.deepEqual(await flags('auditor'), [[false, false]]);
});
