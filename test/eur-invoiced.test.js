// Invoiced in group currency EUR (decisions 37 and 38): the EUR amounts built with the lines, the view held to the
// administrator's rate type, the status of a version and the export. Made-up rates and documents only.
import assert from 'node:assert/strict';
import test, { after } from 'node:test';
import cds from '@sap/cds';
import { loadSynthetic } from '../load/synthetic.ts';
import { buildInvoiced } from '../srv/core-invoiced.ts';
import { buildFiscalPeriods, calendarMonthPeriods } from '../srv/core-fiscal.ts';
import { publishFiscalPeriods, stageFiscalPeriods } from '../srv/fiscal-publish.ts';
import { publishInvoiced, stageInvoiced } from '../srv/publish.ts';
import { eurFigures } from '../srv/eur-figures.ts';
import { CONTROLS, grant, startServer } from './server.js';

const viewer = { roles: ['DASH_Viewer'] };
const { db, call, stop } = await startServer({
  alice: viewer, bob: viewer, root: { roles: ['DASH_Viewer', 'DASH_Admin'] },
});
after(stop);
const { SELECT, INSERT, UPDATE, DELETE } = cds.ql;
await grant(db, 'alice', 'S001');
await grant(db, 'bob', 'S001', 'S002');

const gdatu = (day) => String(99_999_999 - Number(day));
// BHD changes every day, so that a line shows which date its rate was taken on. JPY is quoted the other way round
// (below zero) and only for EURX. P holds nothing.
const RATES = [
  ['EURX', 'BHD', '20260101', '2.4'], ['EURX', 'BHD', '20260102', '2.5'], ['EURX', 'BHD', '20260103', '2.6'],
  ['EURX', 'JPY', '20260101', '-160'], ['M', 'BHD', '20260101', '3'],
];
// Supplier invoice 5100000001 became accounting document 5000000001, which SAP translated a day later. Invoice
// 5100000002 has no accounting document: it stays in Invoiced, converted at its posting date and marked so.
const TRANSLATED = { '5000000001': '20260102', '1900000001': '20260101' };

async function publish({ rates = true, prepare, damage } = {}) {
  const load_id = await loadSynthetic(db, 'invoiced');
  if (rates) {
    await db.run(INSERT.into('jod.raw.TCURR').entries(RATES.map(([KURST, FCURR, day, UKURS]) => ({
      load_id, source: 'synthetic', MANDT: '300', KURST, FCURR, TCURR: 'EUR', GDATU: gdatu(day), UKURS, FFACT: 1, TFACT: 1,
    }))));
    for (const [BELNR, WWERT] of Object.entries(TRANSLATED)) {
      await db.run(UPDATE('jod.raw.BKPF').set({ WWERT }).where({ load_id, MANDT: '300', BUKRS: 'S001', BELNR }));
    }
  }
  if (prepare) await prepare(load_id);
  await buildInvoiced(db, load_id);
  if (damage) await damage(load_id);
  const { version, problem } = await stageInvoiced(db, load_id, CONTROLS);
  assert.equal(problem, '');
  await publishInvoiced(db, version);
  return version;
}

const lines = (user, query = '') => call(user, `invoiced/LinesEur?companies=all&$orderby=company_code,document_key${query}`);
const shown = (body) => body.value.map((row) => [row.company_code, row.document_key.replace(/^(..)-2026-/, '$1 '),
  row.rate_type, row.amount_eur === null ? null : Number(row.amount_eur), row.eur_status, row.eur_date, row.eur_date_source]);
const set = (value) => call('root', 'settings/set', {
  method: 'POST', headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ name: 'currency.eur_rate_type', value: JSON.stringify(value) }),
});
const states = (version) => db.run(SELECT.from('jod.mart.EurStatus').where({ measure: 'invoiced', version }))
  .then((rows) => rows.map((row) => `${row.rate_type} ${row.state}`).sort());

let version;

test('a version built from a load without rates shows no EUR figure', async () => {
  const before = await publish({ rates: false });
  assert.deepEqual(await states(before), []);
  const answer = await lines('bob');
  assert.deepEqual([answer.status, answer.body.error.code, answer.body.error.message],
    [424, 'EurNotAvailable', 'EUR is available after the next load']);
  const file = await call('bob', `invoiced/exportLinesEur(companies='all',format='csv',expected_version=${before})`);
  assert.equal(file.status, 424);
  assert.equal((await call('bob', 'invoiced/Lines?companies=all')).status, 200, 'company currency is not held back');
});

test('each line has its EUR amount at the translation date of its accounting document, else at the posting date', async () => {
  version = await publish();
  const { status, body } = await lines('bob');
  assert.equal(status, 200, JSON.stringify(body));
  assert.deepEqual(shown(body), [
    ['S001', 'FI 1700000001', 'EURX', -130, 'converted', '2026-01-04', 'posting'],
    ['S001', 'FI 1900000001', 'EURX', 120, 'converted', '2026-01-01', 'translation'],
    ['S001', 'MM 5100000001', 'EURX', 250.31, 'converted', '2026-01-02', 'translation'],
    ['S001', 'MM 5100000002', 'EURX', -52.33, 'converted', '2026-01-03', 'posting'],
    ['S002', 'FI 1900000002', 'EURX', 0.63, 'converted', '2026-01-05', 'posting'],
  ]);
  assert.deepEqual(body.value.map((row) => [row.currency, row.original_currency]).at(-1), ['EUR', 'JPY']);
  assert.deepEqual(await states(version), ['EURX ready', 'M incomplete', 'P incomplete']);
});

test('each line names the rate it was converted at, and the date that rate is valid from', async () => {
  const { body } = await lines('bob');
  const rates = body.value.map((row) => [row.original_currency, row.eur_date, row.rate === null ? null : Number(row.rate),
    row.rate_valid_from, row.rate_type_used]);
  assert.deepEqual(rates, [
    ['BHD', '2026-01-04', 2.6, '2026-01-03', 'EURX'], ['BHD', '2026-01-01', 2.4, '2026-01-01', 'EURX'],
    ['BHD', '2026-01-02', 2.5, '2026-01-02', 'EURX'], ['BHD', '2026-01-03', 2.6, '2026-01-03', 'EURX'],
    ['JPY', '2026-01-05', -160, '2026-01-01', 'EURX'],
  ]);
  assert.deepEqual([...new Set(body.value.map((row) => `${row.rate_direction} ${row.rate_factor_from} ${row.rate_factor_to}`))],
    ['wanted 1 1']);
  const file = await call('bob', `invoiced/exportLinesEur(companies='all',format='csv',expected_version=${version})`);
  assert.equal(file.status, 200, String(file.body));
  assert.match(file.body, /rate,rate_valid_from,rate_type_used,rate_direction,rate_factor_from,rate_factor_to/);
});

test('a reader sees their own companies, the set rate type and no other, and says which type a later page follows', async () => {
  assert.deepEqual([...new Set((await lines('alice')).body.value.map((row) => row.company_code))], ['S001']);
  assert.deepEqual((await lines('bob', "&$filter=rate_type eq 'P'")).body.value, []);
  const other = await lines('bob', '&expected_rate_type=M');
  assert.deepEqual([other.status, other.body.error.code], [409, 'RateTypeChanged']);
  const page = `&$top=2&$skip=2&expected_version=${version}`;
  assert.equal((await lines('bob', page)).status, 400);
  assert.equal((await lines('bob', `${page}&expected_rate_type=`)).status, 400, 'an empty one is a missing one');
  const second = await lines('bob', `${page}&expected_rate_type=EURX`);
  assert.deepEqual([second.status, second.body.value.map((row) => row.amount_eur).length], [200, 2]);
});

test('a change of the rate type shows at once, is audited, and a line without a rate stays empty', async () => {
  assert.equal((await set('M')).status, 204);
  const [change] = await db.run(SELECT.from('jod.audit.Events').where({ action: 'config', subject: 'currency.eur_rate_type' }));
  assert.deepEqual([change.user_id, change.filter, Boolean(change.at)],
    ['root', '{"after":"M","before":"EURX","setting":"currency.eur_rate_type"}', true]);
  const { body } = await lines('bob');
  assert.deepEqual(shown(body).map((row) => row.slice(2, 5)), [
    ['M', -150, 'converted'], ['M', 150, 'converted'], ['M', 300.38, 'converted'], ['M', -60.38, 'converted'],
    ['M', null, 'missing_rate'],
  ]);
  assert.equal(body.value.at(-1).missing_reason, 'no_rate');
  assert.deepEqual([body.value.at(-1).rate, body.value.at(-1).rate_valid_from, body.value.at(-1).rate_type_used],
    [null, null, null], 'no rate is named for a line that has none');
  const stale = await lines('bob', '&expected_rate_type=EURX');
  assert.deepEqual([stale.status, stale.body.error.code, stale.body.error.message],
    [409, 'RateTypeChanged', 'The EUR rate type was changed to M. Figures were refreshed.']);
});

test('the EUR export names its rate type and date rule and counts the lines without a rate', async () => {
  const file = (more = '') => call('bob',
    `invoiced/exportLinesEur(companies='all',format='csv',expected_version=${version}${more})`);
  const { status, body } = await file();
  assert.equal(status, 200, String(body));
  for (const line of [/rate_type,M/, /date_rule,.*translation date/, /lines_without_rate,1\b/, /row_count,5\b/]) {
    assert.match(body, line);
  }
  const missing = body.split(/\r?\n/).find((line) => line.includes('missing_rate'));
  assert.match(missing, /^S002,.*,,EUR,missing_rate,100,JPY,M,/, 'the EUR cell is empty, never zero');
  assert.equal((await file(",expected_rate_type='EURX'")).status, 409);
  const plain = await call('bob', `invoiced/exportLines(companies='all',format='csv',expected_version=${version})`);
  assert.doesNotMatch(plain.body, /rate_type|amount_eur/);
  assert.equal((await set('EURX')).status, 204);
});

test('a failed check holds EUR back for that rate type only, and company currency is still published', async () => {
  const damaged = await publish({
    damage: (load_id) => db.run(UPDATE('jod.core.InvoiceLines').set({ eur_m: '1' })
      .where({ load_id, company_code: 'S001', document_key: 'FI-2026-1900000001' })),
  });
  assert.deepEqual(await states(damaged), ['EURX ready', 'M failed', 'P incomplete']);
  assert.equal((await lines('bob')).status, 200);
  assert.equal((await set('M')).status, 204);
  const held = await lines('bob');
  assert.deepEqual([held.status, held.body.error.code, held.body.error.message],
    [424, 'EurHeldBack', 'EUR is held back: a check failed']);
  assert.equal((await call('bob', 'invoiced/Lines?companies=all')).status, 200);
});

// ----- Totals: summary, headline and months -----

const total = async (user, name, more = '') => call(user, `invoiced/${name}(companies='all'${more})`);
const inEur = (user, name, more = '') => total(user, name, `,currency_view='EUR'${more}`);
const cells = (rows, ...keys) => rows.map((row) => [...keys.map((key) => row[key]), row.state, row.total, row.lines, row.lines_without_rate]);

test('the summary, headline and months give the same EUR figures, per company and over all of them', async () => {
  assert.equal((await set('EURX')).status, 204);
  version = await publish();
  const summary = (await inEur('bob', 'summary')).body;
  assert.deepEqual(cells(summary.totals, 'company_code', 'basis', 'currency', 'origin'), [
    ['S001', 'EUR', 'EUR', 'NON_PO', 'ready', '-10.00', 2, 0],
    ['S001', 'EUR', 'EUR', 'PO', 'ready', '197.98', 2, 0],
    ['S002', 'EUR', 'EUR', 'NON_PO', 'ready', '0.63', 1, 0],
  ]);
  const { eur } = summary;
  assert.deepEqual([eur.rate_type, eur.date_rule, eur.state, eur.total, eur.lines, eur.lines_without_rate],
    ['EURX', 'translation date', 'ready', '188.61', 5, 0]);
  assert.deepEqual([eur.posting_date_lines, eur.oldest_rate, eur.used_types, eur.from_eur, eur.not_converted],
    [3, '2026-01-01', [], [], []]);
  const headline = (await inEur('bob', 'headline')).body;
  assert.deepEqual(cells(headline.totals, 'company_code'), [['S001', 'ready', '187.98', 4, 0], ['S002', 'ready', '0.63', 1, 0]]);
  assert.deepEqual(cells(eur.companies, 'company_code'), cells(headline.totals, 'company_code'));
  assert.equal(headline.eur.total, '188.61');
  const monthly = (await inEur('bob', 'monthly', `,expected_version=${version}`)).body;
  assert.deepEqual(cells(monthly.months, 'month', 'company_code', 'date_from', 'date_to'), [
    ['2026-01', 'S001', '2026-01-01', '2026-01-31', 'ready', '187.98', 4, 0],
    ['2026-01', 'S002', '2026-01-01', '2026-01-31', 'ready', '0.63', 1, 0],
  ]);
  assert.deepEqual(cells(monthly.eur.months, 'month'), [['2026-01', 'ready', '188.61', 5, 0]]);
  // The same figure as a list of one, as company currency gives one for each currency (H3).
  for (const answer of [summary, headline]) {
    assert.deepEqual(cells(answer.currency_totals, 'basis', 'currency'), [['EUR', 'EUR', 'ready', '188.61', 5, 0]]);
  }
  assert.deepEqual(monthly.month_totals.map((t) => [t.month, t.basis, t.currency, t.total, t.lines]),
    [['2026-01', 'EUR', 'EUR', '188.61', 5]]);
});

test('dates cut the EUR figures as they cut the others, and a range outside the data has no amount', async () => {
  const cut = (await inEur('bob', 'headline', ',date_from=2026-01-02,date_to=2026-01-03')).body;
  assert.deepEqual([cells(cut.totals, 'company_code'), cut.eur.total], [[['S001', 'ready', '67.67', 2, 0]], '67.67']);
  const outside = (await inEur('bob', 'summary', ',date_from=2027-01-01,date_to=2027-01-31')).body;
  assert.deepEqual([outside.readiness, outside.totals, outside.eur.total ?? null, outside.eur.lines], ['wrong-period', [], null, 0]);
  assert.deepEqual(outside.currency_totals, []);
});

test('a figure with lines without a rate is incomplete, has no amount when none converts, and lists what is left', async () => {
  assert.equal((await set('M')).status, 204);
  const { eur, totals } = (await inEur('bob', 'headline')).body;
  assert.deepEqual(cells(totals, 'company_code'), [['S001', 'ready', '240.00', 4, 0], ['S002', 'none', null, 1, 1]]);
  assert.deepEqual([eur.state, eur.total, eur.lines, eur.lines_without_rate], ['incomplete', '240.00', 5, 1]);
  assert.deepEqual(eur.not_converted.map((row) => [row.company_code, row.currency, row.amount, row.lines, row.reason]),
    [['S002', 'JPY', '100', 1, 'no_rate'], ['', 'JPY', '100', 1, 'no_rate']]);
  assert.equal((await set('EURX')).status, 204);
});

test('EUR totals keep the company access, the set rate type, and leave the other answers as they were', async () => {
  const own = (await inEur('alice', 'summary')).body;
  assert.deepEqual([own.eur.companies.map((row) => row.company_code), own.eur.total], [['S001'], '187.98']);
  for (const name of ['summary', 'headline', 'monthly']) {
    const stale = await inEur('bob', name, ",expected_rate_type='M'");
    assert.deepEqual([stale.status, stale.body.error.code], [409, 'RateTypeChanged'], name);
    assert.equal((await total('bob', name, ",currency_view='USD'")).status, 400, name);
    const plain = (await total('bob', name)).body;
    assert.equal(plain.eur, undefined, name);
    assert.deepEqual([...new Set((plain.totals ?? plain.months).map((row) => row.basis))].sort(), ['DOCUMENT', 'LOCAL'], name);
  }
});

test('when the EUR checks cannot run, company currency is published all the same and EUR is held back', async () => {
  assert.equal((await set('EURX')).status, 204);
  // The rate table is out of reach while the version is staged, and back again after it.
  const blind = await publish({ damage: () => db.run('ALTER TABLE jod_raw_TCURR RENAME TO jod_raw_TCURR_away') });
  await db.run('ALTER TABLE jod_raw_TCURR_away RENAME TO jod_raw_TCURR');
  assert.deepEqual(await states(blind), ['EURX failed', 'M failed', 'P failed']);
  assert.equal((await call('bob', 'invoiced/Lines?companies=all')).status, 200);
  const held = await lines('bob');
  assert.deepEqual([held.status, held.body.error.code], [424, 'EurHeldBack']);
});

test('supplier classes in EUR add up to the invoiced EUR of each company, and an unconverted class has no amount', async () => {
  assert.equal((await set('EURX')).status, 204);
  version = await publish();
  const spend = async (more = '', user = 'bob') =>
    call(user, `invoiced/supplierSpend(companies='all',expected_version=${version},currency_view='EUR'${more})`);
  const amounts = (group) => [group.company_code, group.basis, group.currency, group.invoiced, group.state,
    group.buckets.filter((row) => row.amount !== '0.00').map((row) => [row.bucket, row.amount, row.lines_without_rate])];
  const euro = (await spend()).body;
  const headline = (await inEur('bob', 'headline')).body;
  assert.deepEqual(euro.groups.map((group) => [group.company_code, group.invoiced]),
    headline.totals.map((row) => [row.company_code, row.total]));
  assert.deepEqual([euro.eur.total, euro.eur.state, euro.eur.rate_type, euro.eur.date_rule],
    [headline.eur.total, 'ready', 'EURX', 'translation date']);
  for (const group of euro.groups) {
    const classes = group.buckets.reduce((sum, row) => sum + Math.round(Number(row.amount) * 100), 0);
    assert.equal(classes, Math.round(Number(group.invoiced) * 100), group.company_code);
  }
  assert.equal((await set('M')).status, 204);
  const [, open] = (await spend()).body.groups.map(amounts);
  assert.deepEqual(open.slice(0, 5), ['S002', 'EUR', 'EUR', null, 'none']);
  assert.deepEqual(open[5].map(([, amount, missing]) => [amount, missing]), [[null, 1]]);
  assert.equal((await set('EURX')).status, 204);
  assert.deepEqual((await spend('', 'alice')).body.groups.map((group) => group.company_code), ['S001']);
  assert.equal((await spend(",expected_rate_type='M'")).status, 409);
  const plain = (await call('bob', `invoiced/supplierSpend(companies='all',expected_version=${version})`)).body;
  assert.equal(plain.eur, undefined);
  assert.deepEqual([...new Set(plain.groups.map((group) => group.basis))].sort(), ['DOCUMENT', 'LOCAL']);
});

// ----- Fiscal periods: the Invoiced line EUR, added up -----

const CALENDARS = ['S001', 'S002'].map((companyCode) => ({
  companyCode, fiscalYearVariant: 'K4', periods: calendarMonthPeriods('2026'),
}));

async function publishFiscal({ rates = true, damage } = {}) {
  const invoiced = await publish({ rates });
  const [{ load_id }] = await db.run(SELECT.from('jod.mart.Versions').where({ measure: 'invoiced', version: invoiced }));
  await buildFiscalPeriods(db, load_id, CALENDARS);
  if (damage) await damage(load_id);
  const staged = await stageFiscalPeriods(db, load_id, CONTROLS);
  assert.equal(staged.problem, '');
  await publishFiscalPeriods(db, staged.version);
  return staged.version;
}

const trend = (user, at, more = '') =>
  call(user, `fiscal-periods/trend(companies='all',expected_version=${at},currency_view='EUR'${more})`);
const periodRows = (body) => body.rows.map((row) => [row.fiscal_year, row.fiscal_period, row.basis, row.currency, row.origin,
  row.state, row.total, row.lines, row.lines_without_rate]);

test('fiscal periods in EUR add up to Invoiced, in one row for all companies, and say what has no rate', async () => {
  assert.equal((await set('EURX')).status, 204);
  const at = await publishFiscal();
  const answer = (await trend('bob', at)).body;
  assert.deepEqual(periodRows(answer), [
    ['2026', 1, 'EUR', 'EUR', 'NON_PO', 'ready', '-9.37', 3, 0],
    ['2026', 1, 'EUR', 'EUR', 'PO', 'ready', '197.98', 2, 0],
  ]);
  const headline = (await inEur('bob', 'headline')).body;
  assert.deepEqual([answer.eur.total, answer.eur.state, answer.eur.posting_date_lines],
    [headline.eur.total, 'ready', headline.eur.posting_date_lines]);
  assert.deepEqual(cells(answer.eur.companies, 'company_code'), cells(headline.totals, 'company_code'));
  assert.deepEqual((await trend('alice', at)).body.eur.companies.map((row) => row.company_code), ['S001']);
  assert.equal((await trend('bob', at, ",expected_rate_type='M'")).status, 409);
  const plain = (await call('bob', `fiscal-periods/trend(companies='all',expected_version=${at})`)).body;
  assert.equal(plain.eur, undefined);

  assert.equal((await set('M')).status, 204);
  const open = (await trend('bob', at)).body;
  assert.deepEqual(periodRows(open).map((row) => row.slice(4)), [
    ['NON_PO', 'incomplete', '0.00', 3, 1], ['PO', 'ready', '240.00', 2, 0],
  ]);
  assert.deepEqual(open.eur.not_converted.map((row) => [row.company_code, row.currency, row.amount, row.lines, row.reason]),
    [['S002', 'JPY', '100', 1, 'no_rate'], ['', 'JPY', '100', 1, 'no_rate']]);
  const file = await call('bob', `fiscal-periods/exportPeriodsEur(companies='all',format='csv',expected_version=${at})?$format=json`);
  assert.equal(file.status, 200);
  assert.match(file.body, /rate_type,M/);
  assert.match(file.body, /lines_without_rate,1/);
  assert.match(file.body, /S002,2026,1,NON_PO,,EUR,1,1,M/);
  const read = await call('bob', 'fiscal-periods/PeriodsEur?companies=all&$orderby=company_code,origin');
  assert.deepEqual([...new Set(read.body.value.map((row) => row.rate_type))], ['M']);
  assert.equal((await set('EURX')).status, 204);
});

test('a line of unknown origin has its own fiscal period row and is in no EUR total, as in Invoiced', async () => {
  const at = await publishFiscal();
  const [{ load_id }] = await db.run(SELECT.from('jod.mart.Versions').where({ measure: 'fiscal-periods', version: at }));
  const other = { load_id, company_code: 'S002' };
  await db.run(UPDATE('jod.core.InvoiceLines').set({ origin: 'OTHER' }).where(other));
  await db.run(UPDATE('jod.core.FiscalPeriodTotalsEur').set({ origin: 'OTHER' }).where(other));
  for (const rate_type of ['EURX', 'M']) {
    assert.equal((await set(rate_type)).status, 204);
    const answer = (await trend('bob', at)).body;
    const { eur, totals } = (await inEur('bob', 'headline')).body;
    assert.ok(answer.rows.some((row) => row.origin === 'OTHER'), 'the row stays');
    assert.deepEqual([answer.eur.total, answer.eur.state, answer.eur.lines, answer.eur.lines_without_rate],
      [eur.total, eur.state, eur.lines, eur.lines_without_rate]);
    assert.deepEqual([answer.eur.not_converted, answer.eur.used_types], [eur.not_converted, eur.used_types]);
    assert.deepEqual(cells(answer.eur.companies, 'company_code'), cells(totals, 'company_code'));
  }
  assert.equal((await set('EURX')).status, 204);
});

test('fiscal periods in EUR are not shown from a load without rates, nor where the stored periods do not add up', async () => {
  const bare = await publishFiscal({ rates: false });
  const gone = await trend('bob', bare);
  assert.deepEqual([gone.status, gone.body.error.code], [424, 'EurNotAvailable']);
  const damaged = await publishFiscal({
    damage: (load_id) => db.run(UPDATE('jod.core.FiscalPeriodTotalsEur').set({ amount: '1' })
      .where({ load_id, company_code: 'S001', origin: 'PO', rate_type: 'M' })),
  });
  assert.equal((await set('M')).status, 204);
  assert.deepEqual((await trend('bob', damaged)).body.error.code, 'EurHeldBack');
  assert.equal((await set('EURX')).status, 204);
  assert.equal((await trend('bob', damaged)).status, 200);
});

test('an amount too long for its column, from an absurd rate, is a missing rate and stops nothing', async () => {
  const absurd = await publish({
    prepare: (load_id) => db.run(UPDATE('jod.raw.TCURR').set({ UKURS: '9999999', TFACT: 999999999 })
      .where({ load_id, KURST: 'M', FCURR: 'BHD' })),
  });
  assert.deepEqual(await states(absurd), ['EURX ready', 'M incomplete', 'P incomplete']);
  const [{ load_id }] = await db.run(SELECT.from('jod.mart.Versions').where({ measure: 'invoiced', version: absurd }));
  const stored = await db.run(SELECT.from('jod.core.InvoiceLines').where({ load_id, company_code: 'S001' }));
  assert.deepEqual([...new Set(stored.map((row) => `${row.eur_m} ${row.eur_m_reason}`))], ['null unreadable']);
  assert.equal((await call('bob', 'invoiced/Lines?companies=all')).body.value.length, 5);
});

test('a line of unknown origin is in the notes only: nothing beside the EUR figure speaks of it', async () => {
  assert.equal((await set('M')).status, 204);
  const at = await publish();
  const [{ load_id }] = await db.run(SELECT.from('jod.mart.Versions').where({ measure: 'invoiced', version: at }));
  await db.run(UPDATE('jod.core.InvoiceLines').set({ origin: 'OTHER' }).where({ load_id, company_code: 'S002' }));
  const { eur, totals, notes } = (await inEur('bob', 'headline')).body;
  assert.deepEqual(notes.map((row) => [row.company_code, row.origin, row.lines]), [['S002', 'OTHER', 1]]);
  assert.deepEqual(totals.map((row) => row.company_code), ['S001']);
  assert.deepEqual([eur.state, eur.lines, eur.lines_without_rate, eur.not_converted], ['ready', 4, 0, []]);
  const posted = (await lines('bob')).body.value.filter((row) => row.company_code === 'S001' && row.eur_date_source === 'posting');
  assert.equal(eur.posting_date_lines, posted.length);
  assert.equal((await set('EURX')).status, 204);
});

test('EUR totals are held back after a failed check, and not shown from a load without rates', async () => {
  let at = await publish({
    damage: (load_id) => db.run(UPDATE('jod.core.InvoiceLines').set({ eur_eurx: '1' })
      .where({ load_id, company_code: 'S001', document_key: 'FI-2026-1900000001' })),
  });
  const answers = async () => {
    const found = [];
    for (const name of ['summary', 'headline', 'monthly', 'supplierSpend']) {
      const { status, body } = await inEur('bob', name, name === 'supplierSpend' ? `,expected_version=${at}` : '');
      found.push([name, status, body.error?.code]);
    }
    return found;
  };
  assert.deepEqual(await answers(), ['summary', 'headline', 'monthly', 'supplierSpend'].map((name) => [name, 424, 'EurHeldBack']));
  assert.equal((await total('bob', 'headline')).status, 200);
  at = await publish({ rates: false });
  assert.deepEqual(await answers(), ['summary', 'headline', 'monthly', 'supplierSpend'].map((name) => [name, 424, 'EurNotAvailable']));
});

test('migration entries stay in Invoiced, and each company that has them is told how many and how much', async () => {
  assert.equal((await set('EURX')).status, 204);
  // One document of each company is a migration upload.
  await publish({
    prepare: (load_id) => db.run(UPDATE('jod.raw.BKPF').set({ BLART: 'ZZ' })
      .where({ load_id, MANDT: '300', BELNR: { in: ['1900000001', '1900000002'] } })),
  });
  const rows = (await call('bob', 'invoiced/Lines?companies=all')).body.value;
  assert.equal(rows.length, 5, 'they are not left out');
  const moved = rows.filter((row) => /-190000000[12]$/.test(row.document_key));
  assert.equal(moved.length, 2);
  const note = (answer) => answer.migration_entries.map((row) => [row.company_code, row.basis, row.currency, row.lines, Number(row.total)]);
  const wanted = moved.flatMap((row) => [
    [row.company_code, 'DOCUMENT', row.currency_document, 1, Number(row.net_document)],
    [row.company_code, 'LOCAL', row.currency_local, 1, Number(row.net_local)],
  ]).sort();
  for (const name of ['summary', 'headline', 'monthly']) {
    assert.deepEqual(note((await total('bob', name)).body).sort(), wanted, name);
  }
  const euro = (await inEur('bob', 'headline')).body;
  const amounts = (await lines('bob')).body.value.filter((row) => /-190000000[12]$/.test(row.document_key));
  assert.deepEqual(note(euro), amounts.map((row) => [row.company_code, 'EUR', 'EUR', 1, Number(row.amount_eur)]));
  assert.deepEqual(euro.migration_entries.map((row) => row.lines_without_rate), [0, 0]);
  assert.deepEqual([...new Set((await total('alice', 'headline')).body.migration_entries.map((row) => row.company_code))], ['S001']);
  // Outside their dates there are none, and M has no rate for the second company's.
  assert.deepEqual((await total('bob', 'headline', ',date_from=2027-01-01,date_to=2027-01-31')).body.migration_entries, []);
  assert.equal((await set('M')).status, 204);
  const open = (await inEur('bob', 'summary')).body.migration_entries.at(-1);
  assert.deepEqual([open.company_code, open.total ?? null, open.lines_without_rate], ['S002', null, 1]);
  assert.equal((await set('EURX')).status, 204);
});

test('the readiness, the days of a month and the named rates follow the chosen dates', async () => {
  assert.equal((await set('EURX')).status, 204);
  // JPY quoted from EUR here, and only the line posted on the 5th is in JPY.
  const at = await publish({
    prepare: async (load_id) => {
      await db.run(DELETE.from('jod.raw.TCURR').where({ load_id, KURST: 'EURX', FCURR: 'JPY' }));
      await db.run(INSERT.into('jod.raw.TCURR').entries({
        load_id, source: 'synthetic', MANDT: '300', KURST: 'EURX', FCURR: 'EUR', TCURR: 'JPY', GDATU: gdatu('20260101'),
        UKURS: '160', FFACT: 1, TFACT: 1,
      }));
      await db.run(INSERT.into('jod.raw.TCURV').entries({ load_id, source: 'synthetic', MANDT: '300', KURST: 'EURX', XINVR: 'X' }));
    },
  });
  const dates = (date_from, date_to) => `,date_from=${date_from},date_to=${date_to}`;
  const month = (from, to) => inEur('bob', 'monthly', `${dates(from, to)},expected_version=${at}`);
  const whole = (await inEur('bob', 'headline')).body;
  assert.deepEqual([whole.readiness, whole.eur.from_eur, whole.eur.oldest_rate], ['ready', ['JPY'], '2026-01-01']);
  const inner = (await month('2026-01-03', '2026-01-04')).body;
  assert.deepEqual([inner.readiness, inner.eur.from_eur, inner.eur.oldest_rate], ['ready', [], '2026-01-03']);
  assert.deepEqual(inner.months.map((row) => [row.month, row.company_code, row.date_from, row.date_to]),
    [['2026-01', 'S001', '2026-01-03', '2026-01-04']]);
  for (const answer of [
    await inEur('bob', 'summary', dates('2026-01-03', '2026-02-28')),
    await inEur('bob', 'headline', dates('2025-12-01', '2026-01-04')),
    await month('2026-01-03', '2026-02-28'),
  ]) assert.equal(answer.body.readiness, 'partial');
});

test('a purchase order invoice is a migration entry by its accounting document, and the entries follow the total', async () => {
  assert.equal((await set('EURX')).status, 204);
  const at = await publish({
    prepare: async (load_id) => {
      // 5100000001 became a migration document. The documents of 5100000002 disagree, so it has no type.
      await db.run(UPDATE('jod.raw.BKPF').set({ BLART: 'ZZ' })
        .where({ load_id, MANDT: '300', BELNR: { in: ['5000000001', '1900000002'] } }));
      await db.run(INSERT.into('jod.raw.BKPF').entries(
        [['5000000002', 'ZZ'], ['5000000003', 'RE'], ['5000000004', 'ZZ']].map(([BELNR, BLART]) => ({
          load_id, source: 'synthetic', MANDT: '300', BUKRS: 'S001', BELNR, GJAHR: '2026', BLART, BUDAT: '20260103',
          AWTYP: 'RMRP', AWKEY: '51000000022026',
        }))));
    },
  });
  const [{ load_id }] = await db.run(SELECT.from('jod.mart.Versions').where({ measure: 'invoiced', version: at }));
  const stored = await db.run(SELECT.from('jod.core.InvoiceLines')
    .where({ load_id, document_key: { like: 'MM-%' } }).orderBy('document_key'));
  assert.deepEqual(stored.map((row) => row.document_type), ['ZZ', null]);
  const entries = async (answer) => (await answer).body.migration_entries.map((row) => [row.company_code, row.basis, row.lines]);
  const days = (date_from, date_to) => `,date_from=${date_from},date_to=${date_to}`;
  assert.deepEqual(await entries(total('bob', 'headline')),
    [['S001', 'DOCUMENT', 1], ['S002', 'DOCUMENT', 1], ['S001', 'LOCAL', 1], ['S002', 'LOCAL', 1]]);
  assert.deepEqual(await entries(inEur('bob', 'headline')), [['S001', 'EUR', 1], ['S002', 'EUR', 1]]);
  // In EUR too, only the reader's companies and the chosen dates.
  assert.deepEqual(await entries(inEur('alice', 'headline')), [['S001', 'EUR', 1]]);
  assert.deepEqual(await entries(inEur('bob', 'headline', days('2026-01-01', '2026-01-01'))), [['S001', 'EUR', 1]]);
  assert.deepEqual(await entries(inEur('bob', 'headline', days('2026-01-02', '2026-01-04'))), []);
  // A line of unknown origin is in neither the total nor the entries.
  await db.run(UPDATE('jod.core.InvoiceLines').set({ origin: 'OTHER' }).where({ load_id, company_code: 'S002' }));
  assert.deepEqual((await total('bob', 'headline')).body.totals.map((row) => row.company_code), ['S001', 'S001']);
  assert.deepEqual(await entries(total('bob', 'headline')), [['S001', 'DOCUMENT', 1], ['S001', 'LOCAL', 1]]);
  assert.deepEqual(await entries(inEur('bob', 'headline')), [['S001', 'EUR', 1]]);
});

test('a line that needs no rate counts under no rate used and no rate date', async () => {
  assert.equal((await set('EURX')).status, 204);
  // JPY quoted from EUR, and only the line of S002, posted on the 5th, is in JPY: its rate and its date show in the
  // notes as long as it has an amount.
  const at = await publish({
    prepare: async (load_id) => {
      await db.run(DELETE.from('jod.raw.TCURR').where({ load_id, KURST: 'EURX', FCURR: 'JPY' }));
      await db.run(INSERT.into('jod.raw.TCURR').entries({
        load_id, source: 'synthetic', MANDT: '300', KURST: 'EURX', FCURR: 'EUR', TCURR: 'JPY', GDATU: gdatu('20260101'),
        UKURS: '160', FFACT: 1, TFACT: 1,
      }));
      await db.run(INSERT.into('jod.raw.TCURV').entries({ load_id, source: 'synthetic', MANDT: '300', KURST: 'EURX', XINVR: 'X' }));
    },
  });
  const [{ load_id }] = await db.run(SELECT.from('jod.mart.Versions').where({ measure: 'invoiced', version: at }));
  const notes = async () => {
    const { eur } = (await inEur('bob', 'headline')).body;
    const { note } = await eurFigures(db, { view: 'jod.core.InvoiceLines', stored: true, measure: 'invoiced', load_id,
      rate_type: 'EURX', where: { load_id, company_code: 'S002' } });
    return [[eur.from_eur, eur.posting_date_lines], [note.from_eur, note.oldest_rate, note.posting_date_lines]];
  };
  assert.deepEqual(await notes(), [[['JPY'], 3], [['JPY'], '2026-01-01', 1]]);
  // The line as a build stores a line of zero. The rate of its currency and date stays stored.
  const zero = Object.fromEntries(['eur_eurx', 'eur_m', 'eur_p'].flatMap((column) => [[column, '0.00'],
    [`${column}_reason`, 'no_rate_needed']]));
  await db.run(UPDATE('jod.core.InvoiceLines').set(zero).where({ load_id, company_code: 'S002' }));
  assert.deepEqual(await notes(), [[[], 2], [[], null, 0]]);
});
