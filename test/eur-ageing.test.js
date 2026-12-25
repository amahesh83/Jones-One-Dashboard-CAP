// Commitment Ageing in group currency EUR (decisions 37 and 38): each open line at the rate of the business date, added
// into the age bands, the views held to the administrator's rate type and the exports. Made-up rates and orders only.
import assert from 'node:assert/strict';
import test, { after } from 'node:test';
import cds from '@sap/cds';
import { AGEING_SETTINGS } from '../load/run-now.ts';
import { loadSynthetic } from '../load/synthetic.ts';
import { publishCommitmentAgeing, stageCommitmentAgeing } from '../srv/commitment-ageing-publish.ts';
import { buildCommitmentAgeingFromLoad } from '../srv/core-commitment-ageing.ts';
import { openLedgerInput } from '../srv/core-open-commitment.ts';
import { calculateCommitmentAgeing } from '../srv/measures/commitmentAgeing.ts';
import { addDecimal, parseDecimal, toFixedDecimal } from '../srv/measures/decimal.ts';
import { grant, startServer } from './server.js';

const viewer = { roles: ['DASH_Viewer'] };
const { db, call, stop } = await startServer({ alice: viewer, bob: viewer, root: { roles: ['DASH_Viewer', 'DASH_Admin'] } });
after(stop);
const { INSERT, SELECT, UPDATE } = cds.ql;
await grant(db, 'alice', 'S003');
await grant(db, 'bob', 'S003', 'S004');

const gdatu = (day) => String(99_999_999 - Number(day));
const when = { business_date: '2026-12-31', time_zone: 'Europe/London', ageing: AGEING_SETTINGS };

// The source's net, progress and open totals, worked out from the ledger rows: the age bands are what is under test.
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
  const controls = {
    controls: all.map((g) => ({ basis: g.basis, company_code: g.company_code, currency: g.currency, count: g.count,
      total: fixed(g.total, g.currency) })),
    progress_controls: all.map((g) => ({ basis: g.basis, company_code: g.company_code, currency: g.currency,
      received: fixed(g.received, g.currency), invoiced: fixed(g.invoiced, g.currency) })),
  };
  const open = calculateCommitmentAgeing(rows, { ...controls, ...base, ...when }).groups.map((g) => ({
    company_code: g.company_code, basis: g.basis, currency: g.currency, lines: g.lines, total: g.open_commitment,
  }));
  return { controls, open };
}

// S003 keeps its books in EUR; S004 keeps them in BHD and orders in BHD, or in `ordersIn`.
async function publish({ rates = true, damage, ordersIn = 'BHD', more = [] } = {}) {
  const load_id = await loadSynthetic(db, 'committed');
  await db.run(UPDATE('jod.raw.T001').set({ WAERS: 'BHD' }).where({ load_id, MANDT: '300', BUKRS: 'S004' }));
  await db.run(UPDATE('jod.raw.EKKO').set({ WAERS: ordersIn, ...(ordersIn === 'BHD' ? {} : { WKURS: '0.4' }) })
    .where({ load_id, MANDT: '300', EBELN: '4500000092' }));
  // The order's own rate into company currency, which a line in a foreign currency needs.
  if (ordersIn !== 'BHD') {
    await db.run(INSERT.into('jod.raw.TCURF').entries({
      load_id, source: 'synthetic', MANDT: '300', KURST: 'M', FCURR: ordersIn, TCURR: 'BHD', GDATU: gdatu('20260101'), FFACT: 1, TFACT: 1,
    }));
  }
  for (const [KURST, FCURR, UKURS] of more) {
    await db.run(INSERT.into('jod.raw.TCURR').entries({
      load_id, source: 'synthetic', MANDT: '300', KURST, FCURR, TCURR: 'EUR', GDATU: gdatu('20260101'), UKURS, FFACT: 1, TFACT: 1,
    }));
  }
  // The made-up orders expect no invoice; an open line needs one.
  await db.run(UPDATE('jod.raw.EKPO').set({ REPOS: 'X' }).where({ load_id }));
  if (rates) {
    // The rate changes on the last day of the year: the key date takes the new one, not that of the order date.
    for (const [from, UKURS] of [['20260101', '2.5'], ['20261231', '2']]) {
      await db.run(INSERT.into('jod.raw.TCURR').entries({
        load_id, source: 'synthetic', MANDT: '300', KURST: 'EURX', FCURR: 'BHD', TCURR: 'EUR', GDATU: gdatu(from),
        UKURS, FFACT: 1, TFACT: 1,
      }));
    }
  }
  const { rows, base } = await openLedgerInput(db, load_id, '2026');
  const { controls, open } = sourceTotals(rows, base);
  const built = await buildCommitmentAgeingFromLoad(db, load_id, '2026', controls, when, open);
  if (damage) await damage(load_id);
  const staged = await stageCommitmentAgeing(db, load_id, built);
  assert.deepEqual([staged.status, staged.problem], ['checked', '']);
  await publishCommitmentAgeing(db, staged.version);
  return { load_id, version: staged.version };
}

const inEur = (user, more = '') => call(user,
  `commitment-ageing/GroupsEur?companies=all&$orderby=company_code,bucket${more}`);
const set = (value) => call('root', 'settings/set', {
  method: 'POST', headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ name: 'currency.eur_rate_type', value: JSON.stringify(value) }),
});
const states = (version) => db.run(SELECT.from('jod.mart.EurStatus').where({ measure: 'commitment-ageing', version }))
  .then((rows) => rows.map((row) => `${row.rate_type} ${row.state}`).sort());

test('a load without rates shows no EUR status, and company currency as before', async () => {
  const { version } = await publish({ rates: false });
  assert.deepEqual(await states(version), []);
  const answer = await inEur('bob');
  assert.deepEqual([answer.status, answer.body.error.code], [424, 'EurNotAvailable']);
  assert.equal((await call('bob', 'commitment-ageing/Groups?companies=all')).status, 200);
});

test('each open line is converted at the business date and added into its age band', async () => {
  const { version, load_id } = await publish();
  assert.deepEqual(await states(version), ['EURX ready', 'M incomplete', 'P incomplete']);
  const plain = (await call('bob', 'commitment-ageing/Groups?companies=all')).body.value
    .filter((row) => row.basis === 'LOCAL');
  const { body } = await inEur('bob');
  assert.equal(body.value.length, plain.length, 'one EUR band for each company currency band');
  const local = (company) => plain.filter((row) => row.company_code === company)
    .reduce((sum, row) => sum + Number(row.open_commitment), 0);
  const eur = (company) => body.value.filter((row) => row.company_code === company)
    .reduce((sum, row) => sum + Number(row.amount_eur), 0);
  // A company with books in EUR keeps its books amounts; the BHD company converts at the rate of 31 December.
  assert.equal(eur('S003'), local('S003'));
  assert.equal(eur('S004'), local('S004') * 2);
  assert.ok(local('S004') > 0);
  assert.deepEqual([...new Set(body.value.map((row) => `${row.currency} ${row.rate_type} ${row.eur_status}`))],
    ['EUR EURX ready']);
  const lines = (await call('bob', 'commitment-ageing/LinesEur?companies=S004')).body.value;
  assert.equal(lines.reduce((sum, row) => sum + Number(row.amount_eur), 0), eur('S004'), 'the lines add up to the bands');
  assert.deepEqual([...new Set(lines.map((row) => row.eur_date))], ['2026-12-31']);
  assert.deepEqual([...new Set(lines.map((row) => `${Number(row.rate)} ${row.rate_valid_from} ${row.rate_type_used}`))],
    ['2 2026-12-31 EURX'], 'the rate of the business date');
  assert.equal((await call('bob', 'commitment-ageing/LinesEur?companies=all')).status, 400, 'one company at a time');
  assert.deepEqual([...new Set((await inEur('alice')).body.value.map((row) => row.company_code))], ['S003']);
  const gaps = await db.run(SELECT.from('jod.core.EurGaps').where({ load_id, rate_type: 'M' }));
  assert.deepEqual([...new Set(gaps.map((gap) => `${gap.measure} ${gap.company_code} ${gap.currency}`))],
    ['commitment-ageing S004 BHD']);
});

test('the reader gets the set rate type, and the files name it and the date rule', async () => {
  const { version } = await publish();
  const stale = await inEur('bob', '&expected_rate_type=M');
  assert.deepEqual([stale.status, stale.body.error.code], [409, 'RateTypeChanged']);
  assert.equal((await set('M')).status, 204);
  const none = (await inEur('bob')).body.value.filter((row) => row.company_code === 'S004');
  assert.ok(none.length);
  for (const row of none) assert.deepEqual([row.amount_eur, row.eur_status], [null, 'none']);
  const bands = await call('bob', `commitment-ageing/exportGroupsEur(companies='all',format='csv',expected_version=${version})`);
  assert.equal(bands.status, 200, String(bands.body));
  const lines = await call('bob', `commitment-ageing/exportLinesEur(companies='S004',format='csv',expected_version=${version})`);
  assert.equal(lines.status, 200, String(lines.body));
  for (const file of [bands, lines]) {
    for (const part of [/rate_type,M/, /date_rule,rate at key date/]) assert.match(file.body, part);
  }
  assert.equal((await set('EURX')).status, 204);
});

test('a failed check holds EUR back, and company currency is still published', async () => {
  for (const damage of [
    (load_id) => db.run(UPDATE('jod.core.CommitmentAgeingGroupsEur').set({ open_commitment: '1' })
      .where({ load_id, company_code: 'S004' })),
    (load_id) => db.run(UPDATE('jod.core.CommitmentAgeingLines').set({ eur_eurx: '1' })
      .where({ load_id, company_code: 'S003' })),
  ]) {
    await publish({ damage });
    const held = await inEur('bob');
    assert.deepEqual([held.status, held.body.error.code], [424, 'EurHeldBack']);
    assert.equal((await call('bob', 'commitment-ageing/Groups?companies=all')).status, 200);
  }
});

test('a document in a third currency is converted from that currency, at the rate of the set type', async () => {
  const { load_id } = await publish({ ordersIn: 'USD', more: [['EURX', 'USD', '0.8'], ['M', 'USD', '0.6'], ['P', 'USD', '0.7']] });
  const stored = await db.run(SELECT.from('jod.core.CommitmentAgeingLines').where({ load_id, company_code: 'S004' }));
  assert.ok(stored.length, 'S004 has an open line');
  for (const [rate_type, rate] of [['P', 0.7], ['M', 0.6], ['EURX', 0.8]]) {
    assert.equal((await set(rate_type)).status, 204);
    const { body } = await call('bob', 'commitment-ageing/LinesEur?companies=S004');
    assert.deepEqual(body.value.map((row) => [row.rate_type, row.original_currency, Number(row.original_amount), Number(row.amount_eur), Number(row.rate)]),
      stored.map((line) => [rate_type, 'USD', Number(line.open_document), Math.round(Number(line.open_document) * rate * 100) / 100, rate]),
      rate_type);
  }
});
