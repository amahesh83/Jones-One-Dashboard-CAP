// The Open Commitment card: readiness, live version and totals across categories per currency.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test, { after } from 'node:test';
import cds from '@sap/cds';
import { buildOpenCommitment } from '../srv/core-open-commitment.ts';
import { formatAmount } from '../srv/invoiced.ts';
import { addDecimal, parseDecimal, toFixedDecimal } from '../srv/measures/decimal.ts';
import { publishOpenCommitment, stageOpenCommitment } from '../srv/open-commitment-publish.ts';
import { grant, startServer } from './server.js';

const scenario = JSON.parse(readFileSync(new URL('../parity/open-commitment/input/scenario.json', import.meta.url), 'utf8'));
const golden = JSON.parse(readFileSync(new URL('../parity/open-commitment/expected.json', import.meta.url), 'utf8'));

// Cross-category sums per company, basis and currency, as expectedControls in
// open-commitment-service.test.js, formatted in each currency's own places.
function expectedControls() {
  const grouped = new Map();
  for (const row of golden.groups) {
    const key = [row.company_code, row.basis, row.currency].join('\0');
    const group = grouped.get(key) ?? { company_code: row.company_code, period: 'ALL', basis: row.basis,
      currency: row.currency, lines: 0, total: '0' };
    group.lines += row.row_keys.length;
    group.total = toFixedDecimal(addDecimal(parseDecimal(group.total), parseDecimal(row.total)), 6);
    grouped.set(key, group);
  }
  return [...grouped.values()];
}

const { db, call, stop } = await startServer({
  viewer: { roles: ['DASH_Viewer'] },
  limited: { roles: ['DASH_Viewer'] },
});
after(stop);
// S003 is granted but holds no published data, so it comes back in not_published.
await grant(db, 'viewer', 'S001', 'S002', 'S003');
await grant(db, 'limited', 'S001');

const summary = (user, args) => call(user, `open-commitment/summary(${args})`);
const shown = (totals) => totals.map((t) => `${t.basis}|${t.company_code}|${t.currency}|${t.total}|${t.lines}`).sort();
const expectedShown = (companies) => expectedControls()
  .filter(({ company_code }) => companies.includes(company_code))
  .map(({ basis, company_code, currency, lines, total }) =>
    `${basis}|${company_code}|${currency}|${formatAmount(total, currency, scenario.currency_decimals)}|${lines}`)
  .sort();

async function seedLoad() {
  const load_id = randomUUID();
  await db.run(cds.ql.INSERT.into('jod.raw.Loads').entries({
    load_id, source: 'synthetic', client: '300', loaded_at: new Date().toISOString(),
  }));
  await db.run(cds.ql.INSERT.into('jod.raw.T001').entries(Object.entries(scenario.company_currencies)
    .map(([BUKRS, WAERS]) => ({ load_id, source: 'synthetic', MANDT: '300', BUKRS, WAERS, BUTXT: `Synthetic ${BUKRS}` }))));
  await db.run(cds.ql.INSERT.into('jod.raw.TCURX').entries(Object.entries(scenario.currency_decimals)
    .map(([CURRKEY, CURRDEC]) => ({ load_id, source: 'synthetic', CURRKEY, CURRDEC }))));
  return load_id;
}

const header = (load_id, year) => db.run(cds.ql.INSERT.into('jod.load.LoadHeader').entries(
  { load_id, year, client: '300', source: 'synthetic', plan: 'test', started_at: new Date().toISOString(), state: 'complete' }));

// Builds the canonical synthetic rows, then checks and publishes them. `year` is the load's, when it has one.
async function publish(year) {
  const load_id = await seedLoad();
  if (year !== undefined) await header(load_id, year);
  const options = {
    currency_decimals: scenario.currency_decimals,
    company_currencies: scenario.company_currencies,
    controls: scenario.controls.map(([basis, company_code, currency, count, total]) => ({ basis, company_code, currency, count, total })),
    progress_controls: scenario.progress_controls.map(([basis, company_code, currency, received, invoiced]) =>
      ({ basis, company_code, currency, received, invoiced })),
    settings: scenario.settings,
    companies: scenario.companies,
  };
  await buildOpenCommitment(db, load_id, scenario.rows, options);
  const staged = await stageOpenCommitment(db, load_id, expectedControls());
  assert.equal(staged.status, 'checked');
  await publishOpenCommitment(db, staged.version);
  return staged.version;
}

test('not published: 424 SourceNotPublished, never zero', async () => {
  const { status, body } = await summary('viewer', "companies='S001'");
  assert.equal(status, 424);
  assert.equal(body.error.code, 'SourceNotPublished');
});

test('ready: live version, null covered dates and cross-category totals per currency', async () => {
  const version = await publish();
  const { status, body } = await summary('viewer', "companies='S001,S002'");
  assert.equal(status, 200, JSON.stringify(body));
  assert.equal(body.readiness, 'ready');
  assert.equal(body.version, version);
  assert.deepEqual([body.covered_from, body.covered_to, body.not_published], [null, null, []]);
  assert.deepEqual(shown(body.totals), expectedShown(['S001', 'S002']),
    'categories summed within one company, basis and currency; BHD 3 places, JPY 0, EUR 2');
  for (const total of body.totals) {
    assert.deepEqual(Object.keys(total).sort(), ['basis', 'company_code', 'currency', 'lines', 'total']);
  }
});

test('lines are the summed stored line_count and totals cover every category', async () => {
  const { body } = await summary('viewer', "companies='S001'");
  assert.deepEqual(shown(body.totals), expectedShown(['S001']));
  assert.ok(shown(body.totals).includes('DOCUMENT|S001|BHD|138.125|10'),
    'PO 90.125 plus SCHEDULING_AGREEMENT 48.000, with 9 + 1 lines');
  assert.ok(shown(body.totals).includes('LOCAL|S001|JPY|17300|11'),
    'PO 12500 plus SCHEDULING_AGREEMENT 4800, with 10 + 1 lines');
});

test('one sum for each basis and currency over the chosen companies, of those the reader holds', async () => {
  for (const [user, companies] of [['viewer', ['S001', 'S002']], ['limited', ['S001']]]) {
    const { body } = await summary(user, "companies='all'");
    const added = new Map();
    for (const total of body.totals) {
      const key = `${total.basis}|${total.currency}`;
      const sum = added.get(key) ?? { amount: parseDecimal('0'), lines: 0 };
      added.set(key, { amount: addDecimal(sum.amount, parseDecimal(total.total)), lines: sum.lines + total.lines });
    }
    assert.deepEqual(body.currency_totals.map((t) => [`${t.basis}|${t.currency}`, Number(t.total), t.lines]),
      [...added].sort().map(([key, sum]) => [key, Number(toFixedDecimal(sum.amount, 6)), sum.lines]));
    assert.deepEqual([...new Set(body.totals.map((t) => t.company_code))].sort(), companies);
  }
});

test('a granted company the live version does not hold is not_published', async () => {
  const { status, body } = await summary('viewer', "companies='S001,S003'");
  assert.equal(status, 200, JSON.stringify(body));
  assert.equal(body.readiness, 'ready');
  assert.deepEqual(body.not_published, ['S003']);
  assert.deepEqual(shown(body.totals), expectedShown(['S001']));
});

test('scope first: an ungranted company is 403 and the viewer role is allowed', async () => {
  assert.equal((await summary('limited', "companies='S002'")).status, 403);
  assert.equal((await summary('limited', "companies='S001'")).status, 200);
});

test('ledger_year is the year of the load behind the live version, and null when it is not known', async () => {
  const ledgerYear = async () => (await summary('viewer', "companies='S001'")).body.ledger_year;
  assert.equal(await ledgerYear(), null, 'the live version is from a load without a header');
  await publish('2024');
  assert.equal(await ledgerYear(), '2024');
  // A newer load that is not published says nothing about the live figures.
  await header(await seedLoad(), '2031');
  assert.equal(await ledgerYear(), '2024');
  await publish('2023');
  assert.equal(await ledgerYear(), '2023');
  await publish('');
  assert.equal(await ledgerYear(), null, 'a year that is not four digits is unknown');
});

test('the summary query is recorded in the audit trail', async () => {
  const events = () => db.run(cds.ql.SELECT.from('jod.audit.Events').where({
    user_id: 'limited', action: 'query', subject: 'OpenCommitmentService.summary',
  }));
  const before = new Set((await events()).map((row) => row.ID));
  assert.equal((await summary('limited', "companies='S001'")).status, 200);
  const added = (await events()).filter((row) => !before.has(row.ID));
  assert.equal(added.length, 1);
  assert.deepEqual(JSON.parse(added[0].filter), { companies: 'S001' });
});
