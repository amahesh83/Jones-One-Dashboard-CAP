// AUD-08: each published measure says which date it goes by, what that covers, when it was published and where its
// data came from, for the caller's own companies only.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test, { after } from 'node:test';
import cds from '@sap/cds';
import { buildCommitmentAgeing } from '../srv/core-commitment-ageing.ts';
import { publishCommitmentAgeing, stageCommitmentAgeing } from '../srv/commitment-ageing-publish.ts';
import { buildFiscalPeriods } from '../srv/core-fiscal.ts';
import { publishFiscalPeriods, stageFiscalPeriods } from '../srv/fiscal-publish.ts';
import { DATING } from '../srv/dating.ts';
import { grant, publishSynthetic, startServer } from './server.js';

const scenario = JSON.parse(readFileSync(new URL('../parity/open-commitment/input/scenario.json', import.meta.url), 'utf8'));
const expected = JSON.parse(readFileSync(new URL('../parity/commitment-ageing/expected.json', import.meta.url), 'utf8'));
const config = JSON.parse(readFileSync(new URL('../config/commitment-ageing.json', import.meta.url), 'utf8'));

const viewer = { roles: ['DASH_Viewer'] };
const { db, call, stop } = await startServer({ one: viewer, both: viewer, none: viewer });
after(stop);
await grant(db, 'one', 'S001');
await grant(db, 'both', 'S001', 'S002');
const { SELECT, INSERT, UPDATE } = cds.ql;
const dating = async (user, companies = 'all') => call(user, `information/dating(companies='${companies}')`);

async function publishAgeing() {
  const load_id = randomUUID();
  const row = { load_id, source: 'synthetic' };
  await db.run(INSERT.into('jod.raw.Loads').entries({ ...row, client: '300', loaded_at: '2026-05-02T10:00:00.000Z' }));
  await db.run(INSERT.into('jod.raw.T001').entries(Object.entries(scenario.company_currencies)
    .map(([BUKRS, WAERS]) => ({ ...row, MANDT: '300', BUKRS, WAERS, BUTXT: `Synthetic ${BUKRS}` }))));
  await db.run(INSERT.into('jod.raw.TCURX').entries(Object.entries(scenario.currency_decimals)
    .map(([CURRKEY, CURRDEC]) => ({ ...row, CURRKEY, CURRDEC }))));
  const built = await buildCommitmentAgeing(db, load_id, scenario.rows, {
    currency_decimals: scenario.currency_decimals, company_currencies: scenario.company_currencies,
    controls: scenario.controls.map(([basis, company_code, currency, count, total]) => ({ basis, company_code, currency, count, total })),
    progress_controls: scenario.progress_controls.map(([basis, company_code, currency, received, invoiced]) =>
      ({ basis, company_code, currency, received, invoiced })),
    settings: { ...scenario.settings, categories: [...scenario.settings.categories], included_states: [...scenario.settings.included_states] },
    companies: [...scenario.companies], business_date: expected.business_date, time_zone: expected.time_zone, ageing: { ...config },
  });
  const staged = await stageCommitmentAgeing(db, load_id, built);
  assert.equal(staged.problem, '');
  await publishCommitmentAgeing(db, staged.version);
}

test('every published measure has a dating rule, and every column it names exists', () => {
  const published = new Set(Object.values(cds.model.definitions).map((d) => d['@jod.measure']).filter(Boolean));
  assert.deepEqual([...published].sort(), Object.keys(DATING).sort());
  for (const [measure, spec] of Object.entries(DATING)) {
    if (!spec.entity) continue;
    const elements = cds.model.definitions[spec.entity]?.elements;
    assert.ok(elements, `${measure}: ${spec.entity}`);
    for (const column of [spec.from, spec.to, spec.asOf].filter(Boolean)) assert.ok(elements[column], `${measure}: ${column}`);
    assert.ok(elements.load_id && elements.company_code, measure);
  }
});

test('nothing published is an empty list, not an error', async () => {
  const { status, body } = await dating('one');
  assert.equal(status, 200, JSON.stringify(body));
  assert.deepEqual([body.mixed_loads, body.measures], [false, []]);
});

test('each measure is dated by its own date, and a mix of loads is said', async () => {
  const version = await publishSynthetic(db);
  const [batch] = await db.run(SELECT.from('jod.mart.Versions').where({ measure: 'invoiced', version }));
  const [load] = await db.run(SELECT.from('jod.raw.Loads').where({ load_id: batch.load_id }));
  // A later posting in the other company: it is in that company's coverage and in no one else's.
  await db.run(UPDATE('jod.core.InvoiceLines').set({ posting_date: '2026-04-30' }).where({ load_id: batch.load_id, company_code: 'S002' }));
  await buildFiscalPeriods(db, batch.load_id, ['S001', 'S002'].map((companyCode) => ({
    companyCode, fiscalYearVariant: 'SYNTHETIC',
    periods: [{ fiscalYear: '2026', period: 1, startDate: '2026-01-01', endDate: '2026-12-31', special: false }],
  })));
  const controls = new Map();
  for (const row of await db.run(SELECT.from('jod.core.FiscalPeriodTotals').where({ load_id: batch.load_id }))) {
    const key = `${row.company_code}/${row.basis}/${row.currency}`;
    const item = controls.get(key) ?? { company_code: row.company_code, period: '2026-01', basis: row.basis, currency: row.currency, lines: 0, total: 0 };
    item.lines += row.lines;
    item.total += Number(row.total);
    controls.set(key, item);
  }
  const fiscal = await stageFiscalPeriods(db, batch.load_id, [...controls.values()].map((c) => ({ ...c, total: String(c.total) })));
  assert.equal(fiscal.problem, '');
  await publishFiscalPeriods(db, fiscal.version);

  const oneLoad = (await dating('both')).body;
  assert.equal(oneLoad.mixed_loads, false);
  await publishAgeing();
  const answer = (await dating('one')).body;
  assert.equal(answer.mixed_loads, true);
  const of = Object.fromEntries(answer.measures.map((m) => [m.measure, m]));
  assert.deepEqual(Object.keys(of).sort(), ['commitment-ageing', 'fiscal-periods', 'invoiced']);
  const [active] = await db.run(SELECT.from('jod.mart.Active').where({ measure: 'invoiced' }));
  assert.deepEqual(of.invoiced, {
    measure: 'invoiced', version, date_basis: 'posting date', effective_date: null,
    covered_from: of.invoiced.covered_from, covered_to: of.invoiced.covered_to,
    published_at: active.changed_at, loaded_at: load.loaded_at, source: 'synthetic',
  });
  assert.ok(of.invoiced.covered_from.startsWith('2026-01') && of.invoiced.covered_to.startsWith('2026-01'), JSON.stringify(of.invoiced));
  assert.equal((await dating('both')).body.measures.find((m) => m.measure === 'invoiced').covered_to, '2026-04-30');
  assert.deepEqual([of['commitment-ageing'].effective_date, of['commitment-ageing'].covered_from, of['commitment-ageing'].loaded_at],
    [expected.business_date, null, '2026-05-02T10:00:00.000Z']);
  assert.deepEqual([of['fiscal-periods'].covered_from, of['fiscal-periods'].covered_to], ['2026-01', '2026-01']);
});

test('only the caller\'s companies: none granted is refused, another company cannot be asked for', async () => {
  assert.equal((await dating('none')).status, 403);
  assert.equal((await dating('one', 'S002')).status, 403);
  assert.equal((await dating(null)).status, 401);
});
