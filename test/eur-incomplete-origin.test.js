// Incomplete invoice origin built from a load: the companies without invoices with, or without, a purchase order (the
// working rule), checked against the Invoiced figure of the same load, and their EUR (decisions 37 and 38). Made-up
// rates and documents only.
import assert from 'node:assert/strict';
import test, { after } from 'node:test';
import cds from '@sap/cds';
import { loadSynthetic } from '../load/synthetic.ts';
import { buildIncompleteOriginFromLoad } from '../srv/core-incomplete-origin.ts';
import { buildInvoiced } from '../srv/core-invoiced.ts';
import { incompleteOriginEurFailures } from '../srv/incomplete-origin-eur.ts';
import { publishIncompleteOrigin, stageIncompleteOriginFromLoad } from '../srv/incomplete-origin-publish.ts';
import { publishInvoiced, stageInvoiced } from '../srv/publish.ts';
import { grant, startServer } from './server.js';

const viewer = { roles: ['DASH_Viewer'] };
const { db, call, stop } = await startServer({
  alice: viewer, bob: viewer, root: { roles: ['DASH_Viewer', 'DASH_Admin'] },
});
after(stop);
const { SELECT, INSERT, UPDATE, DELETE } = cds.ql;
await grant(db, 'alice', 'S001');
await grant(db, 'bob', 'S001', 'S002');

// S001 keeps its books in JPY and is left with purchase order invoices only, in BHD. S002 keeps its books in BHD and has
// no purchase order invoice: one invoice in JPY and one in GBP. JPY is quoted the other way round, and not under M.
const RATES = [
  ['EURX', 'BHD', '20260101', '2.4'], ['EURX', 'BHD', '20260102', '2.5'], ['EURX', 'BHD', '20260103', '2.6'],
  ['EURX', 'JPY', '20260101', '-160'], ['EURX', 'GBP', '20260101', '1.2'],
  ['M', 'BHD', '20260101', '3'], ['M', 'GBP', '20260101', '1.5'],
];
const total = (company_code, basis, currency, lines, amount) =>
  ({ company_code, period: '2026-01', basis, currency, lines, total: amount });
const S001 = [total('S001', 'DOCUMENT', 'BHD', 2, '80.000'), total('S001', 'LOCAL', 'JPY', 2, '800')];
const CONTROLS = [...S001, total('S002', 'DOCUMENT', 'JPY', 1, '100'), total('S002', 'DOCUMENT', 'GBP', 1, '10.00'),
  total('S002', 'LOCAL', 'BHD', 2, '0.750')];
// S002 with one invoice of zero and no other.
const AT_ZERO = [...S001, total('S002', 'DOCUMENT', 'JPY', 1, '0'), total('S002', 'LOCAL', 'BHD', 1, '0.000')];

/** A synthetic load with its Invoiced figure checked and published. */
async function invoiced({ rates = true, zero = false, prepare } = {}) {
  const load_id = await loadSynthetic(db, 'invoiced');
  const where = { load_id, MANDT: '300' };
  for (const table of ['BSIK', 'BSAK']) await db.run(DELETE.from(`jod.raw.${table}`).where({ ...where, BUKRS: 'S001' }));
  if (zero) {
    await db.run(UPDATE('jod.raw.BSIK').set({ WRBTR: '0.00', DMBTR: '0.00' }).where({ ...where, BUKRS: 'S002' }));
  } else {
    const added = { ...where, source: 'synthetic', BUKRS: 'S002', GJAHR: '2026', BELNR: '1900000009', WAERS: 'GBP' };
    await db.run(INSERT.into('jod.raw.BKPF').entries({ ...added, BLART: 'KR', BUDAT: '20260105', AWTYP: 'BKPF', AWKEY: '', STBLG: '' }));
    await db.run(INSERT.into('jod.raw.BSIK').entries({ ...added, LIFNR: '0000900002', UMSKZ: '', AUGDT: '00000000', AUGBL: '',
      BUZEI: '001', BSCHL: '31', SHKZG: 'H', WRBTR: '10.00', WMWST: '0.00', DMBTR: '5.00', MWSTS: '0.00', MWSKZ: '' }));
  }
  if (rates) {
    await db.run(INSERT.into('jod.raw.TCURR').entries(RATES.map(([KURST, FCURR, day, UKURS]) => ({
      ...where, source: 'synthetic', KURST, FCURR, TCURR: 'EUR', GDATU: String(99_999_999 - Number(day)), UKURS, FFACT: 1, TFACT: 1,
    }))));
    await db.run(UPDATE('jod.raw.BKPF').set({ WWERT: '20260102' }).where({ ...where, BUKRS: 'S001', BELNR: '5000000001' }));
  }
  if (prepare) await prepare(load_id);
  await buildInvoiced(db, load_id);
  const { version, problem } = await stageInvoiced(db, load_id, zero ? AT_ZERO : CONTROLS);
  assert.equal(problem, '');
  await publishInvoiced(db, version);
  return load_id;
}

async function publish({ damage, ...load } = {}) {
  const load_id = await invoiced(load);
  await buildIncompleteOriginFromLoad(db, load_id);
  if (damage) await damage(load_id);
  const { version, status, problem } = await stageIncompleteOriginFromLoad(db, load_id);
  assert.deepEqual([status, problem], ['checked', '']);
  await publishIncompleteOrigin(db, version);
  return version;
}

const number = (value) => (value === null ? null : Number(value));
const own = async (user) => (await call(user,
  'incomplete-origin/Groups?companies=all&$filter=basis eq \'LOCAL\'&$orderby=company_code')).body.value
  .map((row) => [row.company_code, row.currency, number(row.po_total), number(row.non_po_total), row.total_text, row.missing_origins]);
const euro = (user, more = '') => call(user, `incomplete-origin/GroupsEur?companies=all&$orderby=company_code${more}`);
const shown = async (user) => (await euro(user)).body.value.map((row) => [row.company_code, row.rate_type,
  number(row.po_total), number(row.non_po_total), row.missing_origins, row.lines, row.lines_without_rate, row.eur_status]);
const set = (value) => call('root', 'settings/set', {
  method: 'POST', headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ name: 'currency.eur_rate_type', value: JSON.stringify(value) }),
});
const COMPANY_CURRENCY = [['S001', 'JPY', 800, null, null, 'NON_PO'], ['S002', 'BHD', null, 0.75, null, 'PO']];

test('a company without one of the two origins is listed, with no total', async () => {
  const version = await publish({ rates: false });
  assert.deepEqual(await own('bob'), COMPANY_CURRENCY);
  const { body } = await call('bob', 'incomplete-origin/Coverage?companies=all&$orderby=company_code,basis,currency');
  assert.deepEqual(body.value.map((row) => [row.version, row.company_code, row.basis, row.currency, row.source_rows,
    row.source_total_text, row.expected_origins]), [
    [version, 'S001', 'DOCUMENT', 'BHD', 2, '80.000', 'PO,NON_PO'], [version, 'S001', 'LOCAL', 'JPY', 2, '800', 'PO,NON_PO'],
    [version, 'S002', 'DOCUMENT', 'GBP', 1, '10.00', 'PO,NON_PO'], [version, 'S002', 'DOCUMENT', 'JPY', 1, '100', 'PO,NON_PO'],
    [version, 'S002', 'LOCAL', 'BHD', 2, '0.750', 'PO,NON_PO'],
  ]);
  const none = await euro('bob');
  assert.deepEqual([none.status, none.body.error.code], [424, 'EurNotAvailable']);
});

test('in EUR each listed company has one row, its currencies added, at the set rate type', async () => {
  await publish();
  assert.deepEqual(await own('bob'), COMPANY_CURRENCY);
  // S001: the Invoiced line EUR added up. S002: a JPY and a GBP invoice, each in a third currency to its BHD books.
  assert.deepEqual(await shown('bob'), [
    ['S001', 'EURX', 197.98, null, 'NON_PO', 2, 0, 'ready'],
    ['S002', 'EURX', null, 12.63, 'PO', 2, 0, 'ready'],
  ]);
  assert.deepEqual([...new Set((await euro('bob')).body.value.map((row) => row.currency))], ['EUR']);

  // A reader sees their own companies only, and no other rate type than the set one.
  assert.deepEqual((await shown('alice')).map((row) => row[0]), ['S001']);
  assert.deepEqual((await euro('bob', "&$filter=rate_type eq 'M'")).body.value, []);

  assert.equal((await set('M')).status, 204);
  assert.deepEqual(await shown('bob'), [
    ['S001', 'M', 240, null, 'NON_PO', 2, 0, 'ready'],
    ['S002', 'M', null, 15, 'PO', 2, 1, 'incomplete'],
  ]);
  const stale = await euro('bob', '&expected_rate_type=EURX');
  assert.deepEqual([stale.status, stale.body.error.code], [409, 'RateTypeChanged']);
  assert.equal((await set('EURX')).status, 204);
});

test('a company whose invoices add up to zero shows zero in both views', async () => {
  await publish({ zero: true });
  assert.deepEqual((await own('bob'))[1], ['S002', 'BHD', null, 0, null, 'PO']);
  assert.deepEqual((await shown('bob'))[1], ['S002', 'EURX', null, 0, 'PO', 1, 0, 'ready']);
  // A line of zero needs no rate, so a rate type without one for its currency shows 0.00 as well.
  assert.equal((await set('M')).status, 204);
  assert.deepEqual((await shown('bob'))[1], ['S002', 'M', null, 0, 'PO', 1, 0, 'ready']);
  assert.equal((await set('EURX')).status, 204);
});

test('an amount too long in EUR has no rate, and cannot stop the company and document currency figures', async () => {
  await publish({
    prepare: (load_id) => db.run(UPDATE('jod.raw.TCURR').set({ UKURS: '9999999', TFACT: 999999999 })
      .where({ load_id, KURST: 'EURX', FCURR: 'GBP' })),
  });
  assert.deepEqual(await own('bob'), COMPANY_CURRENCY);
  assert.deepEqual((await shown('bob'))[1], ['S002', 'EURX', null, 0.63, 'PO', 2, 1, 'incomplete']);
});

test('EUR sums that differ from their lines hold EUR back, and company currency is still published', async () => {
  await publish({
    damage: (load_id) => db.run(UPDATE('jod.core.IncompleteOriginGroupsEur').set({ po_total: '1' })
      .where({ load_id, company_code: 'S001', rate_type: 'EURX' })),
  });
  const held = await euro('bob');
  assert.deepEqual([held.status, held.body.error.code], [424, 'EurHeldBack']);
  assert.deepEqual(await own('bob'), COMPANY_CURRENCY);
});

test('the EUR rows are held to the report own groups too: the same companies and lines', async () => {
  const load_id = await invoiced();
  await buildIncompleteOriginFromLoad(db, load_id);
  assert.deepEqual(await incompleteOriginEurFailures(db, load_id), []);
  // A line the report lists and the EUR rows do not hold.
  await db.run(INSERT.into('jod.core.IncompleteOriginDetails').entries({
    load_id, company_code: 'S001', basis: 'LOCAL', currency: 'JPY', origin: 'PO', row_key: 'MM-2026-5100000009/1',
  }));
  assert.deepEqual((await incompleteOriginEurFailures(db, load_id)).map((failed) => `${failed.check} ${failed.rate_type} ${failed.company_code}`),
    ['E3 EURX S001', 'E3 M S001', 'E3 P S001']);
});

test('it is built on a checked Invoiced figure only, and fails where its lines no longer match it', async () => {
  const unchecked = await loadSynthetic(db, 'invoiced');
  await buildInvoiced(db, unchecked);
  await assert.rejects(buildIncompleteOriginFromLoad(db, unchecked), /needs a checked Invoiced figure/);
  assert.equal((await db.run(SELECT.from('jod.core.IncompleteOriginScope').where({ load_id: unchecked }))).length, 0);

  const short = await invoiced();
  await db.run(DELETE.from('jod.core.InvoiceLines').where({ load_id: short, company_code: 'S002', currency_document: 'GBP' }));
  await buildIncompleteOriginFromLoad(db, short);
  const failed = await stageIncompleteOriginFromLoad(db, short);
  assert.equal(failed.status, 'failed');
  assert.match(failed.problem, /^Control totals differ: S002 ALL/);
  await assert.rejects(publishIncompleteOrigin(db, failed.version), /Only a checked version/);

  const altered = await invoiced();
  await buildIncompleteOriginFromLoad(db, altered);
  await db.run(UPDATE('jod.core.IncompleteOriginGroups').set({ po_total: '1' })
    .where({ load_id: altered, company_code: 'S001', basis: 'LOCAL' }));
  await assert.rejects(stageIncompleteOriginFromLoad(db, altered), /differs from the Invoiced lines/);
});

test('a synthetic version cannot replace a real one', async () => {
  const live = await publish();
  const load_id = await invoiced();
  await buildIncompleteOriginFromLoad(db, load_id);
  const next = await stageIncompleteOriginFromLoad(db, load_id);
  assert.equal(next.status, 'checked');
  // The live version's load is marked as one from SAP, and put back afterwards for the tests that share this database.
  const [current] = await db.run(SELECT.from('jod.mart.Versions').where({ measure: 'incomplete-origin', version: live }));
  const mark = (source) => db.run(UPDATE('jod.raw.Loads').set({ source }).where({ load_id: current.load_id }));
  await mark('sap');
  try {
    await assert.rejects(publishIncompleteOrigin(db, next.version), /^Error: A synthetic version cannot replace a real one$/);
    const [active] = await db.run(SELECT.from('jod.mart.Active').where({ measure: 'incomplete-origin' }));
    assert.equal(active.version, live);
  } finally {
    await mark('synthetic');
  }
});
