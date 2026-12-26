// Home paired Invoiced monthly series (UXF-02): one company's EUR months and books-currency months read from the
// published Invoiced version. Made-up synthetic company S001 (books JPY), S002 (books BHD) and S003 (books EUR).
import assert from 'node:assert/strict';
import test, { after } from 'node:test';
import cds from '@sap/cds';
import { loadSynthetic } from '../load/synthetic.ts';
import { buildInvoiced } from '../srv/core-invoiced.ts';
import { controlTotals } from '../srv/invoiced.ts';
import { publishInvoiced, stageInvoiced } from '../srv/publish.ts';
import { grant, startServer } from './server.js';

const viewer = { roles: ['DASH_Viewer'] };
const { db, call, stop } = await startServer({
  alice: viewer, bob: viewer, root: { roles: ['DASH_Viewer', 'DASH_Admin'] },
});
after(stop);
const { SELECT, INSERT, UPDATE } = cds.ql;
await grant(db, 'alice', 'S001');
await grant(db, 'bob', 'S001', 'S002', 'S003');

const gdatu = (day) => String(99_999_999 - Number(day));
// BHD rates for EURX on three days and for M on one; JPY only for EURX, so an M month of S002 has no rate.
const RATES = [
  ['EURX', 'BHD', '20260101', '2.4'], ['EURX', 'BHD', '20260102', '2.5'], ['EURX', 'BHD', '20260103', '2.6'],
  ['EURX', 'JPY', '20260101', '-160'], ['M', 'BHD', '20260101', '3'],
];

// A synthetic load with the scenario's S001/S002 rows plus one EUR-books invoice for S003, then checked and published.
async function publish({ rates = true, damage } = {}) {
  const load_id = await loadSynthetic(db, 'invoiced');
  await db.run(INSERT.into('jod.raw.BKPF').entries({
    load_id, source: 'synthetic', MANDT: '300', BUKRS: 'S003', BELNR: '1900000003', GJAHR: '2026',
    BLART: 'KR', BUDAT: '20260110', WAERS: 'EUR', AWTYP: 'BKPF', AWKEY: '', STBLG: '',
  }));
  await db.run(INSERT.into('jod.raw.BSIK').entries({
    load_id, source: 'synthetic', MANDT: '300', BUKRS: 'S003', LIFNR: '0000900003', UMSKZ: '', AUGDT: '00000000',
    AUGBL: '', GJAHR: '2026', BELNR: '1900000003', BUZEI: '001', BSCHL: '31', SHKZG: 'H', WAERS: 'EUR',
    WRBTR: '10.00', WMWST: '0.00', DMBTR: '10.00', MWSTS: '0.00', MWSKZ: '', EBELN: '', EBELP: '', REBZG: '',
  }));
  if (rates) {
    await db.run(INSERT.into('jod.raw.TCURR').entries(RATES.map(([KURST, FCURR, day, UKURS]) => ({
      load_id, source: 'synthetic', MANDT: '300', KURST, FCURR, TCURR: 'EUR', GDATU: gdatu(day), UKURS, FFACT: 1, TFACT: 1,
    }))));
  }
  // SAP translation dates of the two S001 accounting documents (as in test/eur-invoiced.test.js).
  for (const [BELNR, WWERT] of Object.entries({ '5000000001': '20260102', '1900000001': '20260101' })) {
    await db.run(UPDATE('jod.raw.BKPF').set({ WWERT }).where({ load_id, MANDT: '300', BUKRS: 'S001', BELNR }));
  }
  await buildInvoiced(db, load_id);
  if (damage) await damage(load_id);
  const stored = await db.run(SELECT.from('jod.core.InvoiceLines').where({ load_id }));
  const expected = controlTotals(stored, {
    company_currencies: { S001: 'JPY', S002: 'BHD', S003: 'EUR' },
    currency_decimals: { BHD: 3, JPY: 0 },
  });
  const { version, problem } = await stageInvoiced(db, load_id, expected);
  assert.equal(problem, '');
  await publishInvoiced(db, version);
  return version;
}

const pair = (user, args) => call(user, `home-series/invoicedPair(${args})`);
const monthly = (user, args) => call(user, `invoiced/monthly(${args})`);
const setType = (value) => call('root', 'settings/set', {
  method: 'POST', headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ name: 'currency.eur_rate_type', value: JSON.stringify(value) }),
});
const pairMonths = (body) => body.months.map((row) => [
  row.month, row.date_from, row.date_to, row.books, row.books_lines, row.eur, row.eur_lines,
  row.eur_state, row.eur_lines_without_rate,
]);

test('unpublished, out of scope, a company list and a missing expected version are refused', async () => {
  const unpublished = await pair('bob', "company='S001',expected_version=1");
  assert.deepEqual([unpublished.status, unpublished.body.error.code], [424, 'SourceNotPublished']);
  assert.equal(unpublished.body.value, undefined, 'no rows before anything is published');
  const denied = await pair('alice', "company='S002',expected_version=1");
  assert.deepEqual([denied.status, denied.body.error.message], [403, 'No access to a chosen company']);
  assert.equal((await pair('alice', "company='all',expected_version=1")).status, 400);
  assert.equal((await pair('bob', "company='S001,S002',expected_version=1")).status, 400);
  const noVersion = await pair('bob', "company='S001'");
  assert.equal(noVersion.status, 400);
  assert.match(noVersion.body.error.message, /expected_version is required/);
  assert.equal((await pair('bob', "company='S001',expected_version=1,date_from=2026-01-01")).status, 400);
});

let version;

test('a non-EUR company gets the same version and population in EUR and in its books currency', async () => {
  assert.equal((await setType('EURX')).status, 204);
  version = await publish();
  const response = await pair('bob', `company='S001',expected_version=${version},expected_rate_type='EURX'`);
  assert.equal(response.status, 200, JSON.stringify(response.body));
  const body = response.body;
  assert.deepEqual(
    [body.company_code, body.version, body.books_currency, body.distinct_books_column, body.rate_type, body.date_rule,
      body.readiness],
    ['S001', version, 'JPY', true, 'EURX', 'translation date', 'ready'],
  );
  // Each month is exactly the published monthly series: books JPY from LOCAL rows, EUR from the EUR rows.
  const localRef = (await monthly('bob', `companies='S001',expected_version=${version}`)).body;
  const eurRef = (await monthly('bob', `companies='S001',expected_version=${version},currency_view='EUR',expected_rate_type='EURX'`)).body;
  const localMonths = localRef.months.filter((row) => row.basis === 'LOCAL' && row.company_code === 'S001' && row.currency === 'JPY');
  assert.equal(localMonths.length, 1);
  assert.equal(eurRef.months.length, 1);
  assert.deepEqual(pairMonths(body), [[
    '2026-01', '2026-01-01', '2026-01-31', '800', 4, '187.98', 4, 'ready', 0,
  ]]);
  const only = body.months[0];
  const local = localMonths[0];
  const eur = eurRef.months[0];
  assert.deepEqual(
    [only.month, only.date_from, only.date_to, only.books, only.books_lines],
    [local.month, local.date_from, local.date_to, local.total, local.lines],
  );
  assert.deepEqual(
    [only.eur, only.eur_lines, only.eur_state, only.eur_lines_without_rate],
    [eur.total, eur.lines, eur.state, eur.lines_without_rate],
  );
  assert.equal(only.books_lines, only.eur_lines, 'same population');
  assert.deepEqual(body.eur, eurRef.eur);
  assert.equal(body.eur.total, '187.98', 'EUR total is the server EUR figure, not books plus EUR');
  assert.equal(body.eur.rate_type, 'EURX');
  // No company or supplier names travel with the series.
  assert.doesNotMatch(JSON.stringify(body), /Synthetic Company|NAME1|supplier_name/);
  const audit = await db.run(SELECT.from('jod.audit.Events')
    .where({ action: 'query', subject: 'HomeSeriesService.invoicedPair' }));
  assert.ok(audit.some((row) => row.user_id === 'bob'));
});

test('an EUR-books company returns the same figures in both series and marks no second column', async () => {
  const response = await pair('bob', `company='S003',expected_version=${version}`);
  assert.equal(response.status, 200, JSON.stringify(response.body));
  const body = response.body;
  assert.deepEqual(
    [body.company_code, body.version, body.books_currency, body.distinct_books_column, body.readiness],
    ['S003', version, 'EUR', false, 'ready'],
  );
  assert.deepEqual(pairMonths(body), [['2026-01', '2026-01-01', '2026-01-31', '10.00', 1, '10.00', 1, 'ready', 0]]);
  assert.equal(body.months[0].books, body.months[0].eur, 'books and EUR agree without a double column');
  assert.equal(body.eur.total, '10.00');
});

test('dates cut both series to the same month days, and out-of-range dates give no rows', async () => {
  const cut = await pair('bob', `company='S001',expected_version=${version},date_from=2026-01-02,date_to=2026-01-03`);
  assert.equal(cut.status, 200, JSON.stringify(cut.body));
  const localRef = (await monthly('bob', `companies='S001',date_from=2026-01-02,date_to=2026-01-03,expected_version=${version}`)).body;
  const eurRef = (await monthly('bob', `companies='S001',date_from=2026-01-02,date_to=2026-01-03,expected_version=${version},currency_view='EUR'`)).body;
  const local = localRef.months.find((row) => row.basis === 'LOCAL' && row.currency === 'JPY');
  const eur = eurRef.months[0];
  assert.deepEqual(pairMonths(cut.body), [[
    '2026-01', '2026-01-02', '2026-01-03', local.total, local.lines, eur.total, eur.lines, eur.state, eur.lines_without_rate,
  ]]);
  assert.equal(cut.body.months[0].books_lines, 2);
  const outside = await pair('bob', `company='S001',expected_version=${version},date_from=2027-01-01,date_to=2027-01-31`);
  assert.equal(outside.status, 200, JSON.stringify(outside.body));
  assert.deepEqual([outside.body.readiness, outside.body.months], ['wrong-period', []]);
});

test('a stale or wrong version, another rate type and a populated month without a rate are handled honestly', async () => {
  const stale = await pair('bob', `company='S001',expected_version=${version + 1}`);
  assert.deepEqual([stale.status, stale.body.error.code], [409, 'VersionChanged']);
  assert.equal(stale.body.value, undefined);
  assert.equal((await pair('bob', `company='S001',expected_version=${version},expected_rate_type='M'`)).body.error.code,
    'RateTypeChanged');
  // Under M the S002 JPY line has no rate: the EUR side is absent with state none, the books side stays.
  assert.equal((await setType('M')).status, 204);
  const response = await pair('bob', `company='S002',expected_version=${version},expected_rate_type='M'`);
  assert.equal(response.status, 200, JSON.stringify(response.body));
  const body = response.body;
  assert.equal(body.rate_type, 'M');
  assert.deepEqual(pairMonths(body), [['2026-01', '2026-01-01', '2026-01-31', '0.250', 1, null, 1, 'none', 1]]);
  assert.deepEqual([body.eur.state, body.eur.total, body.eur.lines, body.eur.lines_without_rate], ['none', null, 1, 1]);
  assert.deepEqual(body.eur.not_converted.map((row) => [row.company_code, row.currency, row.reason]),
    [['S002', 'JPY', 'no_rate'], ['', 'JPY', 'no_rate']]);
  assert.equal((await setType('EURX')).status, 204);
});

test('a failed EUR check or a load without rates refuses the pair and never falls back to books only', async () => {
  const damaged = await publish({
    damage: (load_id) => db.run(UPDATE('jod.core.InvoiceLines').set({ eur_eurx: '1' })
      .where({ load_id, company_code: 'S001', document_key: 'FI-2026-1900000001' })),
  });
  assert.ok(damaged > version);
  const held = await pair('bob', `company='S001',expected_version=${damaged}`);
  assert.deepEqual([held.status, held.body.error.code], [424, 'EurHeldBack']);
  assert.equal(held.body.value, undefined);
  const bare = await publish({ rates: false });
  assert.ok(bare > damaged);
  const unavailable = await pair('bob', `company='S001',expected_version=${bare}`);
  assert.deepEqual([unavailable.status, unavailable.body.error.code], [424, 'EurNotAvailable']);
  assert.equal(unavailable.body.value, undefined);
  // The company-currency series itself still exists.
  assert.equal((await monthly('bob', `companies='S001',expected_version=${bare}`)).status, 200);
  // The earlier version is now stale for the pair.
  const earlier = await pair('bob', `company='S001',expected_version=${version}`);
  assert.deepEqual([earlier.status, earlier.body.error.code], [409, 'VersionChanged']);
});
