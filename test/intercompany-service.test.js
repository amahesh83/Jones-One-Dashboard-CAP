// `overview`, `pair`, `lines` and `document` of the intercompany report: who sees which book, amounts as text, one
// version, a tie with the stored rows, pages, and the audit row. The made-up case of parity/intercompany.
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
const admin = { roles: ['DASH_Viewer', 'DASH_Admin'] };
const { db, call, stop } = await startServer({ both: viewer, one: viewer, other: viewer, outsider: viewer, boss: admin });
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
await grant(db, 'boss', 'ZA01', 'ZB01', 'ZC01');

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
  assert.deepEqual(body.held_back.map((row) => row.figure), ['ON_ACCOUNT', 'SPECIAL_GL']);
  assert.ok(body.held_back.every((row) => row.currency && row.state && row.lines > 0));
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

const figure = { seller: 'ZB01', buyer: 'ZA01', currency: 'EUR', state: 'CONFIRMED', figure: 'BOUGHT', nature: 'GOODS_SERVICES' };
const linesOf = async (user, data = {}) => (await act(user, 'lines', { ...figure, ...data })).body;

test('a figure opens exactly its own lines, page by page, and they add up to it', async () => {
  const pairs = (await pairOf('both', 'ZB01', 'ZA01')).pairs;
  const body = await linesOf('both');
  assert.deepEqual([body.state, body.total, body.next_marker], ['READY', of(pairs, 'ZB01', 'ZA01', 'EUR').bought, '']);
  assert.equal(body.rows.length, body.total_lines);
  assert.ok(body.rows.every((row) => row.company_code === 'ZA01' && row.figure === 'BOUGHT' && row.nature === 'GOODS_SERVICES'));
  const cents = (rows) => rows.reduce((total, row) => total + Math.round(Number(row.amount) * 100), 0);
  assert.equal(cents(body.rows), Math.round(Number(body.total) * 100));
  assert.ok(body.rows.every((row) => row.accounts.length && !('reference_text' in row) && !('header_text' in row)));
  assert.ok((await linesOf('boss')).rows.some((row) => row.reference_text));

  // Pages of one size hold every line once, in one order.
  const all = (await linesOf('both', { nature: null, top: 100 })).rows.map((row) => row.line_no);
  assert.equal(new Set(all).size, all.length);
  assert.equal((await act('both', 'lines', { ...figure, top: 10 })).status, 400);
  assert.equal((await act('both', 'lines', { ...figure, marker: '999999' })).status, 400);
  const next = await linesOf('both', { nature: null, marker: String(all[0]) });
  assert.deepEqual(next.rows.map((row) => row.line_no), all.slice(1, 26));
});

test('a pair with no invoice to compare and the held back lines open too', async () => {
  const loan = await linesOf('both', { currency: 'CHF', nature: 'LOAN' });
  assert.deepEqual([loan.state, loan.total_lines > 0], ['READY', true]);
  const held = await linesOf('both', { figure: 'SPECIAL_GL', nature: null });
  assert.ok(held.rows.length && held.rows.every((row) => row.figure === 'SPECIAL_GL'));
});

test('each row of a pair\'s blocks opens exactly its own lines', async () => {
  const { blocks } = await pairOf('both', 'ZB01', 'ZA01');
  for (const block of blocks) {
    const body = await linesOf('both', { currency: block.currency, state: block.state, figure: block.figure, nature: block.nature,
      reason: block.reason, direction: block.direction, top: 100 });
    assert.deepEqual([body.total, body.total_lines], [block.amount, block.lines], `${block.figure} ${block.nature}`);
  }
});

test('the lines of a book a person does not hold are refused, and one book alone names no partner document', async () => {
  const refused = await act('one', 'lines', { ...figure, figure: 'SOLD' });
  assert.deepEqual([refused.status, refused.body.error.message], [403, 'You do not have access to this company']);
  assert.equal((await act('other', 'lines', figure)).status, 403);
  const own = await linesOf('one');
  assert.ok(own.rows.length && own.rows.every((row) => row.match_label === null && row.cross_company_number === null));
  const one = (await act('one', 'document', { ...figure, line_no: own.rows[0].line_no })).body;
  assert.deepEqual([one.partner_book, one.partner_lines], [false, []]);
  assert.ok([...one.lines, ...one.chain].every((row) => row.company_code === 'ZA01'));
});

test('a document opens only from a figure that holds its line, with the partner side beside it', async () => {
  const { rows } = await linesOf('both');
  const matched = rows.find((row) => ['CROSS_COMPANY_NUMBER', 'REFERENCE', 'SAME_AMOUNT'].includes(row.match_label));
  const body = (await act('both', 'document', { ...figure, line_no: matched.line_no })).body;
  assert.equal(body.partner_book, true);
  assert.ok(body.lines.some((row) => row.line_no === matched.line_no));
  assert.ok(body.partner_lines.length && body.partner_lines.every((row) => row.company_code === 'ZB01'));
  const elsewhere = (await linesOf('both', { figure: 'SOLD' })).rows[0].line_no;
  for (const line_no of [elsewhere, 999999]) {
    const answer = await act('both', 'document', { ...figure, line_no });
    assert.deepEqual([answer.status, answer.body.error.message], [404, 'No such line in this figure']);
  }
  const events = await db.run(SELECT.from('jod.audit.Events').where({ subject: 'IntercompanyService.document' }));
  assert.ok(events.length && events.every((row) => row.filter.includes('"filters":["currency","state","figure","nature"]')));
  assert.ok(events.every((row) => !row.filter.includes(matched.document_number)));
});

test('a changed account list is told, and a stored total that no longer agrees with its lines shows nothing', async () => {
  await replaceList(db, 'admin', 'chart,account,nature,direction,state\nCHRT,400000,GOODS_SERVICES,,PROPOSED');
  assert.equal((await overview('both')).account_list_changed, true);

  await db.run(UPDATE('jod.core.IntercompanyPairs').set({ bought: '1.00' })
    .where({ load_id, seller: 'ZB01', buyer: 'ZA01', currency_code: 'EUR', state: 'CONFIRMED' }));
  for (const body of [await overview('both'), await pairOf('both', 'ZB01', 'ZA01'), await overview('one'), await linesOf('both')]) {
    assert.deepEqual([body.state, body.version], ['WAITING', staged.version]);
    assert.ok(!body.pairs?.length && !body.totals?.length && !body.blocks?.length && !body.rows?.length);
  }
});
