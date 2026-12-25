// Open Commitment in group currency EUR (decisions 37 and 38): what each open line of the year still has open, at the
// rate of the key date, with an order in a third currency. Made-up rates and orders only.
import assert from 'node:assert/strict';
import test, { after } from 'node:test';
import cds from '@sap/cds';
import { AGEING_SETTINGS } from '../load/run-now.ts';
import { loadSynthetic } from '../load/synthetic.ts';
import { buildCommitmentAgeingFromLoad } from '../srv/core-commitment-ageing.ts';
import { buildOpenCommitmentFromLoad, openLedgerInput } from '../srv/core-open-commitment.ts';
import { publishOpenCommitment, stageOpenCommitment } from '../srv/open-commitment-publish.ts';
import { addDecimal, parseDecimal, toFixedDecimal } from '../srv/measures/decimal.ts';
import { grant, startServer } from './server.js';

const viewer = { roles: ['DASH_Viewer'] };
const { db, call, stop } = await startServer({ alice: viewer, bob: viewer, root: { roles: ['DASH_Viewer', 'DASH_Admin'] } });
after(stop);
const { INSERT, SELECT, UPDATE } = cds.ql;
await grant(db, 'alice', 'S003');
await grant(db, 'bob', 'S003', 'S004');

const gdatu = (day) => String(99_999_999 - Number(day));
const set = (value) => call('root', 'settings/set', {
  method: 'POST', headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ name: 'currency.eur_rate_type', value: JSON.stringify(value) }),
});

// The source's net and progress totals, worked out from the ledger rows: the EUR figures are what is under test.
function sourceTotals(rows, base) {
  const sums = new Map();
  const zero = parseDecimal('0');
  for (const row of rows) {
    for (const [basis, currency, net, received, invoiced] of [
      ['DOCUMENT', row.currency_document, row.net_document, row.received_document, row.invoiced_document],
      ['LOCAL', row.currency_local, row.net_local, row.received_local, row.invoiced_local],
    ]) {
      const key = [basis, row.company_code, currency].join('\0');
      const group = sums.get(key) ?? { basis, company_code: row.company_code, currency, count: 0, total: zero,
        received: zero, invoiced: zero };
      group.count += 1;
      group.total = addDecimal(group.total, parseDecimal(net));
      group.received = addDecimal(group.received, parseDecimal(received));
      group.invoiced = addDecimal(group.invoiced, parseDecimal(invoiced));
      sums.set(key, group);
    }
  }
  const fixed = (value, currency) => toFixedDecimal(value, base.currency_decimals[currency]);
  const all = [...sums.values()];
  return {
    controls: all.map((g) => ({ basis: g.basis, company_code: g.company_code, currency: g.currency, count: g.count,
      total: fixed(g.total, g.currency) })),
    progress_controls: all.map((g) => ({ basis: g.basis, company_code: g.company_code, currency: g.currency,
      received: fixed(g.received, g.currency), invoiced: fixed(g.invoiced, g.currency) })),
  };
}

// S003 keeps its books in EUR. S004 keeps them in BHD and here orders in USD, a third currency, whose P rate is not
// its EURX rate. The rate changes on the last day of the year: the key date takes the new one.
const RATES = [
  ['EURX', 'USD', '20260101', '0.9'], ['EURX', 'USD', '20261231', '0.8'], ['M', 'USD', '20260101', '0.6'],
  ['P', 'USD', '20260101', '0.7'], ['EURX', 'BHD', '20260101', '2.5'],
];
async function publish({ rates = RATES } = {}) {
  const load_id = await loadSynthetic(db, 'committed');
  await db.run(UPDATE('jod.raw.T001').set({ WAERS: 'BHD' }).where({ load_id, MANDT: '300', BUKRS: 'S004' }));
  await db.run(UPDATE('jod.raw.EKKO').set({ WAERS: 'USD', WKURS: '0.4' }).where({ load_id, MANDT: '300', EBELN: '4500000092' }));
  await db.run(UPDATE('jod.raw.EKPO').set({ REPOS: 'X' }).where({ load_id }));
  // The order's own rate into company currency, which a line in a foreign currency needs.
  await db.run(INSERT.into('jod.raw.TCURF').entries({
    load_id, source: 'synthetic', MANDT: '300', KURST: 'M', FCURR: 'USD', TCURR: 'BHD', GDATU: gdatu('20260101'), FFACT: 1, TFACT: 1,
  }));
  for (const [KURST, FCURR, from, UKURS] of rates) {
    await db.run(INSERT.into('jod.raw.TCURR').entries({
      load_id, source: 'synthetic', MANDT: '300', KURST, FCURR, TCURR: 'EUR', GDATU: gdatu(from), UKURS, FFACT: 1, TFACT: 1,
    }));
  }
  const { rows, base } = await openLedgerInput(db, load_id, '2026');
  await db.run(UPDATE('jod.load.LoadHeader').set({ year: '2026' }).where({ load_id }));
  const controls = sourceTotals(rows, base);
  const listed = await buildOpenCommitmentFromLoad(db, load_id, '2026', controls);
  const open = (await db.run(SELECT.from('jod.core.OpenCommitmentGroups').where({ load_id }))).map((group) => ({
    company_code: group.company_code, period: 'ALL', basis: group.basis, currency: group.currency,
    lines: group.line_count, total: String(group.open_commitment),
  }));
  const staged = await stageOpenCommitment(db, load_id, open, listed);
  assert.deepEqual([staged.status, staged.problem], ['checked', '']);
  await publishOpenCommitment(db, staged.version);
  return { load_id, version: staged.version, controls, open };
}

test('a line that Commitment Ageing also holds has the same EUR amounts there (E6)', async () => {
  const { load_id, controls, open } = await publish();
  await buildCommitmentAgeingFromLoad(db, load_id, '2026', controls,
    { business_date: '2026-12-31', time_zone: 'Europe/London', ageing: AGEING_SETTINGS },
    open.map(({ company_code, basis, currency, lines, total }) => ({ company_code, basis, currency, lines, total })));
  const eurOf = async (table) => Object.fromEntries((await db.run(SELECT.from(table).where({ load_id })))
    .map((line) => [`${line.company_code} ${line.document_key} ${line.line_key}`,
      [line.eur_eurx, line.eur_m, line.eur_p, line.eur_original_currency, line.eur_date].map(String)]));
  const ageing = await eurOf('jod.core.CommitmentAgeingLines');
  const own = await eurOf('jod.core.OpenCommitmentEurLines');
  assert.ok(Object.keys(ageing).length >= 2);
  for (const [key, value] of Object.entries(ageing)) assert.deepEqual(own[key], value, key);
});

const ask = (user, more = '') => call(user, `open-commitment/summary(companies='all',currency_view='EUR'${more})`);

test('a load without rates gives no EUR figure, and company currency as before', async () => {
  await publish({ rates: [] });
  const eur = await ask('bob');
  assert.equal(eur.status, 424, JSON.stringify(eur.body));
  const local = await call('bob', "open-commitment/summary(companies='all')");
  assert.deepEqual([local.status, local.body.key_date, local.body.ledger_year, !local.body.eur],
    [200, '2026-12-31', '2026', true]);
});

test('each open line is converted at the key date from its document currency, at the set rate type', async () => {
  const { load_id, version } = await publish();
  const lines = await db.run(SELECT.from('jod.core.OpenCommitmentEurLines').where({ load_id }).orderBy('company_code'));
  const third = lines.filter((line) => line.company_code === 'S004');
  assert.ok(third.length, 'S004 has an open line');
  for (const line of third) {
    assert.deepEqual([line.currency_document, line.currency_local, line.eur_original_currency, line.eur_date],
      ['USD', 'BHD', 'USD', '2026-12-31']);
    for (const [column, rate] of [['eur_eurx', 0.8], ['eur_m', 0.6], ['eur_p', 0.7]]) {
      assert.equal(Number(line[column]), Math.round(Number(line.open_document) * rate * 100) / 100, column);
    }
  }
  const sumOf = (rows, field) => toFixedDecimal(rows.reduce((total, row) => addDecimal(total, parseDecimal(String(row[field]))),
    parseDecimal('0')), 2);

  for (const [rate_type, column] of [['EURX', 'eur_eurx'], ['P', 'eur_p']]) {
    assert.equal((await set(rate_type)).status, 204);
    const { status, body } = await ask('bob', `,expected_version=${version}`);
    assert.equal(status, 200, JSON.stringify(body));
    assert.deepEqual([body.eur.rate_type, body.eur.date_rule, body.key_date, body.readiness],
      [rate_type, 'rate at key date', '2026-12-31', 'ready']);
    assert.deepEqual(body.totals.map((row) => [row.company_code, row.currency, row.total, row.lines, row.state]),
      ['S003', 'S004'].map((company) => {
        const held = lines.filter((line) => line.company_code === company);
        return [company, 'EUR', sumOf(held, column), held.length, 'ready'];
      }));
    assert.equal(body.eur.total, sumOf(lines, column));
    const groups = (await call('bob', 'open-commitment/GroupsEur?companies=all')).body.value;
    assert.equal(sumOf(groups, 'amount_eur'), sumOf(lines, column), rate_type);
    assert.deepEqual([...new Set(groups.map((row) => row.rate_type))], [rate_type]);
  }
  assert.equal((await set('EURX')).status, 204);
  assert.equal((await ask('bob', ",expected_rate_type='M'")).status, 409);
  assert.equal((await ask('bob', ',expected_version=0')).status, 409);
  const own = (await ask('alice')).body;
  assert.deepEqual(own.totals.map((row) => row.company_code), ['S003']);

  const file = await call('bob', `open-commitment/exportGroupsEur(companies='all',format='csv',expected_version=${version})`);
  assert.equal(file.status, 200, String(file.body));
  for (const line of [/rate_type,EURX/, /date_rule,rate at key date/]) assert.match(file.body, line);
});

test('a line without a rate is counted and named, never zero', async () => {
  // No M rate for the order's currency: nothing else is taken in its place.
  await publish({ rates: RATES.filter(([type]) => type !== 'M') });
  assert.equal((await set('M')).status, 204);
  const { status, body } = await ask('bob');
  assert.equal(status, 200, JSON.stringify(body));
  const s004 = body.totals.find((row) => row.company_code === 'S004');
  assert.deepEqual([s004.total, s004.state, s004.lines_without_rate], [null, 'none', s004.lines]);
  assert.equal(body.eur.state, 'incomplete');
  assert.deepEqual([...new Set(body.eur.not_converted.map((row) => `${row.currency} ${row.reason}`))], ['USD no_rate']);
  assert.equal((await set('EURX')).status, 204);
});
