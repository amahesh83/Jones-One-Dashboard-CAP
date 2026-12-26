// `overview`, `pair`, `lines` and `document` of the intercompany report: who sees which book, amounts as text, one
// version, a tie with the stored rows, pages, and the audit row. The made-up case of parity/intercompany.
import assert from 'node:assert/strict';
import test, { after } from 'node:test';
import cds from '@sap/cds';
import { calculate } from '../parity/intercompany/calculate.js';
import { readCase } from '../parity/intercompany/read.js';
import { storeIntercompany } from '../srv/core-intercompany.ts';
import { replaceList } from '../srv/intercompany-account-list.ts';
import { migrationListVersion } from '../srv/intercompany-list-store.ts';
import { replacePartnerList } from '../srv/intercompany-partner-list.ts';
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

test('a figure of more than one page is walked by its marker, and every line comes once', async () => {
  const numbers = Array.from({ length: 60 }, (_, at) => 9100 + at);
  await db.run(INSERT.into('jod.core.IntercompanyLines').entries(numbers.map((line_no) => ({
    load_id, line_no, company_code: 'ZA01', partner_company: 'ZB01', partner_number: 'ICZB01', side: 'SUPPLIER',
    state: 'CONFIRMED', figure: 'SPECIAL_GL', nature: 'NOT_KNOWN', nature_proposed: false, route: 'DIRECT',
    document_number: `990000${line_no}`, fiscal_year: '2025', item: '001', currency_code: 'EUR', amount: '1.00',
    local_currency: 'EUR', local_amount: '1.00', month: '2025-04', event_document: '9900000000', posting_date: '2025-04-02',
  }))));
  const seen = [];
  let marker = '';
  let pages = 0;
  let total_lines = 0;
  do {
    const body = await linesOf('both', { figure: 'SPECIAL_GL', nature: null, ...(marker ? { marker } : {}) });
    seen.push(...body.rows.map((row) => row.line_no));
    ({ next_marker: marker, total_lines } = body);
    pages += 1;
  } while (marker && pages < 10);
  assert.ok(total_lines > 60 && pages >= 3);
  assert.equal(seen.length, total_lines);
  assert.equal(new Set(seen).size, total_lines);
  assert.ok(numbers.every((number) => seen.includes(number)));
  await db.run(cds.ql.DELETE.from('jod.core.IntercompanyLines').where({ load_id, line_no: { in: numbers } }));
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

test('a held back customer line is in the seller\'s book, under the pair in that direction', async () => {
  const held = async (user, seller, buyer) => (await pairOf(user, seller, buyer)).held_back
    .reduce((found, row) => ({ ...found, [row.figure]: (found[row.figure] ?? 0) + row.lines }), {});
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

test('what the group partner list took out is told for the books a person holds, and a changed list is told', async () => {
  const before = await overview('both');
  assert.deepEqual([before.partner_list_changed, before.outside], [false, []]);
  // The first two are in EUR; the third is in pounds and has no rate.
  const item = (company_code, document_number, amount, pounds = false) => ({
    load_id, company_code, document_number, fiscal_year: '2025', item: '001', reason: 'OUTSIDE_BY_LIST', currency_code: 'EUR', amount,
    document_currency: pounds ? 'GBP' : 'EUR', document_amount: amount, eur_eurx: pounds ? null : amount,
    eur_eurx_reason: pounds ? 'no_rate' : null, eur_date: '2025-01-10', eur_date_source: 'translation',
  });
  await db.run(INSERT.into('jod.core.IntercompanyExcluded').entries(
    item('ZA01', '9900000001', '10.50'), item('ZA01', '9900000002', '-0.25'), item('ZB01', '9900000003', '7.00', true)));
  assert.deepEqual((await overview('both')).outside, [{ currency: 'EUR', amount: '17.25', lines: 3 }]);
  assert.deepEqual((await overview('one')).outside, [{ currency: 'EUR', amount: '10.25', lines: 2 }]);

  await replacePartnerList(db, 'admin', 'side,number,company,state\nSUPPLIER,700001,ZA01,CONFIRMED');
  assert.equal((await overview('both')).partner_list_changed, true);
});

// Group currency EUR. The stored amounts are made up: every line at a rate of 1, except the yen sale, which has none.
const eur = { currency_view: 'EUR' };
const cell = (row, name) => row.eur.find((found) => found.name === name).eur;

test('EUR is refused until the version has its figures, and nothing changes without asking for it', async () => {
  const refused = await act('both', 'overview', { companies: 'all', ...eur });
  assert.deepEqual([refused.status, refused.body.error.code], [424, 'EurNotAvailable']);
  const plain = await overview('both');
  assert.ok(!('group_eur' in plain) && !('eur_totals' in plain) && plain.pairs.every((row) => !row.eur?.length));

  const lines = await db.run(SELECT.from('jod.core.IntercompanyLines').where({ load_id }));
  for (const line of lines) {
    const none = line.currency_code === 'JPY';
    await db.run(UPDATE('jod.core.IntercompanyLines').set({
      eur_eurx: none ? null : Number(line.amount).toFixed(2), eur_eurx_reason: none ? 'no_rate' : null,
      eur_date: '2025-01-10', eur_date_source: 'translation',
    }).where({ load_id, line_no: line.line_no }));
  }
  await db.run(INSERT.into('jod.core.EurRatesUsed').entries({
    load_id, measure: 'intercompany', rate_type: 'EURX', currency: 'BHD', rate_date: '2025-01-10', used_type: 'EURX',
    direction: 'wanted', valid_from: '2025-01-01', rate: '2.5', factor_from: '1', factor_to: '1', old: false, factors_differ: false,
  }));
  await db.run(INSERT.into('jod.mart.EurStatus').entries(
    { measure: 'intercompany', version: staged.version, rate_type: 'EURX', state: 'incomplete', reason: 'made up' }));
});

test('in EUR each figure says whether it is complete, and the result stays the one of the document currency', async () => {
  const body = await overview('both', eur);
  assert.deepEqual([body.group_eur.rate_type, body.group_eur.eur_status, body.group_eur.oldest_rate], ['EURX', 'incomplete', '2025-01-01']);
  const euro = of(body.pairs, 'ZB01', 'ZA01', 'EUR');
  assert.deepEqual([cell(euro, 'bought').state, cell(euro, 'bought').total, cell(euro, 'sold').total, euro.eur_difference, euro.outcome],
    ['ready', '2205.00', '2150.00', '55.00', 'NOT_SETTLED']);
  // The amounts in document currency are the same as before.
  assert.deepEqual(amounts(euro), ['BOTH', '2205.00', '2150.00', '55.00', 'NOT_SETTLED', '1500.00']);
  const yen = cell(of(body.pairs, 'ZB01', 'ZA01', 'JPY'), 'sold');
  assert.deepEqual([yen.state, yen.total ?? null, yen.lines_without_rate], ['none', null, 1]);
  assert.deepEqual(yen.not_converted.map((row) => [row.currency, row.amount, row.lines, row.reason]), [['JPY', '5000', 1, 'no_rate']]);
  // One total over every currency, never called complete while a line is left out.
  const sold = body.eur_totals.find((row) => row.figure === 'SOLD' && row.state === 'CONFIRMED' && row.nature === 'ALL').eur;
  assert.deepEqual([sold.state, sold.lines_without_rate], ['incomplete', 1]);
  assert.match(sold.total, /^-?\d+\.\d{2}$/);

  // What the partner list took out is in EUR too.
  const out = body.outside_eur;
  assert.deepEqual([out.state, out.total, out.lines, out.not_converted.map((row) => [row.currency, row.amount])],
    ['incomplete', '10.25', 3, [['GBP', '7.00']]]);
  assert.equal((await overview('one', eur)).outside_eur.state, 'ready');

  const pair = (await act('both', 'pair', { seller: 'ZB01', buyer: 'ZA01', ...eur })).body;
  assert.ok(pair.blocks.every((block) => block.eur.lines === block.lines));
  assert.ok(pair.held_back.every((block) => block.eur.state === 'ready'));
});

test('the lines and the document give each line its EUR amount or why it has none', async () => {
  const body = await linesOf('both', eur);
  assert.deepEqual([body.eur.state, body.eur.total, body.total], ['ready', '2205.00', '2205.00']);
  assert.ok(body.rows.every((row) => row.amount_eur === Number(row.amount).toFixed(2) && row.rate === null));
  const dinars = (await linesOf('both', { currency: 'BHD', ...eur })).rows[0];
  assert.deepEqual([Number(dinars.rate), dinars.rate_valid_from, dinars.rate_direction], [2.5, '2025-01-01', 'wanted']);
  const yen = (await linesOf('both', { currency: 'JPY', figure: 'SOLD', nature: null, ...eur })).rows[0];
  assert.deepEqual([yen.amount_eur, yen.missing_reason, yen.amount], [null, 'no_rate', '5000']);
  const document = (await act('both', 'document', { ...figure, line_no: body.rows[0].line_no, ...eur })).body;
  assert.ok(document.group_eur && document.lines.every((row) => row.amount_eur !== null && row.amount !== null));
});

test('with one company EUR tells only its own book, and a changed rate type or another view is refused', async () => {
  const body = await overview('one', eur);
  assert.deepEqual(of(body.pairs, 'ZB01', 'ZA01', 'EUR').eur.map((found) => found.name).filter((name) => /sold/.test(name)), []);
  assert.equal(of(body.pairs, 'ZB01', 'ZA01', 'EUR').eur_difference ?? null, null);
  assert.ok(!/2150\.00/.test(JSON.stringify(body)));
  const changed = await act('both', 'overview', { companies: 'all', ...eur, expected_rate_type: 'M' });
  assert.deepEqual([changed.status, changed.body.error.code], [409, 'RateTypeChanged']);
  assert.equal((await act('both', 'pair', { seller: 'ZB01', buyer: 'ZA01', currency_view: 'USD' })).status, 400);
});

test('a changed list of migration document types is told, beside the version the report was built with', async () => {
  const read = async () => {
    const body = await overview('both');
    return [body.migration_list_version, body.migration_list_changed];
  };
  // Stored before the version was recorded: it was built with the default.
  assert.deepEqual(await read(), [null, false]);
  await db.run(INSERT.into('jod.settings.Values').entries({
    name: 'intercompany.migration_document_types', value: '["AB"]', changed_by: 'admin', changed_at: new Date().toISOString(),
  }));
  assert.deepEqual(await read(), [null, true]);
  const list = migrationListVersion(['AB']);
  await db.run(UPDATE('jod.core.IntercompanyBuilds').set({ migration_list_version: list }).where({ load_id }));
  assert.deepEqual(await read(), [list, false]);
});

const file = async (user, data = {}) => {
  const { companies = 'all', format = 'csv', version = staged.version, extra = '' } = data;
  return call(user, `intercompany/exportPairs(companies='${companies}',format='${format}',expected_version=${version}${extra})`);
};
const tableOf = (body) => {
  const lines = String(body).replace(/^\uFEFF/, '').split('\r\n').filter(Boolean);
  const [head, ...rows] = lines.filter((line) => !line.startsWith('# ')).map((line) => line.split(','));
  return { notes: lines.filter((line) => line.startsWith('# ')),
    rows: rows.map((row) => Object.fromEntries(head.map((name, i) => [name, row[i]]))) };
};

test('the pair table as a file holds the screen\'s rows, each company\'s country, and an audit row', async () => {
  await db.run(INSERT.into('jod.raw.T001').entries(
    { load_id, source: 'synthetic', MANDT: '300', BUKRS: 'ZA01', LAND1: 'QA' },
    { load_id, source: 'synthetic', MANDT: '300', BUKRS: 'ZB01', LAND1: 'QB' }));
  const events = () => db.run(SELECT.from('jod.audit.Events').where({ action: 'export', subject: 'IntercompanyService.Pairs' }));
  const before = (await events()).length;
  const screen = await overview('both');
  const response = await file('both');
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-disposition'), /jod_intercompany-pairs_v\d+\.csv/);
  assert.match(response.headers.get('cache-control'), /no-store/);
  const { rows, notes } = tableOf(response.body);
  assert.equal(rows.length, screen.pairs.length);
  const row = rows.find((found) => found.seller === 'ZB01' && found.buyer === 'ZA01' && found.currency === 'EUR' && found.state === 'CONFIRMED');
  assert.deepEqual([row.seller_country, row.buyer_country, row.books, row.sold, row.bought, row.difference, row.outcome, row.paid],
    ['QB', 'QA', 'BOTH', '2150.00', '2205.00', '55.00', 'NOT_SETTLED', '1500.00']);
  assert.ok(notes.includes(`# row_count,${rows.length}`));
  const out = screen.outside.map((found) => `${found.currency} ${found.amount} (${found.lines} ${found.lines === 1 ? 'line' : 'lines'})`).join('; ');
  assert.ok(out && notes.includes(`# left_out_by_group_partner_list,${out}`), notes.join('|'));
  const [event, ...more] = (await events()).slice(before);
  assert.deepEqual([event.user_id, event.row_count, event.version, more.length], ['both', rows.length, staged.version, 0]);

  const excel = await file('both', { format: 'xlsx' });
  assert.equal(excel.status, 200);
  assert.match(excel.headers.get('content-type'), /spreadsheetml/);
});

test('the file of a person with one company holds nothing of the other book, and no access means no file', async () => {
  const response = await file('one');
  assert.equal(response.status, 200);
  const { rows } = tableOf(response.body);
  const row = rows.find((found) => found.seller === 'ZB01' && found.buyer === 'ZA01' && found.currency === 'EUR');
  assert.deepEqual([row.books, row.sold, row.bought, row.difference, row.outcome, row.paid], ['BUYER', '', '2205.00', '', '', '1500.00']);
  assert.ok(!/250150|2150\.00/.test(String(response.body)));
  assert.equal((await file('outsider')).status, 424); // as the overview: nothing is published for those companies
  assert.equal((await file('one', { companies: 'ZB01' })).status, 403);
  assert.equal((await file('both', { version: staged.version + 1 })).status, 409);
  assert.equal((await file('both', { format: 'pdf' })).status, 400);
});

test('in group EUR the file holds the EUR answer: no amount for a figure that is not complete, and it is named', async () => {
  const screen = await overview('both', eur);
  const view = ",currency_view='EUR',expected_rate_type=''";
  const response = await file('both', { extra: view });
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-disposition'), /jod_intercompany-pairs-eur_v\d+\.csv/);
  const { rows, notes } = tableOf(response.body);
  assert.equal(rows.length, screen.pairs.length);
  const find = (currency) => rows.find((row) => row.seller === 'ZB01' && row.buyer === 'ZA01' && row.booked_currency === currency);
  const complete = find('EUR');
  assert.deepEqual([complete.sold_eur, complete.bought_eur, complete.difference_eur, complete.incomplete, complete.currency],
    ['2150.00', '2205.00', '55.00', '', undefined]);
  const yen = find('JPY');
  assert.deepEqual([yen.sold_eur, yen.difference_eur, yen.incomplete, yen.outcome], ['', '', 'sold', 'SELLER_ONLY']);
  assert.ok(notes.includes('# amounts_in,EUR') && notes.some((line) => line.startsWith('# rate_type,')));
  assert.ok(notes.some((line) => /^# lines_without_rate,[1-9]/.test(line)));
  const changed = await file('both', { extra: ",currency_view='EUR',expected_rate_type='M'" });
  assert.deepEqual([changed.status, changed.body.error.code], [409, 'RateTypeChanged']);
});

const pairExports = () => db.run(SELECT.from('jod.audit.Events').where({ action: 'export', subject: 'IntercompanyService.Pairs' }));

test('inside a $batch the pair file is refused, and the rest of the batch is answered', async () => {
  const recorded = (await pairExports()).length;
  const answer = await call('both', 'intercompany/$batch', {
    method: 'POST', headers: { 'content-type': 'application/json' }, signal: globalThis.AbortSignal.timeout(15000),
    body: JSON.stringify({ requests: [
      { id: '1', method: 'GET', url: `exportPairs(companies='all',format='csv',expected_version=${staged.version})` },
      { id: '2', method: 'POST', url: 'overview', headers: { 'content-type': 'application/json' }, body: { companies: 'all' } },
    ] }),
  });
  assert.equal(answer.status, 200);
  const [refused, read] = ['1', '2'].map((id) => answer.body.responses.find((response) => response.id === id));
  assert.equal(refused.status, 400);
  assert.match(refused.body.error.message, /on its own/);
  assert.equal(read.status, 200);
  assert.equal((await pairExports()).length, recorded, 'nothing was recorded');
});

test('a version published while the pair file is made refuses it', async () => {
  // Published between the answer and the second look at the live version: after the last thing the answer reads.
  let publish = false;
  db.after('READ', 'jod.core.IntercompanyPoints', async () => {
    if (!publish) return;
    publish = false;
    const key = { measure: 'intercompany', version: staged.version };
    const later = (row) => ({ ...row, version: staged.version + 1, ...(row.load_id ? { load_id: 'made-up-later' } : {}) });
    for (const table of ['jod.mart.Versions', 'jod.mart.ControlTotals']) {
      await db.run(INSERT.into(table).entries((await db.run(SELECT.from(table).where(key))).map(later)));
    }
    await db.run(UPDATE('jod.mart.Active').set({ version: staged.version + 1 }).where({ measure: 'intercompany' }));
  });
  const recorded = (await pairExports()).length;
  publish = true;
  const response = await file('both');
  assert.equal(publish, false, 'the new version was published during the request');
  assert.deepEqual([response.status, response.body.error?.code], [409, 'VersionChanged']);
  assert.equal((await pairExports()).length, recorded, 'nothing was recorded');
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
  const refused = await file('both');
  assert.deepEqual([refused.status, refused.body.error.code], [422, 'TotalsDoNotAgree']);
});
