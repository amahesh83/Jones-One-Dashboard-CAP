// The Invoiced company-currency headline: PO and No PO groups reconciled on the server, one row
// per company, basis and currency, never the first row and never summed in the browser.
import assert from 'node:assert/strict';
import test, { after } from 'node:test';
import cds from '@sap/cds';
import { loadSynthetic } from '../load/synthetic.ts';
import { buildInvoiced } from '../srv/core-invoiced.ts';
import { controlTotals, headlineTotals } from '../srv/invoiced.ts';
import { publishInvoiced, stageInvoiced } from '../srv/publish.ts';
import { startServer } from './server.js';

const viewer = { roles: ['DASH_Viewer'] };
const { db, call, stop } = await startServer({ alice: viewer, bob: viewer });
after(stop);
const { SELECT, INSERT } = cds.ql;
const grant = (user_id, ...codes) => db.run(INSERT.into('jod.access.UserCompanies')
  .entries(codes.map((company_code) => ({ user_id, company_code }))));
await grant('alice', 'S001');
await grant('bob', 'S001', 'S002', 'S003');

const get = (user, path) => call(user, `invoiced/${path}`);
const headline = (user, args) => get(user, `headline(${args})`);
const shown = (totals) => totals.map((t) => `${t.basis}|${t.company_code}|${t.currency}|${t.total}|${t.lines}`).sort();

// Publishes the synthetic load, plus one zero line on 1 March so there is an empty month between.
async function publish() {
  const load_id = await loadSynthetic(db, 'invoiced');
  await buildInvoiced(db, load_id);
  await db.run(INSERT.into('jod.core.InvoiceLines').entries({
    load_id, company_code: 'S001', document_key: 'ZERO', line_key: '001', posting_date: '2026-03-01',
    origin: 'PO', event_kind: 'INVOICE', net_document: '0', currency_document: 'BHD',
    net_local: '0', currency_local: 'JPY', reversal_document: '', reversal_line: '',
  }));
  const rows = await db.run(SELECT.from('jod.core.InvoiceLines').where({ load_id }));
  for (const row of rows) delete row.load_id;
  const expected = controlTotals(rows, {
    company_currencies: { S001: 'JPY', S002: 'BHD' }, currency_decimals: { BHD: 3, JPY: 0 },
  });
  const { version, problem } = await stageInvoiced(db, load_id, expected);
  assert.equal(problem, '');
  await publishInvoiced(db, version);
}

test('not published: 424 SourceNotPublished before anything is live, and scope is checked first', async () => {
  const { status, body } = await headline('bob', "companies='all'");
  assert.equal(status, 424);
  assert.equal(body.error.code, 'SourceNotPublished');
  assert.equal((await headline('alice', "companies='S002'")).status, 403);
  assert.equal((await headline('alice', "companies='S001',date_from=2026-01-01")).status, 400);
});

test('ready: PO and No PO in the same currency reconcile exactly on the server', async () => {
  await publish();
  const args = "companies='S001,S002',date_from=2026-01-01,date_to=2026-01-31";
  const { status, body } = await headline('bob', args);
  assert.equal(status, 200, JSON.stringify(body));
  assert.equal(body.readiness, 'ready');
  assert.equal(body.version, 1);
  assert.deepEqual([body.covered_from, body.covered_to, body.not_published, body.notes],
    ['2026-01-01', '2026-03-01', [], []]);
  assert.deepEqual(shown(body.totals), [
    'DOCUMENT|S001|BHD|80.000|4',
    'DOCUMENT|S002|JPY|100|1',
    'LOCAL|S001|JPY|800|4',
    'LOCAL|S002|BHD|0.250|1',
  ].sort());
  for (const total of body.totals) {
    assert.deepEqual(Object.keys(total).sort(), ['basis', 'company_code', 'currency', 'lines', 'total']);
  }
  // The existing summary still holds PO and No PO separately; the headline adds those exact rows.
  const summary = (await get('bob', `summary(${args})`)).body;
  const origins = summary.totals.filter((t) => t.basis === 'DOCUMENT' && t.company_code === 'S001' && t.currency === 'BHD');
  assert.deepEqual(origins.map((t) => `${t.origin}:${t.total}:${t.lines}`).sort(), ['NON_PO:0.000:2', 'PO:80.000:2']);
  const row = body.totals.find((t) => t.basis === 'DOCUMENT' && t.company_code === 'S001' && t.currency === 'BHD');
  assert.equal(row.total, '80.000');
  assert.equal(row.lines, 4);
});

test('currencies and bases stay separate, with no combined total', async () => {
  const { body } = await headline('bob', "companies='S001,S002',date_from=2026-01-01,date_to=2026-01-31");
  const keys = body.totals.map((t) => `${t.basis}|${t.company_code}|${t.currency}`);
  assert.equal(new Set(keys).size, keys.length, 'one row per company, basis and currency');
  assert.deepEqual(keys.sort(), [
    'DOCUMENT|S001|BHD', 'DOCUMENT|S002|JPY', 'LOCAL|S001|JPY', 'LOCAL|S002|BHD',
  ].sort());
  const document = body.totals.filter((t) => t.basis === 'DOCUMENT');
  assert.deepEqual(document.map((t) => `${t.company_code}|${t.currency}|${t.total}`).sort(),
    ['S001|BHD|80.000', 'S002|JPY|100'].sort(), 'BHD and JPY are never added together');
});

test('a signed reversal is included with its sign', async () => {
  const { status, body } = await headline('bob', "companies='S001',date_from=2026-01-04,date_to=2026-01-04");
  assert.equal(status, 200, JSON.stringify(body));
  assert.equal(body.readiness, 'ready');
  assert.deepEqual(shown(body.totals), [
    'DOCUMENT|S001|BHD|-50.000|1',
    'LOCAL|S001|JPY|-500|1',
  ].sort());
});

test('an unpublished company is named in not_published and its totals are absent', async () => {
  const { status, body } = await headline('bob', "companies='all',date_from=2026-01-01,date_to=2026-01-31");
  assert.equal(status, 200, JSON.stringify(body));
  assert.deepEqual(body.not_published, ['S003']);
  assert.deepEqual([...new Set(body.totals.map((t) => t.company_code))].sort(), ['S001', 'S002']);
  assert.equal((await headline('bob', "companies='S003'")).status, 424);
});

test('no rows gives an honest no-data result, and an uncovered range is wrong-period', async () => {
  const noData = await headline('bob', "companies='S001',date_from=2026-02-01,date_to=2026-02-28");
  assert.equal(noData.status, 200);
  assert.deepEqual([noData.body.readiness, noData.body.totals], ['no-data', []]);
  assert.deepEqual([noData.body.covered_from, noData.body.covered_to], ['2026-01-01', '2026-03-01']);
  const wrong = await headline('bob', "companies='all',date_from=2025-01-01,date_to=2025-12-31");
  assert.deepEqual([wrong.body.readiness, wrong.body.totals], ['wrong-period', []]);
});

test('decimal precision is preserved in each currency\'s own places', async () => {
  const { body } = await headline('bob', "companies='S001,S002',date_from=2026-01-01,date_to=2026-01-31");
  const byKey = new Map(body.totals.map((t) => [`${t.basis}|${t.company_code}|${t.currency}`, t.total]));
  assert.equal(byKey.get('DOCUMENT|S001|BHD'), '80.000');
  assert.equal(byKey.get('LOCAL|S002|BHD'), '0.250');
  assert.equal(byKey.get('DOCUMENT|S002|JPY'), '100');
  assert.equal(byKey.get('LOCAL|S001|JPY'), '800');
});

test('headlineTotals adds exact decimals beyond JavaScript safe integers across origins', () => {
  const { totals, notes } = headlineTotals([
    { company_code: 'C1', basis: 'DOCUMENT', currency: 'EUR', origin: 'PO', total: '9999999999999999.99', lines: 2 },
    { company_code: 'C1', basis: 'DOCUMENT', currency: 'EUR', origin: 'NON_PO', total: '0.02', lines: 3 },
    { company_code: 'C1', basis: 'LOCAL', currency: 'BHD', origin: 'PO', total: '-0.125', lines: 1 },
  ]);
  assert.deepEqual(notes, []);
  assert.deepEqual(totals, [
    { company_code: 'C1', basis: 'DOCUMENT', currency: 'EUR', total: '10000000000000000.01', lines: 5 },
    { company_code: 'C1', basis: 'LOCAL', currency: 'BHD', total: '-0.125', lines: 1 },
  ]);
});

test('headlineTotals validates origin against PO/NON_PO and notes unknown origins uncounted', () => {
  const { totals, notes } = headlineTotals([
    { company_code: 'C1', basis: 'DOCUMENT', currency: 'EUR', origin: 'PO', total: '10.00', lines: 1 },
    { company_code: 'C1', basis: 'DOCUMENT', currency: 'EUR', origin: 'NON_PO', total: '2.50', lines: 2 },
    { company_code: 'C1', basis: 'DOCUMENT', currency: 'EUR', origin: 'OTHER', total: '99.00', lines: 3 },
  ]);
  assert.deepEqual(totals, [
    { company_code: 'C1', basis: 'DOCUMENT', currency: 'EUR', total: '12.50', lines: 3 },
  ]);
  assert.deepEqual(notes, [
    { company_code: 'C1', basis: 'DOCUMENT', currency: 'EUR', origin: 'OTHER', lines: 3 },
  ]);
});

// AUD-47: one period for all the chosen companies hides a company that ends earlier than the others.
test('covered dates are also given company by company, for the caller\'s companies only', async () => {
  const { body } = await headline('bob', "companies='all'");
  const rows = (await call('bob', 'invoiced/Lines?companies=all&$top=1000')).body.value;
  const expected = [...new Set(rows.map((row) => row.company_code))].sort().map((company_code) => {
    const dates = rows.filter((row) => row.company_code === company_code).map((row) => row.posting_date).sort();
    return { company_code, covered_from: dates[0], covered_to: dates.at(-1) };
  });
  assert.ok(expected.length > 1);
  assert.deepEqual(body.company_dates, expected);
  // The field for all companies together is as before: the outer ends of these.
  assert.equal(body.covered_from, expected.map((c) => c.covered_from).sort()[0]);
  assert.equal(body.covered_to, expected.map((c) => c.covered_to).sort().at(-1));
  const fewer = (await headline('alice', "companies='all'")).body.company_dates.map((c) => c.company_code);
  assert.deepEqual(fewer, ['S001']);
});
