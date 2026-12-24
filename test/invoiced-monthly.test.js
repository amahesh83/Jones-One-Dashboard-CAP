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

// The synthetic load (posted in January) plus one line at the end of March and one on 1 April.
async function publish() {
  const load_id = await loadSynthetic(db, 'invoiced');
  await buildInvoiced(db, load_id);
  const line = (document_key, posting_date, amount) => ({
    load_id, company_code: 'S001', document_key, line_key: '001', posting_date, origin: 'PO', event_kind: 'INVOICE',
    net_document: amount, currency_document: 'BHD', net_local: amount, currency_local: 'JPY',
    reversal_document: '', reversal_line: '',
  });
  await db.run(INSERT.into('jod.core.InvoiceLines').entries([
    line('MARCH', '2026-03-31', '7'), line('APRIL', '2026-04-01', '11'),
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
    '2026-03|DOCUMENT|S001|BHD|7.000|1', '2026-03|LOCAL|S001|JPY|7|1',
    '2026-04|DOCUMENT|S001|BHD|11.000|1', '2026-04|LOCAL|S001|JPY|11|1',
  ].sort(), 'February has no rows and is absent, not zero');
  const headline = (await get('bob', "headline(companies='S001,S002')")).body;
  const whole = headline.totals.find((t) => t.basis === 'DOCUMENT' && t.company_code === 'S001');
  assert.deepEqual([whole.total, whole.lines], ['98.000', 6]);
  assert.deepEqual([body.version, body.covered_from, body.covered_to], [headline.version, '2026-01-01', '2026-04-01']);
});

test('each month says the days that open exactly its Invoiced rows, cut to the dates asked for', async () => {
  const { body } = await monthly('bob', "companies='S001',date_from=2026-03-15,date_to=2026-04-30");
  const local = body.months.filter((t) => t.basis === 'LOCAL');
  assert.deepEqual(local.map((t) => [t.month, t.date_from, t.date_to, t.total]),
    [['2026-03', '2026-03-15', '2026-03-31', '7'], ['2026-04', '2026-04-01', '2026-04-30', '11']]);
  for (const month of local) {
    const rows = (await get('bob', `Lines?companies=S001&$filter=posting_date ge ${month.date_from} and posting_date le ${month.date_to}`)).body.value;
    assert.equal(rows.length, month.lines);
    assert.equal(rows.reduce((sum, row) => sum + Number(row.net_local), 0), Number(month.total));
  }
});

test('a view stays on the version it started with, and only the caller\'s companies are summed', async () => {
  const alice = (await monthly('alice', "companies='all'")).body;
  assert.deepEqual([...new Set(alice.months.map((t) => t.company_code))], ['S001']);
  assert.equal((await monthly('alice', `companies='all',expected_version=${alice.version}`)).status, 200);
  assert.equal((await monthly('alice', `companies='all',expected_version=${alice.version + 1}`)).status, 409);
});
