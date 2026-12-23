// The Paid card: readiness, live version, covered months and per-currency Paid totals from the server.
import assert from 'node:assert/strict';
import test, { after } from 'node:test';
import cds from '@sap/cds';
import { loadSynthetic } from '../load/synthetic.ts';
import { buildPaid } from '../srv/core-paid.ts';
import { publishPaid, stagePaid } from '../srv/paid-publish.ts';
import { grant, startServer } from './server.js';

const controls = [
  { company_code: 'S001', period: '2026-01', basis: 'DOCUMENT', currency: 'BHD', lines: 2, total: '110.000' },
  { company_code: 'S001', period: '2026-02', basis: 'DOCUMENT', currency: 'BHD', lines: 1, total: '-110.000' },
  { company_code: 'S001', period: '2026-03', basis: 'DOCUMENT', currency: 'BHD', lines: 1, total: '0' },
  { company_code: 'S001', period: '2026-04', basis: 'DOCUMENT', currency: 'BHD', lines: 1, total: '0' },
  { company_code: 'S001', period: '2026-05', basis: 'DOCUMENT', currency: 'BHD', lines: 1, total: '0' },
  { company_code: 'S001', period: '2026-01', basis: 'LOCAL', currency: 'JPY', lines: 2, total: '1100' },
  { company_code: 'S001', period: '2026-02', basis: 'LOCAL', currency: 'JPY', lines: 1, total: '-1100' },
  { company_code: 'S001', period: '2026-03', basis: 'LOCAL', currency: 'JPY', lines: 1, total: '0' },
  { company_code: 'S001', period: '2026-04', basis: 'LOCAL', currency: 'JPY', lines: 1, total: '0' },
  { company_code: 'S002', period: '2026-01', basis: 'DOCUMENT', currency: 'JPY', lines: 1, total: '1100' },
  { company_code: 'S002', period: '2026-01', basis: 'LOCAL', currency: 'BHD', lines: 1, total: '0.110' },
  { company_code: 'S002', period: '2026-02', basis: 'DOCUMENT', currency: 'JPY', lines: 1, total: '2200' },
  { company_code: 'S002', period: '2026-02', basis: 'LOCAL', currency: 'BHD', lines: 1, total: '0.220' },
];

const classControls = [
  { company_code: 'S001', period: '2026-01', basis: 'DOCUMENT', currency: 'BHD', entry_class: 'VENDOR_PAYMENT', lines: 1, total: '110.000' },
  { company_code: 'S001', period: '2026-01', basis: 'DOCUMENT', currency: 'BHD', entry_class: 'NON_CASH_21', lines: 1, total: '11.000' },
  { company_code: 'S001', period: '2026-02', basis: 'DOCUMENT', currency: 'BHD', entry_class: 'VENDOR_PAYMENT', lines: 1, total: '-110.000' },
  { company_code: 'S001', period: '2026-03', basis: 'DOCUMENT', currency: 'BHD', entry_class: 'DOWN_PAYMENT', lines: 1, total: '44.000' },
  { company_code: 'S001', period: '2026-04', basis: 'DOCUMENT', currency: 'BHD', entry_class: 'UNCLASSIFIED', lines: 1, total: '200.000' },
  { company_code: 'S001', period: '2026-05', basis: 'DOCUMENT', currency: 'BHD', entry_class: 'NON_CASH_21', lines: 1, total: '5.500' },
  { company_code: 'S001', period: '2026-01', basis: 'LOCAL', currency: 'JPY', entry_class: 'VENDOR_PAYMENT', lines: 1, total: '1100' },
  { company_code: 'S001', period: '2026-01', basis: 'LOCAL', currency: 'JPY', entry_class: 'NON_CASH_21', lines: 1, total: '110' },
  { company_code: 'S001', period: '2026-02', basis: 'LOCAL', currency: 'JPY', entry_class: 'VENDOR_PAYMENT', lines: 1, total: '-1100' },
  { company_code: 'S001', period: '2026-03', basis: 'LOCAL', currency: 'JPY', entry_class: 'DOWN_PAYMENT', lines: 1, total: '440' },
  { company_code: 'S001', period: '2026-04', basis: 'LOCAL', currency: 'JPY', entry_class: 'UNCLASSIFIED', lines: 1, total: '2000' },
  { company_code: 'S002', period: '2026-01', basis: 'DOCUMENT', currency: 'JPY', entry_class: 'VENDOR_PAYMENT', lines: 1, total: '1100' },
  { company_code: 'S002', period: '2026-01', basis: 'LOCAL', currency: 'BHD', entry_class: 'VENDOR_PAYMENT', lines: 1, total: '0.110' },
  { company_code: 'S002', period: '2026-02', basis: 'DOCUMENT', currency: 'JPY', entry_class: 'VENDOR_PAYMENT', lines: 1, total: '2200' },
  { company_code: 'S002', period: '2026-02', basis: 'LOCAL', currency: 'BHD', entry_class: 'VENDOR_PAYMENT', lines: 1, total: '0.220' },
];

const { db, call, stop } = await startServer({
  viewer: { roles: ['DASH_Viewer'] },
  limited: { roles: ['DASH_Viewer'] },
});
after(stop);
await grant(db, 'viewer', 'S001', 'S002');
await grant(db, 'limited', 'S001');

const summary = (user, args) => call(user, `paid/summary(${args})`);
const shown = (totals) => totals.map((t) => `${t.basis}|${t.company_code}|${t.currency}|${t.total}|${t.lines}`).sort();

// Builds the synthetic paid rows plus one key-21-only month, then checks and publishes them.
async function publish() {
  const load_id = await loadSynthetic(db, 'paid');
  await buildPaid(db, load_id);
  await db.run(cds.ql.INSERT.into('jod.core.PaidLines').entries({
    load_id, company_code: 'S001', basis: 'DOCUMENT', currency: 'BHD', month: '2026-05', entry_class: 'NON_CASH_21',
    source_year: '2026', payment_key: '1500000099', line_key: '001', event_key: '1500000099', amount: '5.500000',
  }));
  const staged = await stagePaid(db, load_id, controls, classControls);
  assert.equal(staged.status, 'checked');
  await publishPaid(db, staged.version);
  return staged.version;
}

test('not published: 424 SourceNotPublished, never zero', async () => {
  const { status, body } = await summary('viewer', "companies='S001'");
  assert.equal(status, 424);
  assert.equal(body.error.code, 'SourceNotPublished');
});

test('ready: live version, covered months and exact per-company/basis/currency totals', async () => {
  const version = await publish();
  const { status, body } = await summary('viewer', "companies='S001,S002',date_from=2026-01-01,date_to=2026-01-31");
  assert.equal(status, 200, JSON.stringify(body));
  assert.equal(body.readiness, 'ready');
  assert.equal(body.version, version);
  assert.deepEqual([body.covered_from, body.covered_to, body.not_published], ['2026-01', '2026-05', []]);
  assert.deepEqual(shown(body.totals), [
    'DOCUMENT|S001|BHD|110.000|1',
    'DOCUMENT|S002|JPY|1100|1',
    'LOCAL|S001|JPY|1100|1',
    'LOCAL|S002|BHD|0.110|1',
  ].sort(), 'BHD keeps 3 decimals, JPY 0; currencies, companies and bases stay separate');
  for (const total of body.totals) {
    assert.deepEqual(Object.keys(total).sort(), ['basis', 'company_code', 'currency', 'lines', 'total']);
  }
});

test('reversal nets within the range on its own event month', async () => {
  const janFeb = await summary('viewer', "companies='S001',date_from=2026-01-01,date_to=2026-02-28");
  assert.deepEqual(shown(janFeb.body.totals), [
    'DOCUMENT|S001|BHD|0.000|2',
    'LOCAL|S001|JPY|0|2',
  ].sort());
  const feb = await summary('viewer', "companies='S001',date_from=2026-02-10,date_to=2026-02-20");
  assert.deepEqual(shown(feb.body.totals), [
    'DOCUMENT|S001|BHD|-110.000|1',
    'LOCAL|S001|JPY|-1100|1',
  ].sort(), 'full dates map to their event month');
});

test('down-payment-only group has no Paid total and is omitted', async () => {
  const { body } = await summary('viewer', "companies='S001',date_from=2026-03-01,date_to=2026-03-31");
  assert.deepEqual([body.readiness, body.totals], ['no-data', []]);
});

test('settlement-only and key-21-only groups keep an observed zero Paid total', async () => {
  for (const month of ['2026-04', '2026-05']) {
    const { body } = await summary('viewer', `companies='S001',date_from=${month}-01,date_to=${month}-28`);
    assert.equal(body.readiness, 'ready', month);
    const expected = month === '2026-04'
      ? ['DOCUMENT|S001|BHD|0.000|0', 'LOCAL|S001|JPY|0|0']
      : ['DOCUMENT|S001|BHD|0.000|0'];
    assert.deepEqual(shown(body.totals), expected.sort(), month);
  }
});

test('full range: vendor payments only, with non-cash, settlement and down payment left out', async () => {
  const { body } = await summary('viewer', "companies='S001,S002',date_from=2026-01-01,date_to=2026-05-31");
  assert.deepEqual(shown(body.totals), [
    'DOCUMENT|S001|BHD|0.000|2',
    'DOCUMENT|S002|JPY|3300|2',
    'LOCAL|S001|JPY|0|2',
    'LOCAL|S002|BHD|0.330|2',
  ].sort());
});

test('date range: partial past covered months and wrong-period outside them', async () => {
  const earlier = await summary('viewer', "companies='S001',date_from=2025-12-01,date_to=2026-01-31");
  assert.equal(earlier.body.readiness, 'partial');
  assert.deepEqual([earlier.body.covered_from, earlier.body.covered_to], ['2026-01', '2026-05']);
  assert.deepEqual(shown(earlier.body.totals), [
    'DOCUMENT|S001|BHD|110.000|1',
    'LOCAL|S001|JPY|1100|1',
  ].sort());

  const later = await summary('viewer', "companies='S001',date_from=2026-05-01,date_to=2026-12-31");
  assert.equal(later.body.readiness, 'partial');
  assert.deepEqual(shown(later.body.totals), ['DOCUMENT|S001|BHD|0.000|0']);

  const outside = await summary('viewer', "companies='S001',date_from=2024-01-01,date_to=2024-12-31");
  assert.deepEqual([outside.body.readiness, outside.body.totals], ['wrong-period', []]);
  assert.deepEqual([outside.body.covered_from, outside.body.covered_to], ['2026-01', '2026-05']);
});

test('scope first: an ungranted company is 403, the viewer role is allowed, dates are checked', async () => {
  assert.equal((await summary('limited', "companies='S002'")).status, 403);
  assert.equal((await summary('limited', "companies='S001'")).status, 200);
  assert.equal((await summary('limited', "companies='S001',date_from=2026-01-01")).status, 400);
  assert.equal((await summary('limited', "companies='S001',date_from=2026-02-01,date_to=2026-01-01")).status, 400);
});

test('the summary query is recorded in the audit trail', async () => {
  const events = () => db.run(cds.ql.SELECT.from('jod.audit.Events').where({
    user_id: 'limited', action: 'query', subject: 'PaidService.summary',
  }));
  const before = new Set((await events()).map((row) => row.ID));
  assert.equal((await summary('limited', "companies='S001'")).status, 200);
  const added = (await events()).filter((row) => !before.has(row.ID));
  assert.equal(added.length, 1);
  assert.deepEqual(JSON.parse(added[0].filter), { companies: 'S001' });
});

// AUD-47: one period for all the chosen companies hides a company that ends earlier than the others.
test('covered dates are also given company by company, for the caller\'s companies only', async () => {
  const { body } = await summary('viewer', "companies='all'");
  const rows = (await call('viewer', 'paid/Lines?companies=all&$top=1000')).body.value;
  const expected = [...new Set(rows.map((row) => row.company_code))].sort().map((company_code) => {
    const dates = rows.filter((row) => row.company_code === company_code).map((row) => row.month).sort();
    return { company_code, covered_from: dates[0], covered_to: dates.at(-1) };
  });
  assert.ok(expected.length > 1);
  assert.deepEqual(body.company_dates, expected);
  // The field for all companies together is as before: the outer ends of these.
  assert.equal(body.covered_from, expected.map((c) => c.covered_from).sort()[0]);
  assert.equal(body.covered_to, expected.map((c) => c.covered_to).sort().at(-1));
  const fewer = (await summary('limited', "companies='all'")).body.company_dates.map((c) => c.company_code);
  assert.deepEqual(fewer, ['S001']);
});
