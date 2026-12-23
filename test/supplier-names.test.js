// Plan step 4.15: supplier display names (LFA1 NAME1) on the two measures that carry a vendor code,
// behind the same names setting as company names (A27e): one test per option.
//   A nobody · B admin only (the default) · C analyst, technical, admin · D everyone
// A name comes from the load's own SAP client only, and a vendor with no name stays empty.
import assert from 'node:assert/strict';
import test, { after } from 'node:test';
import cds from '@sap/cds';
import { loadSynthetic } from '../load/synthetic.ts';
import { buildDpc } from '../srv/core-dpc.ts';
import { publishDpc, stageDpc } from '../srv/dpc-publish.ts';
import { grant, startServer } from './server.js';

const ROLES = ['DASH_Viewer', 'DASH_Analyst', 'DASH_Technical', 'DASH_Admin'];
const users = Object.fromEntries(ROLES.map((role) => [role.slice(5).toLowerCase(),
  { roles: ['DASH_Viewer', role] }]));
const { db, call, stop } = await startServer(users);
after(stop);
for (const user of Object.keys(users)) await grant(db, user, 'S003');

const windows = {
  period: { from: '2025-01-01', through: '2025-01-31' },
  running_total: { from: '2025-01-01', through: '2025-01-31' },
};
const source_counts = [{ company_code: 'S003', chain_rows: 2, document_rows: 8, segment_rows: 16 }];
const load_id = await loadSynthetic(db, 'down-payments');
const built = await buildDpc(db, load_id, { windows, source_counts, fi_controls: [] });
const staged = await stageDpc(db, load_id, { ...built, windows, source_counts });
assert.equal(staged.status, 'checked');
await publishDpc(db, staged.version);

const VENDOR = '0000900002';
const NAME = 'Synthetic Supplier 02';
const chains = (user) => call(user, 'down-payment-chains/Chains?companies=S003');
const exported = async (user) => {
  const { status, bytes } = await call(user, "down-payment-chains/exportChains(companies='S003',format='csv',expected_version=1)?$format=json");
  assert.equal(status, 200, user);
  return bytes.toString('utf8');
};

// The A27e options, as the roles each one lets see names.
const OPTIONS = {
  A: [],
  B: ['DASH_Admin'],
  C: ['DASH_Analyst', 'DASH_Technical', 'DASH_Admin'],
  D: ['DASH_Viewer', 'DASH_Analyst', 'DASH_Technical', 'DASH_Admin'],
};
const seesNames = { A: [], B: ['admin'], C: ['analyst', 'technical', 'admin'], D: ['viewer', 'analyst', 'technical', 'admin'] };

for (const [option, roles] of Object.entries(OPTIONS)) {
  test(`option ${option}: supplier names on the screen read and in the export only for ${seesNames[option].join(', ') || 'nobody'}`, async () => {
    cds.env.jod = { ...cds.env.jod, names_roles: roles };
    try {
      for (const user of Object.keys(users)) {
        const shown = seesNames[option].includes(user);
        const read = await chains(user);
        assert.equal(read.status, 200, user);
        assert.ok(read.body.value.length > 0 && read.body.value.every((row) => row.vendor_code === VENDOR), user);
        assert.ok(read.body.value.every((row) => ('vendor_name' in row) === shown), `${user} read`);
        if (shown) assert.ok(read.body.value.every((row) => row.vendor_name === NAME), user);
        else assert.ok(!JSON.stringify(read.body).includes(NAME), `${user} read has no supplier name`);

        const file = await exported(user);
        assert.equal(file.includes('vendor_name'), shown, `${user} export header`);
        assert.equal(file.includes(NAME), shown, `${user} export cell`);
        assert.ok(file.includes(VENDOR), `${user} still has the vendor code`);
      }
    } finally {
      delete cds.env.jod.names_roles;
    }
  });
}

test('the default is option B: admin only, with no setting made', async () => {
  assert.equal(cds.env.jod?.names_roles, undefined);
  for (const user of Object.keys(users)) {
    const read = await chains(user);
    assert.equal('vendor_name' in read.body.value[0], user === 'admin', user);
  }
});

test('a role that may not see names cannot find, filter or sort by a supplier name', async () => {
  // A search is answered, but it does not look in names: the empty answer and its count say nothing about them.
  const search = `down-payment-chains/Chains?companies=S003&$search=${NAME}&$count=true`;
  const unseen = await call('viewer', search);
  assert.equal(unseen.status, 200);
  assert.deepEqual(unseen.body.value, []);
  assert.equal(unseen.body['@odata.count'], 0);
  // The same search finds the rows for a role that sees names, so the empty answer means something.
  const seen = await call('admin', search);
  assert.equal(seen.status, 200);
  assert.ok(seen.body['@odata.count'] > 0 && seen.body.value.every((row) => row.vendor_name === NAME));
  for (const query of [`$filter=vendor_name eq '${NAME}'`, '$orderby=vendor_name', '$select=chain_id,vendor_name',
    '$apply=groupby((vendor_name))']) {
    assert.equal((await call('viewer', `down-payment-chains/Chains?companies=S003&${query}`)).status, 403, query);
  }
  assert.equal((await call('admin', `down-payment-chains/Chains?companies=S003&$filter=vendor_name eq '${NAME}'`)).status, 200);
});

test('a supplier name comes from the load\'s own SAP client only', async () => {
  await db.run(cds.ql.INSERT.into('jod.raw.LFA1').entries({
    load_id, source: 'synthetic', MANDT: '100', LIFNR: VENDOR, NAME1: 'Another Client Supplier',
  }));
  const read = await chains('admin');
  assert.ok(read.body.value.every((row) => row.vendor_name === NAME));
  assert.ok(!(await exported('admin')).includes('Another Client Supplier'));
});

test('a vendor with no name row keeps its code and shows no name, even to an admin', async () => {
  await db.run(cds.ql.DELETE.from('jod.raw.LFA1').where({ load_id, MANDT: '300', LIFNR: VENDOR }));
  const read = await chains('admin');
  assert.equal(read.status, 200);
  assert.ok(read.body.value.length > 0);
  assert.ok(read.body.value.every((row) => row.vendor_code === VENDOR && row.vendor_name === null));
  assert.ok(!(await exported('admin')).includes(NAME));
});
