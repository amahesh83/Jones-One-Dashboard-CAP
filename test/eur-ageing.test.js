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
async function publish({ rates = true, damage, ordersIn = 'BHD', more = [], finished } = {}) {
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
  if (finished) {
    const own = await db.run(SELECT.from('jod.raw.EKKO').columns('EBELN').where({ load_id, BUKRS: finished }));
    await db.run(UPDATE('jod.raw.EKPO').set({ EREKZ: 'X' }).where({ load_id, EBELN: { in: own.map((row) => row.EBELN) } }));
  }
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

test('one answer gives the bands of the chosen companies and their sums, in each currency view', async () => {
  const { version } = await publish();
  const ask = (user, more = '') => call(user, `commitment-ageing/summary(companies='all'${more})`);
  const { status, body } = await ask('bob');
  assert.equal(status, 200, JSON.stringify(body));
  assert.deepEqual([body.readiness, body.key_date, body.version], ['ready', '2026-12-31', version]);
  // Every band sum is the report's own.
  const groups = (await call('bob', 'commitment-ageing/Groups?companies=all')).body.value;
  const sumOf = (rows, field = 'open_commitment') => rows
    .reduce((total, row) => addDecimal(total, parseDecimal(String(row[field]))), parseDecimal('0'));
  const same = (text, value) => assert.equal(Number(text), Number(toFixedDecimal(value, 3)));
  for (const list of ['bands', 'totals', 'band_totals', 'currency_totals']) assert.ok(body[list].length, list);
  for (const row of [...body.bands, ...body.totals, ...body.band_totals, ...body.currency_totals]) {
    const held = groups.filter((group) => ['company_code', 'basis', 'currency', 'bucket']
      .every((key) => !row[key] || group[key] === row[key]));
    same(row.total, sumOf(held));
    assert.equal(row.lines, held.reduce((count, group) => count + group.lines, 0));
  }
  assert.deepEqual(body.coverage.map((row) => row.company_code), ['S003', 'S004']);
  assert.ok(!body.eur, 'no EUR part unless asked for');

  const own = (await ask('alice')).body;
  assert.deepEqual([...new Set([...own.bands, ...own.totals].map((row) => row.company_code))], ['S003']);
  assert.deepEqual(own.currency_totals.map((row) => row.lines),
    own.totals.map((row) => row.lines), 'nothing of another company in a sum');
  assert.equal((await ask('bob', ',expected_version=0')).status, 409);

  const eur = (await ask('bob', ",currency_view='EUR',expected_version=" + version)).body;
  assert.deepEqual(eur.currency_totals.map((row) => [row.currency, row.state]), [['EUR', 'ready']]);
  assert.deepEqual([eur.eur.rate_type, eur.eur.date_rule, eur.eur.total], ['EURX', 'rate at key date', eur.currency_totals[0].total]);
  const stored = (await call('bob', 'commitment-ageing/GroupsEur?companies=all')).body.value;
  for (const row of [...eur.bands, ...eur.totals, ...eur.band_totals]) {
    const held = stored.filter((group) => ['company_code', 'bucket'].every((key) => !row[key] || group[key] === row[key]));
    assert.equal(Number(row.total), Number(toFixedDecimal(sumOf(held, 'amount_eur'), 2)), `${row.company_code} ${row.bucket}`);
  }
  assert.equal((await ask('bob', ",currency_view='EUR',expected_rate_type='M'")).status, 409);

  // A reader's EUR sums hold their own companies only.
  const alice = (await ask('alice', ",currency_view='EUR'")).body;
  const s003 = eur.totals.find((row) => row.company_code === 'S003');
  assert.deepEqual([...new Set([...alice.bands, ...alice.totals, ...alice.eur.companies].map((row) => row.company_code))], ['S003']);
  assert.deepEqual(alice.currency_totals.map((row) => [row.total, row.lines]), [[s003.total, s003.lines]]);
  assert.deepEqual(alice.band_totals.map((row) => [row.bucket, row.total]), alice.bands.map((row) => [row.bucket, row.total]));
  assert.equal(alice.eur.total, s003.total);
  assert.notEqual(eur.eur.total, s003.total, 'there is another company to leave out');

  // Another rate type has its own figures: there is no M rate here, so S004 has no amount, never zero.
  assert.equal((await set('M')).status, 204);
  const other = (await ask('bob', ",currency_view='EUR',expected_rate_type='M'")).body;
  assert.equal(other.eur.rate_type, 'M');
  for (const list of [other.totals, other.bands, other.eur.companies]) {
    for (const row of list.filter((row) => row.company_code === 'S004')) {
      assert.deepEqual([row.total, row.state, row.lines_without_rate], [null, 'none', row.lines]);
    }
    assert.ok(list.some((row) => row.company_code === 'S004'));
  }
  assert.deepEqual(other.currency_totals.map((row) => [row.total, row.state]), [[s003.total, 'incomplete']]);
  assert.deepEqual(other.band_totals.map((row) => row.state), ['incomplete']);
  assert.deepEqual([...new Set(other.eur.not_converted.map((row) => `${row.currency} ${row.reason}`))], ['BHD no_rate']);
  assert.equal((await set('EURX')).status, 204);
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
    // The one answer of the Home page adds the same lines.
    const sum = (await call('bob', "commitment-ageing/summary(companies='S004',currency_view='EUR')")).body;
    assert.deepEqual([sum.eur.rate_type, Number(sum.eur.total)],
      [rate_type, stored.reduce((total, line) => total + Math.round(Number(line.open_document) * rate * 100), 0) / 100], rate_type);
  }
});

test('a published company with nothing to convert shows zero in both currency views, also asked for alone', async () => {
  await publish({ finished: 'S003' });
  for (const companies of ['all', 'S003']) {
    const { status, body } = await call('bob', `commitment-ageing/summary(companies='${companies}',currency_view='EUR')`);
    assert.equal(status, 200, JSON.stringify(body));
    assert.equal(body.readiness, 'ready', companies);
    const s003 = body.totals.find((row) => row.company_code === 'S003');
    assert.deepEqual([s003.total, s003.state, s003.lines, s003.currency], ['0.00', 'ready', 0, 'EUR'], companies);
    assert.deepEqual(body.eur.companies.find((row) => row.company_code === 'S003').total, '0.00');
    if (companies === 'S003') {
      assert.deepEqual([body.currency_totals.map((row) => row.total), body.eur.total, body.eur.state], [['0.00'], '0.00', 'ready']);
    }
    // In company currency the same company shows zero in its own currency.
    const own = (await call('bob', `commitment-ageing/summary(companies='${companies}')`)).body;
    assert.equal(own.readiness, 'ready', companies);
    assert.deepEqual(own.totals.filter((row) => row.company_code === 'S003')
      .map((row) => [row.basis, row.currency, Number(row.total), row.lines]), [['LOCAL', 'EUR', 0, 0]], companies);
    assert.ok(own.currency_totals.some((row) => row.basis === 'LOCAL' && row.currency === 'EUR'), companies);
  }
});
