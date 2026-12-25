// Invoiced by calendar month (AUD-70): summed on the server from the published rows, and each month opens them.
import assert from 'node:assert/strict';
import test, { after } from 'node:test';
import cds from '@sap/cds';
import { loadSynthetic } from '../load/synthetic.ts';
import { buildInvoiced } from '../srv/core-invoiced.ts';
import { controlTotals } from '../srv/invoiced.ts';
import { publishInvoiced, stageInvoiced } from '../srv/publish.ts';
import { startServer } from './server.js';

const viewer = { roles: ['DASH_Viewer'] };
const { db, call, stop } = await startServer({ alice: viewer, bob: viewer });
after(stop);
const { SELECT, INSERT } = cds.ql;
const grant = (user_id, ...codes) => db.run(INSERT.into('jod.access.UserCompanies')
  .entries(codes.map((company_code) => ({ user_id, company_code }))));
await grant('alice', 'S001');
await grant('bob', 'S001', 'S002');

const get = (user, path) => call(user, `invoiced/${path}`);
const monthly = (user, args) => get(user, `monthly(${args})`);
const shown = (rows) => rows.map((t) => `${t.month}|${t.basis}|${t.company_code}|${t.currency}|${t.total}|${t.lines}`).sort();

// The synthetic load (posted in January) plus two lines at the end of March, in two document currencies, and one on
// 1 April.
async function publish() {
  const load_id = await loadSynthetic(db, 'invoiced');
  await buildInvoiced(db, load_id);
  const line = (document_key, posting_date, amount, currency_document = 'BHD') => ({
    load_id, company_code: 'S001', document_key, line_key: '001', posting_date, origin: 'PO', event_kind: 'INVOICE',
    net_document: amount, currency_document, net_local: amount, currency_local: 'JPY',
    reversal_document: '', reversal_line: '',
  });
  await db.run(INSERT.into('jod.core.InvoiceLines').entries([
    line('MARCH', '2026-03-31', '7'), line('MARCH-JPY', '2026-03-31', '5', 'JPY'), line('APRIL', '2026-04-01', '11'),
  ]));
  const rows = await db.run(SELECT.from('jod.core.InvoiceLines').where({ load_id }));
  for (const row of rows) delete row.load_id;
  const expected = controlTotals(rows, {
    company_currencies: { S001: 'JPY', S002: 'BHD' }, currency_decimals: { BHD: 3, JPY: 0 },
  });
  const { version, problem } = await stageInvoiced(db, load_id, expected);
  assert.equal(problem, '');
  await publishInvoiced(db, version);
}

test('not published and out of scope are refused', async () => {
  assert.equal((await monthly('bob', "companies='all'")).status, 424);
  assert.equal((await monthly('alice', "companies='S002'")).status, 403);
  assert.equal((await monthly('alice', "companies='S001',date_from=2026-01-01")).status, 400);
});

test('one row per calendar month, company, basis and currency, and the months add up to the headline', async () => {
  await publish();
  const { status, body } = await monthly('bob', "companies='S001,S002'");
  assert.equal(status, 200, JSON.stringify(body));
  assert.deepEqual(shown(body.months), [
    '2026-01|DOCUMENT|S001|BHD|80.000|4', '2026-01|DOCUMENT|S002|JPY|100|1',
    '2026-01|LOCAL|S001|JPY|800|4', '2026-01|LOCAL|S002|BHD|0.250|1',
    '2026-03|DOCUMENT|S001|BHD|7.000|1', '2026-03|DOCUMENT|S001|JPY|5|1', '2026-03|LOCAL|S001|JPY|12|2',
    '2026-04|DOCUMENT|S001|BHD|11.000|1', '2026-04|LOCAL|S001|JPY|11|1',
  ].sort(), 'February has no rows and is absent, not zero');
  const headline = (await get('bob', "headline(companies='S001,S002')")).body;
  const whole = headline.totals.find((t) => t.basis === 'DOCUMENT' && t.company_code === 'S001');
  assert.deepEqual([whole.currency, whole.total, whole.lines], ['BHD', '98.000', 6]);
  assert.deepEqual([body.version, body.covered_from, body.covered_to], [headline.version, '2026-01-01', '2026-04-01']);
  // Over the chosen companies (H3): one sum for each basis and currency, and for each month of them. JPY of S001 as a
  // document currency and as S002's are the same currency; company currency never joins the document currency.
  const over = (rows) => rows.map((t) => `${t.basis}|${t.currency}|${t.total}|${t.lines}`);
  assert.deepEqual(over(headline.currency_totals), ['DOCUMENT|BHD|98.000|6', 'DOCUMENT|JPY|105|2', 'LOCAL|BHD|0.250|1', 'LOCAL|JPY|823|7']);
  const card = (await get('bob', "summary(companies='S001,S002')")).body;
  assert.deepEqual(card.currency_totals, headline.currency_totals);
  assert.deepEqual(body.month_totals.filter((t) => t.month === '2026-03').map((t) => `${t.month}|${over([t])[0]}`),
    ['2026-03|DOCUMENT|BHD|7.000|1', '2026-03|DOCUMENT|JPY|5|1', '2026-03|LOCAL|JPY|12|2']);
  const added = new Map();
  for (const t of body.month_totals) {
    const key = `${t.basis}|${t.currency}`;
    added.set(key, (added.get(key) ?? 0) + Number(t.total));
  }
  assert.deepEqual([...added].sort(), headline.currency_totals.map((t) => [`${t.basis}|${t.currency}`, Number(t.total)]));
});

test('a month row opens exactly its Invoiced rows by company, its days (cut to the dates asked for) and currency', async () => {
  const { body } = await monthly('bob', "companies='S001',date_from=2026-03-15,date_to=2026-04-30");
  assert.deepEqual(body.months.map((t) => [t.month, t.basis, t.currency, t.date_from, t.date_to, t.total]), [
    ['2026-03', 'DOCUMENT', 'BHD', '2026-03-15', '2026-03-31', '7.000'],
    ['2026-03', 'DOCUMENT', 'JPY', '2026-03-15', '2026-03-31', '5'],
    ['2026-03', 'LOCAL', 'JPY', '2026-03-15', '2026-03-31', '12'],
    ['2026-04', 'DOCUMENT', 'BHD', '2026-04-01', '2026-04-30', '11.000'],
    ['2026-04', 'LOCAL', 'JPY', '2026-04-01', '2026-04-30', '11'],
  ]);
  for (const month of body.months) {
    const [currency, amount] = month.basis === 'DOCUMENT' ? ['currency_document', 'net_document'] : ['currency_local', 'net_local'];
    const filter = `posting_date ge ${month.date_from} and posting_date le ${month.date_to} and ${currency} eq '${month.currency}'`;
    const rows = (await get('bob', `Lines?companies=S001&$filter=${filter}`)).body.value;
    assert.equal(rows.length, month.lines, filter);
    assert.equal(rows.reduce((sum, row) => sum + Number(row[amount]), 0), Number(month.total), filter);
  }
});

test('a view stays on the version it started with, and only the caller\'s companies are summed', async () => {
  const alice = (await monthly('alice', "companies='all'")).body;
  assert.deepEqual([...new Set(alice.months.map((t) => t.company_code))], ['S001']);
  assert.equal((await monthly('alice', `companies='all',expected_version=${alice.version}`)).status, 200);
  assert.equal((await monthly('alice', `companies='all',expected_version=${alice.version + 1}`)).status, 409);
  assert.deepEqual(alice.month_totals.map((t) => t.lines).reduce((a, b) => a + b, 0), alice.months.reduce((a, t) => a + t.lines, 0));
  const card = (await get('alice', "summary(companies='all')")).body;
  assert.ok(card.currency_totals.length && card.currency_totals.every((t) => t.currency !== 'BHD' || t.basis === 'DOCUMENT'),
    "no sum holds S002's company currency");
});
