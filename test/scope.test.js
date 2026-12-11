// Company scope: one negative test per read path. The synthetic load has 4 lines in S001, 1 in S002.
import assert from 'node:assert/strict';
import test, { after } from 'node:test';
import cds from '@sap/cds';
import { loadSynthetic } from '../load/synthetic.ts';
import { buildInvoiced } from '../srv/core-invoiced.ts';
import { startServer } from './server.js';

const viewer = { roles: ['DASH_Viewer'] };
const { db, call, stop } = await startServer({ alice: viewer, bob: viewer, carol: viewer, guest: { roles: [] } });
after(stop);
const { INSERT, DELETE } = cds.ql;

const load_id = await loadSynthetic(db, 'invoiced');
await buildInvoiced(db, load_id);
const now = new Date().toISOString();
await db.run(INSERT.into('jod.mart.Versions')
  .entries({ measure: 'invoiced', version: 1, load_id, status: 'checked', problem: '', staged_at: now }));
await db.run(INSERT.into('jod.mart.ControlTotals').entries(['S001', 'S002'].map((company_code) =>
  ({ measure: 'invoiced', version: 1, company_code, period: '2026-01', basis: 'LOCAL', currency: 'JPY', lines: 1, total: 0 }))));
await db.run(INSERT.into('jod.mart.Active').entries({ measure: 'invoiced', version: 1, changed_at: now }));
const grant = (user_id, company_code) => db.run(INSERT.into('jod.access.UserCompanies').entries({ user_id, company_code }));
await grant('alice', 'S001');
await grant('bob', 'S001');
await grant('bob', 'S002');

const get = (user, path) => call(user, `invoiced/${path}`);
const other = "Lines(version=1,company_code='S002',document_key='FI-2026-1900000002',line_key='001')";
const companies = (body) => body.value.map((row) => row.company_code);

// Each read path: what the answer says for someone with S001 only, and for someone with both.
const paths = {
  list: ['Lines?companies=all', (b) => companies(b).sort().join(), 'S001,S001,S001,S001', 'S001,S001,S001,S001,S002'],
  $count: ['Lines/$count?companies=all', (b) => Number(b), 4, 5],
  '$count=true': ['Lines?companies=all&$count=true&$top=1', (b) => b['@odata.count'], 4, 5],
  'a filter with or': ["Lines/$count?companies=all&$filter=company_code eq 'S002' or net_document ne null", (b) => Number(b), 4, 5],
  'a filter for the other company': ["Lines?companies=all&$filter=company_code eq 'S002'", (b) => companies(b).length, 0, 1],
  $search: ['Lines?companies=all&$search=S002', (b) => companies(b).length, 0, 1],
  '$apply groupby': ['Lines?companies=all&$apply=groupby((company_code),aggregate($count as n))',
    (b) => b.value.map((r) => `${r.company_code}:${r.n}`).join(), 'S001:4', 'S001:4,S002:1'],
  '$apply aggregate': ['Lines?companies=all&$apply=aggregate($count as n)', (b) => b.value[0].n, 4, 5],
  '$apply filter': ["Lines?companies=all&$apply=filter(company_code eq 'S002')/groupby((company_code))", (b) => b.value.length, 0, 1],
  '$apply nested': ['Lines?companies=all&$apply=groupby((company_code))/aggregate($count as n)', (b) => b.value[0].n, 1, 2],
};

for (const [name, [path, answer, own, both]] of Object.entries(paths)) {
  test(`${name} stays inside the caller's companies`, async () => {
    for (const [user, expected] of [['alice', own], ['bob', both]]) {
      const { status, body } = await get(user, path);
      assert.equal(status, 200, `${user} ${JSON.stringify(body)}`);
      assert.equal(answer(body), expected, user);
    }
  });
}

test('a single row of another company is not found', async () => {
  assert.equal((await get('alice', `${other}?companies=all`)).status, 404);
  assert.equal((await get('alice', `${other}/net_document?companies=all`)).status, 404);
  assert.equal((await get('bob', `${other}?companies=all`)).status, 200);
});

test('$batch is scoped like any other read', async () => {
  const { status, body } = await call('alice', 'invoiced/$batch', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ requests: [
      { id: '1', method: 'GET', url: 'Lines?companies=all' },
      { id: '2', method: 'GET', url: 'Lines?companies=S002' },
    ] }),
  });
  assert.equal(status, 200);
  const [own, refused] = body.responses.sort((a, b) => a.id.localeCompare(b.id));
  assert.deepEqual([own.status, companies(own.body)], [200, ['S001', 'S001', 'S001', 'S001']]);
  assert.equal(refused.status, 403);
});

test('there is nothing to expand into', async () => {
  assert.equal((await get('alice', 'Lines?companies=all&$expand=version')).status, 400);
});

test('there is no default scope: companies are named, and all only by asking for it', async () => {
  for (const path of ['Lines', 'Lines/$count', 'Lines?$apply=aggregate($count as n)', other, 'Lines?companies=']) {
    assert.equal((await get('bob', path)).status, 400, path);
  }
  assert.deepEqual(companies((await get('bob', 'Lines?companies=S002')).body), ['S002']);
  assert.equal(Number((await get('bob', 'Lines/$count?companies=S001,S002')).body), 5);
});

test('a code repeated in the list counts once; a repeated parameter is refused', async () => {
  assert.equal(Number((await get('bob', 'Lines/$count?companies=S001,S001')).body), 4);
  assert.equal((await get('bob', 'Lines?companies=S001,S001')).body.value.length, 4);
  for (const query of ['companies=S001&companies=S002', 'companies=S001&companies=S001', 'companies=all&companies=all']) {
    assert.equal((await get('bob', `Lines?${query}`)).status, 400, query);
    assert.equal((await get('bob', `Lines/$count?${query}`)).status, 400, query);
  }
});

test('asking for a company without access is refused, not trimmed', async () => {
  for (const choice of ['S002', 'S001,S002', 'ALL', '*']) {
    assert.equal((await get('alice', `Lines?companies=${choice}`)).status, 403, choice);
  }
});

test('no companies, no role or no sign-in means no rows', async () => {
  assert.equal((await get('carol', 'Lines?companies=all')).status, 403);
  assert.equal((await get('guest', 'Lines?companies=all')).status, 403);
  assert.equal((await get(null, 'Lines?companies=all')).status, 401);
});

test("the picker lists only the caller's companies, without names", async () => {
  const listed = async (user) => (await call(user, 'companies/myCompanies()')).body.value;
  assert.deepEqual(await listed('alice'), [{ code: 'S001', name: null }]);
  assert.deepEqual((await listed('bob')).map((c) => c.code), ['S001', 'S002']);
  assert.equal((await call('carol', 'companies/myCompanies()')).status, 403);
  assert.equal((await call('guest', 'companies/myCompanies()')).status, 403);
  assert.equal((await call(null, 'companies/myCompanies()')).status, 401);
});

test('lines cannot be written', async () => {
  const { status } = await call('bob', 'invoiced/Lines', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}',
  });
  assert.equal(status, 405);
});

test('removing access takes effect on the next read', async () => {
  await db.run(DELETE.from('jod.access.UserCompanies').where({ user_id: 'bob', company_code: 'S002' }));
  assert.equal(Number((await get('bob', 'Lines/$count?companies=all')).body), 4);
  assert.equal((await get('bob', 'Lines?companies=S002')).status, 403);
});
