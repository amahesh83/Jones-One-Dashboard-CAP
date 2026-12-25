// People in group currency EUR (decisions 37 and 38): each order line at its order date, by class and by creator, the
// views held to the administrator's rate type and to creator display. Made-up rates, orders and user IDs only.
import assert from 'node:assert/strict';
import test, { after } from 'node:test';
import cds from '@sap/cds';
import { loadSynthetic } from '../load/synthetic.ts';
import { setSetting } from '../srv/admin-settings.ts';
import { buildPeopleFromLoad } from '../srv/core-people.ts';
import { publishPeople, stagePeopleFromSource } from '../srv/people-publish.ts';
import { grant, startServer } from './server.js';

const viewer = { roles: ['DASH_Viewer'] };
const { db, call, stop } = await startServer({ alice: viewer, bob: viewer, root: { roles: ['DASH_Viewer', 'DASH_Admin'] } });
after(stop);
const { DELETE, INSERT, SELECT, UPDATE } = cds.ql;
await grant(db, 'alice', 'S003');
await grant(db, 'bob', 'S003', 'S004');
await grant(db, 'root', 'S003', 'S004');

const gdatu = (day) => String(99_999_999 - Number(day));
const identities = { technicalUsers: new Set(), requesterAliases: new Map() };
const creatorList = { technical: new Set(['TECH01']), business: new Set(['BUYER01']) };

// S003 keeps its books in EUR; S004 keeps them and orders in BHD. S003's second line is a return.
async function publish({ rates = true, damage } = {}) {
  const load_id = await loadSynthetic(db, 'committed');
  await db.run(UPDATE('jod.raw.T001').set({ WAERS: 'BHD' }).where({ load_id, MANDT: '300', BUKRS: 'S004' }));
  await db.run(UPDATE('jod.raw.EKKO').set({ WAERS: 'BHD' }).where({ load_id, MANDT: '300', EBELN: '4500000092' }));
  await db.run(UPDATE('jod.raw.EKKO').set({ ERNAM: 'BUYER01', EKGRP: '001' }).where({ load_id }));
  await db.run(UPDATE('jod.raw.EKKO').set({ ERNAM: 'TECH01' }).where({ load_id, EBELN: '4500000092' }));
  if (rates) {
    await db.run(INSERT.into('jod.raw.TCURR').entries({
      load_id, source: 'synthetic', MANDT: '300', KURST: 'EURX', FCURR: 'BHD', TCURR: 'EUR', GDATU: gdatu('20260101'),
      UKURS: '2.5', FFACT: 1, TFACT: 1,
    }));
  }
  const built = await buildPeopleFromLoad(db, load_id, {
    companies: new Set(['S003', 'S004']), start: '2026-01-01', end: '2026-12-31', identities, creatorList,
  });
  if (damage) await damage(load_id);
  // The source's own order count and line value for each company, taken from what was built.
  const controls = built.coverage.map((row) => {
    const own = built.groups.filter((group) => group.company_code === row.company_code);
    return { company_code: row.company_code, po_headers: row.documents, currency: own[0].currency_code,
      // SAP stores two places; a BHD amount has three, so the source's figure is ten times the built one.
      amount: String(own.reduce((sum, group) => sum + Number(group.amount_text), 0) * (own[0].currency_code === 'BHD' ? 10 : 1)) };
  });
  const staged = await stagePeopleFromSource(db, load_id, controls);
  assert.deepEqual([staged.status, staged.problem], ['checked', '']);
  await publishPeople(db, staged.version);
  return { load_id, version: staged.version, built };
}

const inEur = (user, more = '') => call(user,
  `people/GroupsEur?companies=all&$orderby=company_code,classification${more}`);
const cells = (rows) => rows.map((row) => [row.company_code, row.classification,
  row.amount_eur === null ? null : Number(row.amount_eur), row.documents, row.lines_without_rate, row.eur_status]);
const set = (value) => call('root', 'settings/set', {
  method: 'POST', headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ name: 'currency.eur_rate_type', value: JSON.stringify(value) }),
});
const states = (version) => db.run(SELECT.from('jod.mart.EurStatus').where({ measure: 'people', version }))
  .then((rows) => rows.map((row) => `${row.rate_type} ${row.state}`).sort());

test('a load without rates shows no EUR status, and company currency as before', async () => {
  const { version } = await publish({ rates: false });
  assert.deepEqual(await states(version), []);
  const answer = await inEur('bob');
  assert.deepEqual([answer.status, answer.body.error.code], [424, 'EurNotAvailable']);
  assert.equal((await call('bob', 'people/Groups?companies=all')).status, 200);
});

test('each order line is converted at its order date and added up into its class', async () => {
  const { load_id, version } = await publish();
  assert.deepEqual(await states(version), ['EURX ready', 'M incomplete', 'P incomplete']);
  const { body } = await inEur('bob');
  // S003: the return of 5 is added, not taken off, as in the company currency amounts. S004: 2.750 BHD at 2.5.
  assert.deepEqual(cells(body.value), [['S003', 'BUSINESS', 20, 1, 0, 'ready'], ['S004', 'TECHNICAL', 6.88, 1, 0, 'ready']]);
  assert.deepEqual([...new Set(body.value.map((row) => `${row.currency} ${row.rate_type} ${row.basis}`))],
    ['EUR EURX floor', 'EUR EURX exact']);
  assert.deepEqual(cells((await inEur('alice')).body.value).map((row) => row[0]), ['S003']);
  const lines = await db.run(SELECT.from('jod.core.PeopleEurLines').where({ load_id }));
  assert.equal(lines.length, 3);
  assert.equal(/TECH01|BUYER01|45000000/.test(JSON.stringify(lines)), false, 'no person and no order on a line');
  // With no rate of the chosen type the line is counted and there is no amount.
  assert.equal((await set('M')).status, 204);
  assert.deepEqual(cells((await inEur('bob')).body.value)[1], ['S004', 'TECHNICAL', null, 1, 1, 'none']);
  const stale = await inEur('bob', '&expected_rate_type=EURX');
  assert.deepEqual([stale.status, stale.body.error.code], [409, 'RateTypeChanged']);
  assert.equal((await set('EURX')).status, 204);
});

test('creators in EUR are served only while creator display is on', async () => {
  await publish();
  assert.equal((await call('bob', 'people/CreatorsEur?companies=all')).status, 403);
  await setSetting(db, 'root', 'people.show_creator', 'true');
  const { load_id } = await publish();
  const rows = (await call('bob', 'people/CreatorsEur?companies=all&$orderby=company_code')).body.value;
  assert.deepEqual(rows.map((row) => [row.company_code, row.creator_id, Number(row.amount_eur), row.documents]),
    [['S003', 'BUYER01', 20, 1], ['S004', 'TECH01', 6.88, 1]]);
  assert.equal((await db.run(SELECT.from('jod.core.PeopleCreatorGroupsEur').where({ load_id }))).length, 6,
    'each creator, once for each rate type');
  await setSetting(db, 'root', 'people.show_creator', 'false');
});

test('creator names in EUR follow the rule of the company currency list', async () => {
  await setSetting(db, 'root', 'people.show_creator', 'true');
  const { load_id } = await publish();
  await db.run(INSERT.into('jod.core.PeopleCreatorNames')
    .entries({ load_id, creator_id: 'BUYER01', creator_name: 'Test Person One' }));
  const list = (user, more = '') => call(user, `people/CreatorsEur?companies=all&$orderby=company_code${more}`);

  const named = await list('root');
  assert.equal(named.status, 200);
  assert.deepEqual(named.body.value.map((row) => [row.creator_id, row.creator_name ?? null]),
    [['BUYER01', 'Test Person One'], ['TECH01', null]], 'a creator with no name stays listed');

  const plain = await list('bob');
  assert.equal(plain.status, 200);
  assert.equal(plain.body.value.length, 2);
  for (const row of plain.body.value) assert.equal('creator_name' in row, false);
  for (const query of ['$select=creator_name', "$filter=creator_name eq 'Test Person One'", '$orderby=creator_name']) {
    assert.equal((await call('bob', `people/CreatorsEur?companies=all&${query}`)).status, 403, query);
  }
  assert.deepEqual((await call('bob', 'people/CreatorsEur?companies=all&$search=Test')).body.value, [],
    'a name matches nothing for a role that may not see it');

  await call('root', "people/CreatorsEur?companies=all&$filter=creator_name eq 'Test Person One'");
  const audit = await db.run(SELECT.from('jod.audit.Events'));
  assert.ok(!JSON.stringify(audit).includes('Test Person'), 'no name reaches the audit log');

  await setSetting(db, 'root', 'people.show_creator', 'false');
  assert.equal((await list('root')).status, 403, 'the switch also withholds names from an admin');
});

test('a failed check holds EUR back, and company currency is still published', async () => {
  await setSetting(db, 'root', 'people.show_creator', 'true');
  for (const damage of [
    // A stored class total that is not the sum of its lines.
    (load_id) => db.run(UPDATE('jod.core.PeopleGroupsEur').set({ amount: '1' }).where({ load_id, company_code: 'S003' })),
    // Creator totals that do not add up to their class.
    (load_id) => db.run(DELETE.from('jod.core.PeopleCreatorGroupsEur').where({ load_id, company_code: 'S004' })
      .and({ rate_type: 'EURX' })).then(() => db.run(INSERT.into('jod.core.PeopleCreatorGroupsEur').entries({
      load_id, company_code: 'S004', document_kind: 'PO', classification: 'TECHNICAL', creator_id: 'TECH01',
      rate_type: 'EURX', amount: '1', documents: 1, lines: 1, lines_without_rate: 0, basis: 'exact', label: '',
      ruleset: 'creator-classification-v1',
    }))),
    // A line whose total is missing.
    (load_id) => db.run(DELETE.from('jod.core.PeopleGroupsEur').where({ load_id, company_code: 'S003' })),
  ]) {
    await publish({ damage });
    const held = await inEur('bob');
    assert.deepEqual([held.status, held.body.error.code], [424, 'EurHeldBack']);
    assert.equal((await call('bob', 'people/Groups?companies=all')).status, 200);
  }
  await setSetting(db, 'root', 'people.show_creator', 'false');
});
