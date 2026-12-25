// Supplier invoice ageing in group currency EUR (decisions 37 and 38): every open item at the rate of the key date, added
// into the age groups. Made-up companies, items and rates only.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test, { after } from 'node:test';
import cds from '@sap/cds';
import { buildPayablesAgeingFromLoad } from '../srv/core-payables-ageing.ts';
import { publishPayablesAgeing, stagePayablesAgeingFromSource } from '../srv/payables-ageing-publish.ts';
import { grant, startServer } from './server.js';

const viewer = { roles: ['DASH_Viewer'] };
const { db, call, stop } = await startServer({
  alice: viewer, bob: viewer, root: { roles: ['DASH_Viewer', 'DASH_Admin'] },
});
after(stop);
const { SELECT, INSERT, UPDATE, DELETE } = cds.ql;
await grant(db, 'alice', 'S001');
await grant(db, 'bob', 'S001', 'S002', 'S004', 'S005', 'S006');

const gdatu = (day) => String(99_999_999 - Number(day));
// The key date is 30 June: the rates of 1 June are used, not the older ones of the posting date and not the later ones.
// There is no M rate for USD.
const RATES = [
  ['EURX', 'USD', '20250101', '5'], ['EURX', 'USD', '20250601', '0.9'], ['EURX', 'USD', '20250701', '7'],
  ['EURX', 'GBP', '20250601', '1.2'], ['M', 'GBP', '20250601', '1.25'],
  ['P', 'USD', '20250601', '0.95'], ['P', 'GBP', '20250601', '1.3'],
];
const item = (BUKRS, BELNR, WAERS, WRBTR, DMBTR, more = {}) => ({ BUKRS, BELNR, WAERS, WRBTR, DMBTR, SHKZG: 'H', ...more });
// S001 keeps its books in EUR, the others in GBP. S002 also owes in USD, a third currency. S004 owes and is owed the
// same. All S005 has is an item of zero.
const ITEMS = [
  item('S001', '1900000001', 'USD', '200.00', '90.00'), item('S001', '1900000002', 'EUR', '10.00', '10.00'),
  item('S002', '1900000003', 'USD', '100.00', '80.00'), item('S002', '1900000004', 'GBP', '50.00', '50.00'),
  item('S004', '1900000005', 'GBP', '40.00', '40.00'),
  item('S004', '1900000006', 'GBP', '40.00', '40.00', { SHKZG: 'S' }),
  item('S005', '1900000007', 'GBP', '0.00', '0.00'),
];
const COMPANIES = [['S001', 'EUR'], ['S002', 'GBP'], ['S004', 'GBP'], ['S005', 'GBP'], ['S006', 'GBP']];

async function publish({ rates = true, items = ITEMS, damage } = {}) {
  const load_id = randomUUID();
  const at = { load_id, source: 'qas-extract', MANDT: '300' };
  const now = new Date().toISOString();
  await db.run(INSERT.into('jod.raw.Loads').entries({ load_id, source: at.source, client: at.MANDT, loaded_at: now }));
  await db.run(INSERT.into('jod.load.LoadHeader').entries({
    load_id, year: '2025', client: at.MANDT, source: at.source, plan: 'test', started_at: now, state: 'complete',
  }));
  await db.run(INSERT.into('jod.load.LoadLog').entries({
    load_id, table_name: 'TCURX', started_at: now, finished_at: now, seconds: 0, slices: 1, retries: 0,
    source_rows: 1, loaded_rows: 1, trimmed_rows: 0, status: 'ok', note: 'test', complete: true,
  }));
  await db.run(INSERT.into('jod.raw.TCURX').entries({ load_id, source: at.source, CURRKEY: 'JPY', CURRDEC: 0 }));
  await db.run(INSERT.into('jod.raw.T001').entries(COMPANIES.map(([BUKRS, WAERS]) => ({
    ...at, BUKRS, WAERS, BUTXT: `Company ${BUKRS}`, PERIV: '',
  }))));
  await db.run(INSERT.into('jod.raw.BKPF').entries(items.map(({ BUKRS, BELNR }) => ({
    ...at, BUKRS, BELNR, GJAHR: '2025', BLART: 'KR', BUDAT: '20250115', WAERS: 'EUR', AWTYP: '', AWKEY: '', STBLG: '',
  }))));
  await db.run(INSERT.into('jod.raw.BSIK').entries(items.map((row) => ({
    ...at, GJAHR: '2025', BUZEI: '001', LIFNR: 'V0001', UMSKZ: '', AUGDT: '', AUGBL: '', BSCHL: '31', WMWST: '0.00',
    MWSTS: '0.00', EBELN: '', EBELP: '', MWSKZ: '', REBZG: '', WSKTO: '0.00', ...row,
  }))));
  if (rates) {
    await db.run(INSERT.into('jod.raw.TCURR').entries(RATES.map(([KURST, FCURR, day, UKURS]) => ({
      ...at, KURST, FCURR, TCURR: 'EUR', GDATU: gdatu(day), UKURS, FFACT: 1, TFACT: 1,
    }))));
  }
  const built = await buildPayablesAgeingFromLoad(db, load_id, {
    settings: { age_basis: 'posting_date' }, as_of: '2025-06-30',
  });
  if (damage) await damage(load_id);
  const controls = built.coverage.map(({ company_code, basis, currency, open_rows }) => ({
    company_code, basis, currency, lines: open_rows,
    total: built.groups.filter((group) => group.company_code === company_code && group.basis === basis &&
      group.currency === currency).reduce((sum, group) => sum + Number(group.total_text), 0).toFixed(2),
  }));
  const staged = await stagePayablesAgeingFromSource(db, load_id, controls);
  assert.deepEqual([staged.status, staged.problem], ['checked', '']);
  await publishPayablesAgeing(db, staged.version);
  return { version: staged.version, load_id };
}

const totals = (user, more = '') => call(user, `payables-ageing/totalsEur(companies='all'${more})`);
const cells = (rows) => rows.map((row) => [row.company_code, row.state, row.total ?? null, row.lines, row.lines_without_rate]);
const set = (value) => call('root', 'settings/set', {
  method: 'POST', headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ name: 'currency.eur_rate_type', value: JSON.stringify(value) }),
});
const states = (version) => db.run(SELECT.from('jod.mart.EurStatus').where({ measure: 'payables-ageing', version }))
  .then((rows) => rows.map((row) => `${row.rate_type} ${row.state}`).sort());
const groupsEur = async (user) => (await call(user,
  'payables-ageing/GroupsEur?companies=all&$orderby=company_code,bucket')).body.value;
const documentGroups = async (user) => (await call(user,
  'payables-ageing/Groups?companies=all&$orderby=company_code,basis,currency,bucket')).body.value;

test('a version built from a load without rates shows no EUR figure, and the other currencies as before', async () => {
  const { version } = await publish({ rates: false });
  assert.deepEqual(await states(version), []);
  const answer = await totals('bob');
  assert.deepEqual([answer.status, answer.body.error.code], [424, 'EurNotAvailable']);
  assert.equal((await call('bob', 'payables-ageing/GroupsEur?companies=all')).status, 424);
  assert.equal((await documentGroups('bob')).length, 8);
});

test('each item is converted at the key date into its age group, a third currency from that currency', async () => {
  const plain = await publish({ rates: false });
  const before = await documentGroups('bob');
  const { version, load_id } = await publish();
  assert.notEqual(version, plain.version);
  assert.deepEqual(await states(version), ['EURX ready', 'M incomplete', 'P ready']);
  const strip = (rows) => rows.map((row) => ({ ...row, version: undefined }));
  assert.deepEqual(strip(await documentGroups('bob')), strip(before), 'document and company currency do not change');
  assert.deepEqual((await groupsEur('bob')).map((row) => [row.company_code, row.bucket, Number(row.amount_eur),
    row.line_count, row.lines_without_rate, row.eur_status, row.rate_type, row.currency, row.as_of]), [
    // Books in EUR: the books amounts, not the USD one. Elsewhere 100 USD at 0.9 and 50 GBP at 1.2.
    ['S001', '91+', 100, 2, 0, 'ready', 'EURX', 'EUR', '2025-06-30'],
    ['S002', '91+', 150, 2, 0, 'ready', 'EURX', 'EUR', '2025-06-30'],
    ['S004', '91+', 0, 2, 0, 'ready', 'EURX', 'EUR', '2025-06-30'],
  ]);
  const stored = await db.run(SELECT.from('jod.core.PayablesAgeEurLines').where({ load_id }));
  assert.doesNotMatch(JSON.stringify(stored), /19000000|V0001/, 'no document or vendor number is stored');
});

test('the totals hold a company that adds up to zero and one with nothing but zeros as 0.00', async () => {
  const { body } = await totals('bob');
  assert.deepEqual(cells(body.totals), [['S001', 'ready', '100.00', 2, 0], ['S002', 'ready', '150.00', 2, 0],
    ['S004', 'ready', '0.00', 2, 0], ['S005', 'ready', '0.00', 0, 0], ['', 'ready', '250.00', 6, 0]]);
  const { eur } = body;
  assert.deepEqual(cells(eur.companies), cells(body.totals.slice(0, -1)), 'a company with nothing open is 0.00 there too');
  assert.deepEqual([eur.rate_type, eur.date_rule, eur.state, eur.total, eur.lines_without_rate, eur.oldest_rate, eur.not_converted],
    ['EURX', 'rate at key date', 'ready', '250.00', 0, '2025-06-01', []]);
});

test('the reader has their own companies only', async () => {
  assert.deepEqual(cells((await totals('alice')).body.totals),
    [['S001', 'ready', '100.00', 2, 0], ['', 'ready', '100.00', 2, 0]]);
  assert.deepEqual((await groupsEur('alice')).map((row) => row.company_code), ['S001']);
});

test('each rate type gives its own figures, and an item without a rate is missing, never zero', async () => {
  assert.equal((await set('M')).status, 204);
  const stale = await totals('bob', ",expected_rate_type='EURX'");
  assert.deepEqual([stale.status, stale.body.error.code], [409, 'RateTypeChanged']);
  const m = (await totals('bob')).body;
  assert.deepEqual(cells(m.totals), [['S001', 'ready', '100.00', 2, 0], ['S002', 'incomplete', '62.50', 2, 1],
    ['S004', 'ready', '0.00', 2, 0], ['S005', 'ready', '0.00', 0, 0], ['', 'incomplete', '162.50', 6, 1]]);
  assert.deepEqual(m.eur.not_converted.map((row) => [row.company_code, row.currency, row.lines, row.reason]),
    [['S002', 'USD', 1, 'no_rate'], ['', 'USD', 1, 'no_rate']]);
  assert.equal((await set('P')).status, 204);
  assert.deepEqual(cells((await totals('bob')).body.totals).map((row) => row[2]),
    ['100.00', '160.00', '0.00', '0.00', '260.00']);
  assert.deepEqual((await groupsEur('bob')).map((row) => [row.rate_type, Number(row.amount_eur)]),
    [['P', 100], ['P', 160], ['P', 0]]);
  assert.equal((await set('EURX')).status, 204);
});

test('a group that is not the sum of its items holds EUR back, and the other currencies are still published', async () => {
  const { version } = await publish({ damage: (load_id) => db.run(UPDATE('jod.core.PayablesAgeGroupsEur')
    .set({ amount: '151.00' }).where({ load_id, company_code: 'S002', rate_type: 'EURX' })) });
  assert.deepEqual(await states(version), ['EURX failed', 'M incomplete', 'P ready']);
  const answer = await totals('bob');
  assert.deepEqual([answer.status, answer.body.error.code], [424, 'EurHeldBack']);
  assert.equal((await documentGroups('bob')).length, 8);
});

test('an item lost on the way to EUR holds EUR back, although the EUR groups agree with the EUR lines', async () => {
  // The first item of S001 is dropped, and the EUR group is that of what is left: only the report's groups show it.
  const { version } = await publish({ damage: async (load_id) => {
    await db.run(DELETE.from('jod.core.PayablesAgeEurLines').where({ load_id, company_code: 'S001', amount_local: 90 }));
    await db.run(UPDATE('jod.core.PayablesAgeGroupsEur').set({ amount: '10.00', line_count: 1 })
      .where({ load_id, company_code: 'S001' }));
  } });
  assert.deepEqual(await states(version), ['EURX failed', 'M failed', 'P failed']);
  const answer = await totals('bob');
  assert.deepEqual([answer.status, answer.body.error.code], [424, 'EurHeldBack']);
  assert.equal((await documentGroups('bob')).length, 8);
});

test('an amount too long in EUR has no rate, and cannot stop the other currencies', async () => {
  // 900,000,000,000,000 GBP at 1.2 has 16 digits before the point.
  const { version } = await publish({ items: [...ITEMS,
    item('S006', '1900000008', 'GBP', '900000000000000.00', '900000000000000.00')] });
  assert.deepEqual(await states(version), ['EURX incomplete', 'M incomplete', 'P incomplete']);
  const { body } = await totals('bob');
  assert.deepEqual(cells(body.totals).filter((row) => row[0] === 'S006'), [['S006', 'none', null, 1, 1]]);
  assert.equal(body.totals.at(-1).total, '250.00');
  assert.equal((await documentGroups('bob')).filter((row) => row.company_code === 'S006').length, 2);
});
