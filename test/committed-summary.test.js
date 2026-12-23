// The Committed card: readiness, live version, covered document dates and per-currency totals from the server.
import assert from 'node:assert/strict';
import test, { after } from 'node:test';
import cds from '@sap/cds';
import { loadSynthetic } from '../load/synthetic.ts';
import { buildCommitted } from '../srv/core-committed.ts';
import { publishMeasure, stageCommitted } from '../srv/publish.ts';
import { grant, startServer } from './server.js';

// The source controls the CORE builder is checked against (unsigned ledger values, as in committed-service.test.js).
const buildControls = [
  { basis: 'DOCUMENT', company_code: 'S003', currency: 'EUR', count: 2, total: '20.00' },
  { basis: 'LOCAL', company_code: 'S003', currency: 'EUR', count: 2, total: '20.00' },
  { basis: 'DOCUMENT', company_code: 'S004', currency: 'EUR', count: 1, total: '27.50' },
  { basis: 'LOCAL', company_code: 'S004', currency: 'EUR', count: 1, total: '27.50' },
];

// The staged controls once the two March CORE rows below are added: S003 keeps its January EUR rows
// (15.00 less a 5.00 return, stored signed), S004 gains March BHD document and EUR local rows.
const stageTotals = [
  { company_code: 'S003', period: '2026-01', basis: 'DOCUMENT', currency: 'EUR', lines: 2, total: '10' },
  { company_code: 'S003', period: '2026-01', basis: 'LOCAL', currency: 'EUR', lines: 2, total: '10' },
  { company_code: 'S004', period: '2026-01', basis: 'DOCUMENT', currency: 'EUR', lines: 1, total: '27.50' },
  { company_code: 'S004', period: '2026-01', basis: 'LOCAL', currency: 'EUR', lines: 1, total: '27.50' },
  { company_code: 'S004', period: '2026-03', basis: 'DOCUMENT', currency: 'BHD', lines: 2, total: '8.000' },
  { company_code: 'S004', period: '2026-03', basis: 'LOCAL', currency: 'EUR', lines: 2, total: '800' },
];

const { db, call, stop } = await startServer({
  viewer: { roles: ['DASH_Viewer'] },
  limited: { roles: ['DASH_Viewer'] },
});
after(stop);
await grant(db, 'viewer', 'S001', 'S003', 'S004');
await grant(db, 'limited', 'S003');

const summary = (user, args) => call(user, `committed/summary(${args})`);
const shown = (totals) => totals.map((t) => `${t.basis}|${t.company_code}|${t.currency}|${t.total}|${t.lines}`).sort();

// Builds the synthetic committed rows plus two March S004 rows in another document currency (one a
// scheduling agreement with a negative stored amount, as a return is stored), then checks and publishes.
async function publish() {
  const load_id = await loadSynthetic(db, 'committed');
  await buildCommitted(db, load_id, buildControls);
  await db.run(cds.ql.INSERT.into('jod.core.CommittedLines').entries([
    {
      load_id, company_code: 'S004', document_key: '4500000093', line_key: '00010', category: 'PO',
      document_date: '2026-03-15', amount_document: '10.500000', currency_document: 'BHD',
      amount_local: '1050.000000', currency_local: 'EUR',
    },
    {
      load_id, company_code: 'S004', document_key: '4500000093', line_key: '00020', category: 'SCHEDULING_AGREEMENT',
      document_date: '2026-03-20', amount_document: '-2.500000', currency_document: 'BHD',
      amount_local: '-250.000000', currency_local: 'EUR',
    },
  ]));
  const staged = await stageCommitted(db, load_id, stageTotals);
  assert.equal(staged.status, 'checked');
  await publishMeasure(db, 'committed', staged.version);
  return staged.version;
}

test('not published: 424 SourceNotPublished, never zero', async () => {
  const { status, body } = await summary('viewer', "companies='S003'");
  assert.equal(status, 424);
  assert.equal(body.error.code, 'SourceNotPublished');
});

test('ready: live version, covered document dates and exact per-company/basis/currency totals', async () => {
  const version = await publish();
  const { status, body } = await summary('viewer', "companies='S003,S004'");
  assert.equal(status, 200, JSON.stringify(body));
  assert.equal(body.readiness, 'ready');
  assert.equal(body.version, version);
  assert.deepEqual([body.covered_from, body.covered_to, body.not_published], ['2026-01-10', '2026-03-20', []]);
  assert.deepEqual(shown(body.totals), [
    'DOCUMENT|S003|EUR|10.00|2',
    'DOCUMENT|S004|EUR|27.50|1',
    'DOCUMENT|S004|BHD|8.000|2',
    'LOCAL|S003|EUR|10.00|2',
    'LOCAL|S004|EUR|827.50|3',
  ].sort(), 'EUR keeps 2 decimals, BHD 3; currencies, companies and bases stay separate');
  for (const total of body.totals) {
    assert.deepEqual(Object.keys(total).sort(), ['basis', 'company_code', 'currency', 'lines', 'total']);
  }
});

test('document-date range is inclusive on both boundaries', async () => {
  const firstDay = await summary('viewer', "companies='S003,S004',date_from=2026-01-10,date_to=2026-01-10");
  assert.equal(firstDay.body.readiness, 'ready');
  assert.deepEqual(shown(firstDay.body.totals), [
    'DOCUMENT|S003|EUR|10.00|2',
    'LOCAL|S003|EUR|10.00|2',
  ].sort(), 'rows on the single chosen day are in');

  const march15 = await summary('viewer', "companies='S004',date_from=2026-03-15,date_to=2026-03-15");
  assert.equal(march15.body.readiness, 'ready');
  assert.deepEqual(shown(march15.body.totals), [
    'DOCUMENT|S004|BHD|10.500|1',
    'LOCAL|S004|EUR|1050.00|1',
  ].sort());

  const exactCover = await summary('viewer', "companies='S003,S004',date_from=2026-01-10,date_to=2026-03-20");
  assert.equal(exactCover.body.readiness, 'ready', 'a range ending on the covered dates is not partial');
});

test('categories hold no totals of their own and stored amounts are summed as stored', async () => {
  const { body } = await summary('viewer', "companies='S004',date_from=2026-03-15,date_to=2026-03-20");
  assert.deepEqual(shown(body.totals), [
    'DOCUMENT|S004|BHD|8.000|2',
    'LOCAL|S004|EUR|800.00|2',
  ].sort(), 'PO and SCHEDULING_AGREEMENT rows combine; the negative stored amount reduces the total');
});

test('date range: partial past the covered document dates', async () => {
  const earlier = await summary('viewer', "companies='S003,S004',date_from=2026-01-01,date_to=2026-01-10");
  assert.equal(earlier.body.readiness, 'partial');
  assert.deepEqual([earlier.body.covered_from, earlier.body.covered_to], ['2026-01-10', '2026-03-20']);
  assert.deepEqual(shown(earlier.body.totals), [
    'DOCUMENT|S003|EUR|10.00|2',
    'LOCAL|S003|EUR|10.00|2',
  ].sort());

  const later = await summary('viewer', "companies='S004',date_from=2026-03-20,date_to=2026-12-31");
  assert.equal(later.body.readiness, 'partial');
  assert.deepEqual(shown(later.body.totals), [
    'DOCUMENT|S004|BHD|-2.500|1',
    'LOCAL|S004|EUR|-250.00|1',
  ].sort());
});

test('wrong-period outside the covered document dates, with the covered dates stated', async () => {
  const past = await summary('viewer', "companies='S003,S004',date_from=2024-01-01,date_to=2024-12-31");
  assert.deepEqual([past.body.readiness, past.body.totals], ['wrong-period', []]);
  assert.deepEqual([past.body.covered_from, past.body.covered_to], ['2026-01-10', '2026-03-20']);

  const future = await summary('viewer', "companies='S004',date_from=2027-01-01,date_to=2027-01-31");
  assert.deepEqual([future.body.readiness, future.body.totals], ['wrong-period', []]);
});

test('no-data: the period is covered but holds nothing', async () => {
  const { body } = await summary('viewer', "companies='S003,S004',date_from=2026-02-01,date_to=2026-02-28");
  assert.deepEqual([body.readiness, body.totals], ['no-data', []]);
});

test('a chosen company the version does not hold is named, and alone it is 424', async () => {
  const { status, body } = await summary('viewer', "companies='S001,S003'");
  assert.equal(status, 200, JSON.stringify(body));
  assert.deepEqual(body.not_published, ['S001']);
  assert.deepEqual([body.covered_from, body.covered_to], ['2026-01-10', '2026-01-10']);
  assert.deepEqual(shown(body.totals), [
    'DOCUMENT|S003|EUR|10.00|2',
    'LOCAL|S003|EUR|10.00|2',
  ].sort());

  const alone = await summary('viewer', "companies='S001'");
  assert.equal(alone.status, 424);
  assert.equal(alone.body.error.code, 'SourceNotPublished');
});

test('scope first: an ungranted company is 403, the viewer role is allowed, dates are checked', async () => {
  assert.equal((await summary('limited', "companies='S004'")).status, 403);
  assert.equal((await summary('limited', "companies='S003'")).status, 200);
  assert.equal((await summary('limited', "companies='S003',date_from=2026-01-01")).status, 400);
  assert.equal((await summary('limited', "companies='S003',date_to=2026-01-31")).status, 400);
  assert.equal((await summary('limited', "companies='S003',date_from=2026-02-01,date_to=2026-01-01")).status, 400);
});

test('the summary query is recorded in the audit trail', async () => {
  const events = () => db.run(cds.ql.SELECT.from('jod.audit.Events').where({
    user_id: 'limited', action: 'query', subject: 'CommittedService.summary',
  }));
  const before = new Set((await events()).map((row) => row.ID));
  assert.equal((await summary('limited', "companies='S003'")).status, 200);
  const added = (await events()).filter((row) => !before.has(row.ID));
  assert.equal(added.length, 1);
  assert.deepEqual(JSON.parse(added[0].filter), { companies: 'S003' });
});

// AUD-47: one period for all the chosen companies hides a company that ends earlier than the others.
test('covered dates are also given company by company, for the caller\'s companies only', async () => {
  const { body } = await summary('viewer', "companies='all'");
  const rows = (await call('viewer', 'committed/Lines?companies=all&$top=1000')).body.value;
  const expected = [...new Set(rows.map((row) => row.company_code))].sort().map((company_code) => {
    const dates = rows.filter((row) => row.company_code === company_code).map((row) => row.document_date).sort();
    return { company_code, covered_from: dates[0], covered_to: dates.at(-1) };
  });
  assert.ok(expected.length > 1);
  assert.deepEqual(body.company_dates, expected);
  // The field for all companies together is as before: the outer ends of these.
  assert.equal(body.covered_from, expected.map((c) => c.covered_from).sort()[0]);
  assert.equal(body.covered_to, expected.map((c) => c.covered_to).sort().at(-1));
  const fewer = (await summary('limited', "companies='all'")).body.company_dates.map((c) => c.company_code);
  assert.deepEqual(fewer, ['S003']);
});
