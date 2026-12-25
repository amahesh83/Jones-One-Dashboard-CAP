// `overview` and `pair` of the intercompany report: who sees which book, amounts as text, one version, a tie with the
// stored rows, and the audit row. The made-up case of parity/intercompany.
import assert from 'node:assert/strict';
import test, { after } from 'node:test';
import cds from '@sap/cds';
import { calculate } from '../parity/intercompany/calculate.js';
import { readCase } from '../parity/intercompany/read.js';
import { storeIntercompany } from '../srv/core-intercompany.ts';
import { replaceList } from '../srv/intercompany-account-list.ts';
import { intercompanyTotals, publishIntercompany, stageIntercompany } from '../srv/intercompany-publish.ts';
import { grant, startServer } from './server.js';

const viewer = { roles: ['DASH_Viewer'] };
const { db, call, stop } = await startServer({ both: viewer, one: viewer, other: viewer, outsider: viewer });
after(stop);
const { SELECT, INSERT, UPDATE } = cds.ql;
const load_id = 'made-up-load';

await db.run(INSERT.into('jod.raw.Loads').entries({ load_id, source: 'synthetic', client: '300', loaded_at: new Date().toISOString() }));
await db.run(INSERT.into('jod.raw.TCURX').entries(
  { load_id, source: 'synthetic', CURRKEY: 'JPY', CURRDEC: 0 }, { load_id, source: 'synthetic', CURRKEY: 'BHD', CURRDEC: 3 }));
const calculated = calculate(readCase().input);
await storeIntercompany(db, load_id, calculated, null);
const staged = await stageIntercompany(db, load_id, intercompanyTotals(calculated.lines.map((line) => ({ ...line, company_code: line.company }))));
assert.equal(staged.problem, '');
await publishIntercompany(db, staged.version);
await grant(db, 'both', 'ZA01', 'ZB01', 'ZC01');
await grant(db, 'one', 'ZA01');
await grant(db, 'other', 'ZB01');
await grant(db, 'outsider', 'QQ01');

const act = (user, action, data) => call(user, `intercompany/${action}`, {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(data),
});
const overview = async (user, data = {}) => (await act(user, 'overview', { companies: 'all', ...data })).body;
const pairOf = async (user, seller, buyer) => (await act(user, 'pair', { seller, buyer })).body;
const of = (rows, seller, buyer, currency, state = 'CONFIRMED') =>
  rows.find((row) => row.seller === seller && row.buyer === buyer && row.currency === currency && row.state === state);
const amounts = (row) => [row.access, row.bought, row.sold, row.difference, row.outcome, row.paid];

test('with both companies every pair is there with its comparison, amounts as text in the currency\'s places', async () => {
  const body = await overview('both');
  assert.deepEqual([body.state, body.version, body.account_list_changed], ['READY', staged.version, false]);
  // Every stored pair, and the one of a loan only, which is not compared and so not stored.
  assert.equal(body.pairs.length, calculated.pairs.length + 1);
  const loan = of(body.pairs, 'ZB01', 'ZA01', 'CHF');
  assert.deepEqual([loan.compared, ...amounts(loan)], [false, 'BOTH', null, null, null, null, null]);
  assert.equal(of(body.pairs, 'ZB01', 'ZA01', 'EUR').compared, true);
  assert.equal(body.account_groups_set, false);
  assert.deepEqual(amounts(of(body.pairs, 'ZB01', 'ZA01', 'EUR')), ['BOTH', '2205.00', '2150.00', '55.00', 'NOT_SETTLED', '1500.00']);
  assert.deepEqual(amounts(of(body.pairs, 'ZB01', 'ZA01', 'JPY')), ['BOTH', null, '5000', null, 'SELLER_ONLY', null]);
  assert.equal(of(body.pairs, 'ZB01', 'ZA01', 'BHD').bought, '12.345');
  assert.equal(of(body.pairs, 'ZB01', 'ZA01', 'EUR').migration_count, 1);
  // The totals are the invoices of the books held, in company currency, and add up to their lines.
  const invoices = calculated.lines.filter((line) => line.figure === 'BOUGHT' || line.figure === 'SOLD');
  for (const all of [true, false]) {
    assert.equal(body.totals.filter((row) => (row.nature === 'ALL') === all).reduce((count, row) => count + row.lines, 0), invoices.length);
  }
  assert.ok(body.totals.every((row) => row.currency === 'EUR' && typeof row.amount === 'string'));
  const points = Object.fromEntries(body.points.map((row) => [row.name, row.lines]));
  assert.deepEqual([points.DIFFERENT_MONTHS, points.MIGRATION_ENTRY], [1, 2]);
});

test('with one company only its own book is told: no other amount, no difference, result or match', async () => {
  const body = await overview('one');
  assert.deepEqual(amounts(of(body.pairs, 'ZB01', 'ZA01', 'EUR')), ['BUYER', '2205.00', null, null, null, '1500.00']);
  assert.deepEqual(amounts(of(body.pairs, 'ZA01', 'ZB01', 'EUR')), ['SELLER', null, '249950.00', null, null, null]);
  assert.ok(body.pairs.every((row) => row.other_state === null && row.outcome_reason === null));
  // The yen sale is in the other company's book alone: nothing says that it exists.
  assert.equal(of(body.pairs, 'ZB01', 'ZA01', 'JPY'), undefined);
  assert.ok(!/250150|2150\.00|DIFFERENT_MONTHS|MIGRATION_ENTRY/.test(JSON.stringify(body)));

  const pair = await pairOf('one', 'ZB01', 'ZA01');
  assert.deepEqual(pair.matches, []);
  assert.ok(pair.blocks.length && pair.blocks.every((block) => block.figure === 'BOUGHT'));
  const seller = await pairOf('other', 'ZB01', 'ZA01');
  assert.deepEqual(amounts(of(seller.pairs, 'ZB01', 'ZA01', 'JPY')), ['SELLER', null, '5000', null, null, null]);
  assert.ok(seller.blocks.every((block) => block.figure === 'SOLD'));
});

test('a pair shows each currency, what each book holds by nature, and how partner documents were found', async () => {
  const body = await pairOf('both', 'ZB01', 'ZA01');
  assert.equal(body.state, 'READY');
  assert.deepEqual([...new Set(body.pairs.map((row) => row.currency))], ['BHD', 'CHF', 'EUR', 'GBP', 'JPY', 'USD']);
  assert.deepEqual(body.held_back.map((row) => row.name), ['ON_ACCOUNT', 'SPECIAL_GL']);
  assert.ok(body.blocks.some((block) => block.nature === 'MIGRATION'));
  assert.ok(body.matches.length && body.matches.every((row) => row.lines > 0));
});

test('nothing is said to a person with neither company, without a version that is live, or for an unknown pair', async () => {
  assert.equal((await act('outsider', 'pair', { seller: 'ZB01', buyer: 'ZA01' })).status, 403);
  assert.equal((await act('outsider', 'overview', { companies: 'all' })).status, 424);
  assert.equal((await act('one', 'overview', { companies: 'ZB01' })).status, 403);
  assert.equal((await act(null, 'overview', { companies: 'all' })).status, 401);
  assert.equal((await act('both', 'overview', { companies: 'all', expected_version: staged.version + 1 })).status, 409);
  assert.equal((await act('both', 'pair', { seller: 'ZA01', buyer: 'ZC01' })).status, 404);
  assert.equal((await act('both', 'pair', { seller: 'ZA01', buyer: 'too long' })).status, 400);
});

test('each answer leaves one audit row with the companies and the version, and no amount', async () => {
  const rows = () => db.run(SELECT.from('jod.audit.Events').where({ action: 'query' }));
  const before = (await rows()).length;
  await overview('one', { expected_version: staged.version });
  const added = (await rows()).slice(before);
  assert.deepEqual(added.map((row) => [row.subject, row.filter]),
    [['IntercompanyService.overview', JSON.stringify({ companies: ['ZA01'], expected_version: staged.version })]]);
});

test('a held back customer line is in the seller\'s book, under the pair in that direction', async () => {
  const held = async (user, seller, buyer) =>
    Object.fromEntries((await pairOf(user, seller, buyer)).held_back.map((row) => [row.name, row.lines]));
  const [sale, purchase] = [await held('both', 'ZA01', 'ZB01'), await held('both', 'ZB01', 'ZA01')];
  const line = (line_no, figure) => ({
    load_id, line_no, company_code: 'ZA01', partner_company: 'ZB01', partner_number: 'ICZB01', side: 'CUSTOMER',
    state: 'CONFIRMED', figure, nature: 'NOT_KNOWN', nature_proposed: false, route: 'DIRECT', document_number: `99000000${line_no % 100}`,
    fiscal_year: '2025', item: '001', currency_code: 'EUR', amount: '5.00', local_currency: 'EUR', local_amount: '5.00',
    month: '2025-04', event_document: '9900000000', posting_date: '2025-04-02',
  });
  await db.run(INSERT.into('jod.core.IntercompanyLines').entries(line(9001, 'ON_ACCOUNT'), line(9002, 'SPECIAL_GL')));
  for (const user of ['both', 'one']) {
    const found = await held(user, 'ZA01', 'ZB01');
    assert.deepEqual([found.ON_ACCOUNT, found.SPECIAL_GL],
      [(sale.ON_ACCOUNT ?? 0) + 1, (sale.SPECIAL_GL ?? 0) + 1], user);
  }
  assert.deepEqual(await held('both', 'ZB01', 'ZA01'), purchase);
  await db.run(cds.ql.DELETE.from('jod.core.IntercompanyLines').where({ load_id, line_no: { in: [9001, 9002] } }));
});

test('points about a partner or an account are counted only for someone who holds every company of the report', async () => {
  await db.run(INSERT.into('jod.core.IntercompanyPoints').entries(
    { load_id, seq: 9001, code: 'UNKNOWN_IC_NUMBER', line_no: null, side: 'SUPPLIER', partner_number: 'ICQQ01' },
    { load_id, seq: 9002, code: 'ACCOUNT_NOT_CONFIRMED', line_no: null, chart: 'CHRT', account: '0000400000' }));
  const names = async (user) => (await overview(user)).points.map((row) => row.name);
  for (const code of ['UNKNOWN_IC_NUMBER', 'ACCOUNT_NOT_CONFIRMED']) {
    assert.ok((await names('both')).includes(code), code);
    assert.ok(!(await names('one')).includes(code), code);
    assert.ok(!(await names('other')).includes(code), code);
  }
  await db.run(cds.ql.DELETE.from('jod.core.IntercompanyPoints').where({ load_id, seq: { in: [9001, 9002] } }));
});

test('access lost while the report is read gives no answer and no audit row', async () => {
  const held = () => db.run(SELECT.from('jod.access.UserCompanies').where({ user_id: 'other' }));
  const answers = () => db.run(SELECT.from('jod.audit.Events').where({ action: 'query' }));
  const before = (await answers()).length;
  let revoked = false;
  let armed = true;
  db.before('READ', 'jod.core.IntercompanyBuilds', async () => {
    if (!armed) return;
    armed = false;
    revoked = true;
    await db.run(cds.ql.DELETE.from('jod.access.UserCompanies').where({ user_id: 'other' }));
  });
  const response = await act('other', 'overview', { companies: 'all' });
  assert.ok(revoked, 'the access was taken away while the answer was being made');
  assert.equal(response.status, 403);
  assert.match(response.body.error.message, /access changed/);
  assert.equal((await answers()).length, before);
  if (!(await held()).length) await grant(db, 'other', 'ZB01');
});

test('a changed account list is told, and a stored total that no longer agrees with its lines shows nothing', async () => {
  await replaceList(db, 'admin', 'chart,account,nature,direction,state\nCHRT,400000,GOODS_SERVICES,,PROPOSED');
  assert.equal((await overview('both')).account_list_changed, true);

  await db.run(UPDATE('jod.core.IntercompanyPairs').set({ bought: '1.00' })
    .where({ load_id, seller: 'ZB01', buyer: 'ZA01', currency_code: 'EUR', state: 'CONFIRMED' }));
  for (const body of [await overview('both'), await pairOf('both', 'ZB01', 'ZA01'), await overview('one')]) {
    assert.deepEqual([body.state, body.version], ['WAITING', staged.version]);
    assert.ok(!body.pairs?.length && !body.totals?.length && !body.blocks?.length);
  }
});
