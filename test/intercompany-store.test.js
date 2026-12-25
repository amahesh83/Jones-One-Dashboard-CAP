// The report of one load is kept only when its totals tie to its lines. The made-up case of parity/intercompany.
import assert from 'node:assert/strict';
import test from 'node:test';
import cds from '@sap/cds';
import { calculate } from '../parity/intercompany/calculate.js';
import { readCase } from '../parity/intercompany/read.js';
import { storeIntercompany, tieProblems } from '../srv/core-intercompany.ts';
import { checkEuroLines, eurBuild } from '../srv/eur.ts';
import { rateBook } from '../srv/group-currency.ts';
import { intercompanyEur } from '../srv/measures/intercompany-eur.ts';

const model = await cds.load('db');
const { SELECT } = cds.ql;
const database = () => cds.deploy(model).to({ kind: 'sqlite', credentials: { url: ':memory:' } });
const result = () => calculate(readCase().input);
const TABLES = ['IntercompanyLines', 'IntercompanyAccounts', 'IntercompanyLinks', 'IntercompanyPairs', 'IntercompanyPoints',
  'IntercompanyExcluded', 'IntercompanyPartners', 'IntercompanyBuilds'];
const counts = (db, load_id) => Promise.all(TABLES.map(async (table) =>
  (await db.run(SELECT.from(`jod.core.${table}`).where({ load_id }))).length));

test('every line, account, link, pair, point and excluded item of the case is kept once', async () => {
  const db = await database();
  const calculated = result();
  await storeIntercompany(db, 'made-up-load', calculated, null);
  assert.deepEqual(await counts(db, 'made-up-load'), [calculated.lines.length, calculated.accounts.length, calculated.links.length,
    calculated.pairs.length, calculated.points.length + calculated.unconfirmed_accounts.length, calculated.excluded.length, 0, 1]);

  const lines = await db.run(SELECT.from('jod.core.IntercompanyLines').where({ load_id: 'made-up-load' }).orderBy('line_no'));
  const linked = lines.find((line) => line.company_code === 'ZA01' && line.document_number === '1900000002');
  assert.equal(linked.match_label, 'REFERENCE');
  const [link] = await db.run(SELECT.from('jod.core.IntercompanyLinks').where({ load_id: 'made-up-load', link_no: linked.link_no }));
  assert.equal(Number(link.difference), 200);
  assert.ok(lines.every((line) => line.eur_eurx === null && line.eur_date === null), 'no rates given, no EUR amount');

  await assert.rejects(storeIntercompany(db, 'made-up-load', result(), null), /already been built/);
});

// Every column is given a value of its own, so that a column filled from another field is seen.
function marked() {
  const value = result();
  value.lines.forEach((line, i) => {
    Object.assign(line, { order: `O${i}`, reference: `R${i}`, cross_company_number: `C${i}`, header_text: `H${i}`,
      clearing_document: `L${i}`, event_document: `E${i}`, posting_date: '2025-01-02', rate_date: '2025-01-03', month: '2025-09',
      proposed: i % 2 === 0 });
    // Company currency amounts that differ from the document amounts, with their account parts.
    line.local_amount = String(Number(line.local_amount) * 2);
  });
  for (const part of value.accounts) part.local_amount = String(Number(part.local_amount) * 2);
  return value;
}

const held = (value) => (value === null || value === undefined ? '' : String(value));
const DECIMALS = new Set(['amount', 'local_amount', 'difference', 'bought', 'sold', 'not_known_bought', 'not_known_sold',
  'migration_bought', 'migration_sold', 'paid']);
const same = (stored, expected, name) => {
  for (const [column, value] of Object.entries(expected)) {
    const numeric = DECIMALS.has(column) && held(value) !== '';
    const flag = typeof value === 'boolean';
    assert.equal(flag ? Boolean(stored[column]) : numeric ? Number(stored[column]) : held(stored[column]),
      flag ? value : numeric ? Number(value) : held(value), `${name} ${column}`);
  }
};

test('every column of every stored row is what was calculated', async () => {
  const db = await database();
  const calculated = marked();
  await storeIntercompany(db, 'made-up-load', calculated, null);
  const of = (table, ...order) => db.run(SELECT.from(`jod.core.${table}`).where({ load_id: 'made-up-load' }).orderBy(...order));
  const lines = await of('IntercompanyLines', 'line_no');
  calculated.lines.forEach((line, i) => same(lines[i], {
    line_no: i, company_code: line.company, document_number: line.document, fiscal_year: line.year, item: line.item,
    partner_company: line.partner_company, partner_number: line.partner_number, side: line.side, state: line.state,
    figure: line.figure, nature: line.nature, nature_from: line.nature_from, nature_reason: line.nature_reason,
    nature_direction: line.direction, nature_proposed: line.proposed, document_type: line.type, route: line.route,
    currency_code: line.currency, amount: line.amount, local_currency: line.local_currency, local_amount: line.local_amount,
    month: line.month, event_document: line.event_document, posting_date: line.posting_date, rate_date: line.rate_date,
    order_number: line.order, reference_text: line.reference, cross_company_number: line.cross_company_number,
    header_text: line.header_text, clearing_document: line.clearing_document,
  }, `line ${i}`));
  const pairs = await of('IntercompanyPairs', 'seller', 'buyer', 'currency_code', 'state');
  assert.equal(pairs.length, calculated.pairs.length);
  for (const { currency, result: outcome, reason, ...pair } of calculated.pairs) {
    const stored = pairs.find((row) => row.seller === pair.seller && row.buyer === pair.buyer && row.currency_code === currency && row.state === pair.state);
    same(stored, { ...pair, outcome, outcome_reason: reason }, 'pair');
  }
  assert.ok(new Set(pairs.map((row) => row.outcome)).size > 1, 'the case has more than one outcome');
  const parts = await of('IntercompanyAccounts', 'line_no', 'part_no');
  const expected = [...calculated.accounts].sort((a, b) => a.line - b.line);
  assert.equal(parts.length, expected.length);
  expected.forEach((part, i) => same(parts[i], {
    line_no: part.line, kind: part.kind, account: part.account, amount: part.amount, local_amount: part.local_amount,
  }, 'account'));
  const links = await of('IntercompanyLinks', 'link_no');
  calculated.links.forEach((link, i) => same(links[i], { link_no: i, link_rule: link.rule, difference: link.difference }, 'link'));
  for (const [i, link] of calculated.links.entries()) {
    for (const index of [...link.buyer, ...link.seller]) same(lines[index], { link_no: i, match_label: link.rule }, `linked line ${index}`);
  }
  for (const row of calculated.unlinked) same(lines[row.line], { link_no: null, match_label: row.label }, `unlinked line ${row.line}`);
  const points = await of('IntercompanyPoints', 'seq');
  [...calculated.points.map((point) => ({ code: point.code, line_no: point.line })),
    ...calculated.unconfirmed_accounts.map((row) => ({ code: 'ACCOUNT_NOT_CONFIRMED', line_no: null, chart: row.chart, account: row.account }))]
    .forEach((point, i) => same(points[i], { seq: i, ...point }, 'point'));
  const excluded = await of('IntercompanyExcluded', 'company_code', 'document_number', 'fiscal_year', 'item');
  assert.equal(excluded.length, calculated.excluded.length);
  for (const row of calculated.excluded) {
    assert.ok(excluded.some((stored) => stored.company_code === row.company && stored.document_number === row.document &&
      stored.fiscal_year === row.year && stored.item === row.item && stored.reason === row.reason), 'excluded');
  }
});

test('a long list of an order\'s accounts is cut at a whole account and says how many more', async () => {
  const db = await database();
  const calculated = result();
  const accounts = Array.from({ length: 40 }, (_, i) => String(4000000000 + i)).join(' ');
  calculated.accounts[0].account = accounts;
  await storeIntercompany(db, 'made-up-load', calculated, null);
  const [part] = await db.run(SELECT.from('jod.core.IntercompanyAccounts').where({ load_id: 'made-up-load', line_no: calculated.accounts[0].line, part_no: 0 }));
  assert.ok(part.account.length <= 255 && part.account.endsWith(' 4000000021 +18 more'), part.account);
});

test('a total that does not tie to its lines keeps nothing, and the message holds no amount', async () => {
  assert.deepEqual(tieProblems(result()), []);
  const breaks = [
    ['accounts', (value) => { value.accounts[0].amount = '0.01'; }, /^accounts of \S+ \S+ \S+ do not add up$/],
    ['pair', (value) => { value.pairs.find((pair) => pair.bought !== null).bought = '0.01'; }, /^pair \S+ \S+ \S+ does not tie/],
    ['missing side', (value) => { value.pairs.find((pair) => pair.sold === null).sold = '0.00'; }, /^pair /],
    ['paid', (value) => { value.pairs[0].paid = '0.01'; }, /^pair /],
    ['not known bought', (value) => { value.pairs[0].not_known_bought = '0.01'; }, /^pair /],
    ['not known sold', (value) => { value.pairs[0].not_known_sold = '0.01'; }, /^pair /],
    ['migration bought', (value) => { value.pairs[0].migration_bought = '0.01'; }, /^pair /],
    ['migration sold', (value) => { value.pairs[0].migration_sold = '0.01'; }, /^pair /],
    ['difference', (value) => { value.pairs.find((pair) => pair.difference !== null).difference = '0.01'; }, /^pair /],
    ['accounts in company currency', (value) => { value.accounts[0].local_amount = '0.01'; }, /^accounts of /],
    ['link', (value) => { value.links.find((row) => row.difference !== null).difference = '0.01'; }, /^link of \S+ \S+ does not tie/],
  ];
  for (const [name, change, message] of breaks) {
    const broken = result();
    change(broken);
    const problems = tieProblems(broken);
    assert.ok(problems.length >= 1 && problems.every((problem) => !problem.includes('0.01')), name);
    assert.ok(problems.some((problem) => message.test(problem)), `${name}: ${problems}`);
    const db = await database();
    await assert.rejects(storeIntercompany(db, 'made-up-load', broken, null), /do not tie/);
    assert.deepEqual(await counts(db, 'made-up-load'), [0, 0, 0, 0, 0, 0, 0, 0], name);
  }
});

// Made-up rates: 2 EUR for one GBP under EURX from 1 January, 3 from 1 March, and no other type.
const rate = (from, value) => ({
  KURST: 'EURX', FCURR: 'GBP', TCURR: 'EUR', GDATU: String(99999999 - Number(from)), UKURS: value, FFACT: '1', TFACT: '1',
});
const book = rateBook({ rates: [rate('20250101', '2'), rate('20250301', '3')], factors: [], types: [] });
// The books amount differs from the document amount, so that a conversion from the wrong one is seen.
const pounds = {
  company: 'AA01', month: '2025-03', amount: '-10.00', currency: 'GBP', local_amount: '-13.00',
  rate_date: '2025-02-15', posting_date: '2025-03-15',
};
const priced = (changes = {}) => {
  const build = eurBuild(book, 'made-up-load', 'intercompany');
  return { build, row: intercompanyEur(build, { ...pounds, ...changes }) };
};
const eur = (row) => [row.eur_eurx, row.eur_m, row.eur_p, row.eur_date, row.eur_date_source];
const gapsOf = (build) => build.gaps().map((gap) => [gap.rate_type, gap.company_code, gap.month, gap.currency, gap.reason, gap.lines, gap.amount]);

test('the document amount is converted at its translation date, else at its posting date, and a missing rate is null', () => {
  assert.deepEqual(eur(priced().row), ['-20.00', null, null, '2025-02-15', 'translation']);
  assert.deepEqual(eur(priced({ rate_date: '' }).row), ['-30.00', null, null, '2025-03-15', 'posting']);
  assert.deepEqual(eur(priced({ currency: 'EUR' }).row), ['-10.00', '-10.00', '-10.00', '2025-02-15', 'translation']);
});

test('a line of nothing is zero EUR without a rate, and a line with something in the books is not', () => {
  const nothing = priced({ amount: '0.00', local_amount: '0.00', currency: 'NOK' });
  assert.deepEqual(eur(nothing.row), ['0.00', '0.00', '0.00', '2025-02-15', 'translation']);
  assert.deepEqual(nothing.build.gaps(), []);
  // An exchange difference: nothing in the document amount, something in the books. It needs its rate.
  const difference = priced({ amount: '0.00', local_amount: '1.50', currency: 'NOK' });
  assert.deepEqual(eur(difference.row).slice(0, 3), [null, null, null]);
  assert.equal(difference.build.gaps().length, 3);
});

test('a paid line with no payment document has no EUR amount, is counted as a gap, and says why', () => {
  const undated = { rate_date: '', posting_date: '' };
  const { build, row } = priced(undated);
  assert.deepEqual(eur(row), [null, null, null, null, 'no_payment']);
  assert.deepEqual([row.eur_eurx_reason, row.eur_m_reason, row.eur_p_reason], ['no_payment', 'no_payment', 'no_payment']);
  assert.deepEqual(gapsOf(build), ['EURX', 'M', 'P'].map((type) => [type, 'AA01', '2025-03', 'GBP', 'no_payment', 1, '-10.00']));
  // A euro amount needs no rate, so it is there without the payment (check E1).
  const euro = priced({ ...undated, currency: 'EUR' });
  assert.deepEqual(eur(euro.row), ['-10.00', '-10.00', '-10.00', null, 'no_payment']);
  assert.deepEqual(euro.build.gaps(), []);
  assert.deepEqual(checkEuroLines([{ company_code: 'AA01', ...euro.row }], () => ({ amount: '-10.00', currency: 'EUR' })), []);
});

test('the EUR columns are kept with the lines, with the rates used and the gaps', async () => {
  const db = await database();
  await storeIntercompany(db, 'made-up-load', result(), book);
  const lines = await db.run(SELECT.from('jod.core.IntercompanyLines').where({ load_id: 'made-up-load' }));
  const of = (currency) => lines.filter((line) => line.currency_code === currency);
  assert.ok(of('EUR').length && of('EUR').every((line) => Number(line.eur_eurx) === Number(line.amount) && Number(line.eur_p) === Number(line.amount)));
  assert.ok(of('GBP').length && of('GBP').every((line) => [2, 3].includes(Number(line.eur_eurx) / Number(line.amount)) && line.eur_m === null));
  const rows = (entity) => db.run(SELECT.from(`jod.core.${entity}`).where({ load_id: 'made-up-load', measure: 'intercompany' }));
  assert.equal((await rows('EurGaps')).filter((gap) => gap.rate_type === 'M').reduce((count, gap) => count + gap.lines, 0),
    lines.filter((line) => line.eur_m === null).length);
  assert.ok((await rows('EurRatesUsed')).length);
});
