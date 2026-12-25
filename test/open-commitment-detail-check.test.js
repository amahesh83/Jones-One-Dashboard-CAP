// Conditions P1 to P7 of docs/drill-down-pilot-contract.md, with every completeness, swapped-line and pairing case of
// its section 8, on the hand-written pair of detail-fixture.js. P8 and the kept proof are tested in
// open-commitment-line-proof.test.js. Synthetic data only.
import assert from 'node:assert/strict';
import test from 'node:test';
import { failedCondition, proveLines } from '../srv/open-commitment-detail-check.ts';
import { BUSINESS_DATE, db, LOCAL, published as fixture } from './detail-fixture.js';

// Every condition for one clicked group: P1 to P5 as a request checks them, then P6 to P8 from the proof.
async function published(orders) {
  const load = await fixture(orders);
  return { ...load, check: async (over = {}) => {
    const group = { ...load.clicked, ...over };
    return (await failedCondition(db, group)) ?? (await proveLines(db, group)).failed;
  } };
}

/** Each of the two lines takes the other's values of the named fields. */
async function swap(load, first, second, fields) {
  const [a, b] = [await load.lineOf(first), await load.lineOf(second)];
  const taken = (from) => Object.fromEntries(fields.map((field) => [field, from[field]]));
  assert.ok(fields.some((field) => String(a[field]) !== String(b[field])), 'a swap must change something');
  await load.line(first, taken(b));
  await load.line(second, taken(a));
}

const GROUPS = [
  { company_code: 'S001', basis: 'DOCUMENT', currency: 'USD' },
  { company_code: 'S001', basis: 'DOCUMENT', currency: 'EUR' },
  { company_code: 'S001', basis: 'LOCAL', currency: LOCAL },
  { company_code: 'S002', basis: 'DOCUMENT', currency: 'USD' },
  { company_code: 'S002', basis: 'LOCAL', currency: LOCAL },
];

test('unchanged lines pass, for every company, basis and currency, and on a later day', async (t) => {
  const load = await published();
  const all = () => Promise.all(GROUPS.map((group) => load.check(group)));
  assert.deepEqual(await all(), GROUPS.map(() => null));
  // Ages are measured to the business date of the publication, never to today.
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2031-06-30T12:00:00Z') });
  assert.deepEqual(await all(), GROUPS.map(() => null));
});

test('P1: the two measures must be of the same load, and Ageing must be published', async () => {
  const load = await published();
  const other = await published();
  assert.equal(await load.check({ ageing: other.clicked.ageing }), 'P1');
  assert.equal(await load.check({ ageing: null }), 'P1');
});

test('P2: a missing coverage row, a line outside the window or a cut list holds back that company only', async () => {
  const others = { company_code: 'S002' };
  for (const damage of [
    (load) => load.drop('jod.core.CommitmentAgeingCoverage', { company_code: 'S001' }),
    (load) => load.change('jod.core.CommitmentAgeingCoverage', { lines_outside_window: 1 }, { company_code: 'S001' }),
    (load) => load.change('jod.core.CommitmentAgeingCoverage', { lines_truncated: true }, { company_code: 'S001' }),
  ]) {
    const load = await published();
    await damage(load);
    assert.equal(await load.check(), 'P2');
    assert.equal(await load.check(others), null);
  }
});

test('P3: a positive line and an equal return both missing leave the total unchanged, and are still seen', async () => {
  const load = await published();
  await load.drop('jod.core.CommitmentAgeingLines', { document_key: { in: ['C', 'D'] } });
  assert.equal(await load.check(), 'P3');
  assert.equal(await load.check({ company_code: 'S002' }), null);
});

test('P4: every band must hold the number and the sum of its lines, with none on one side only', async () => {
  const wrongBand = await published();
  await wrongBand.line('A', { bucket: '31-60' });
  assert.equal(await wrongBand.check(), 'P4');

  const moved = await published();
  const band = { company_code: 'S001', basis: 'DOCUMENT', currency: 'USD' };
  await moved.change('jod.core.CommitmentAgeingGroups', { open_commitment: '180' }, { ...band, bucket: '0-30' });
  await moved.change('jod.core.CommitmentAgeingGroups', { open_commitment: '90' }, { ...band, bucket: '31-60' });
  assert.equal(await moved.check(), 'P4', 'one band too high and another too low by the same amount');

  const groupMissing = await published();
  await groupMissing.drop('jod.core.CommitmentAgeingGroups', { currency: 'EUR' });
  assert.equal(await groupMissing.check({ currency: 'EUR' }), 'P4', 'a missing Ageing group with a non-zero total');

  const linesMissing = await published();
  await linesMissing.drop('jod.core.CommitmentAgeingLines', { document_key: 'E' });
  await linesMissing.change('jod.core.CommitmentAgeingCoverage', { included_lines: 5 }, { company_code: 'S001' });
  assert.equal(await linesMissing.check({ currency: 'EUR' }), 'P4', 'a band with no line behind it');
});

test('P5: the bands together must equal the Open Commitment group, and only an exact zero is a real zero', async () => {
  const load = await published();
  assert.equal(await load.check({ currency: 'JPY' }), null, 'no line, no band, a published zero');
  assert.equal(await load.check({ currency: 'CHF' }), 'P5', 'no group at all is not a zero');

  await load.change('jod.core.OpenCommitmentGroups', { open_commitment: '1' }, { currency: 'JPY' });
  assert.equal(await load.check({ currency: 'JPY' }), 'P5');
  await load.change('jod.core.OpenCommitmentGroups', { open_commitment: '270.000001' }, { company_code: 'S001', currency: 'USD' });
  assert.equal(await load.check(), 'P5', 'compared at six places');
  await load.drop('jod.core.OpenCommitmentGroups', { company_code: 'S001', currency: 'USD' });
  assert.equal(await load.check(), 'P5');
});

test('P6: equal lines with their age bands swapped, or their band and age, keep every count and sum and are seen', async () => {
  for (const fields of [['bucket'], ['bucket', 'age_days']]) {
    const load = await published();
    await swap(load, 'A', 'B', fields);
    assert.equal(await load.check(), 'P6', fields.join(' and '));
  }
  const outside = await published();
  await outside.change('jod.core.CommitmentAgeingCoverage', { max_lookback_days: 30 }, { company_code: 'S001' });
  assert.equal(await outside.check(), 'P6', 'a stored line older than the window');
  const rules = await published();
  await rules.change('jod.core.CommitmentAgeingCoverage', { metric_revision: 'commitment-ageing-v0' }, { company_code: 'S001' });
  assert.equal(await rules.check(), 'P6', 'bands made by rules this server does not have');
});

test('P4 and P6: a published line count or a stored age that is wrong on its own is seen', async () => {
  const counted = await published();
  const band = { company_code: 'S001', basis: 'DOCUMENT', currency: 'USD', bucket: '0-30' };
  await counted.change('jod.core.CommitmentAgeingGroups', { lines: 5 }, band);
  assert.equal(await counted.check(), 'P4', 'the sum of the band is right and its number of lines is not');

  const aged = await published();
  await aged.line('A', { age_days: 12 });
  assert.equal(await aged.check(), 'P6', 'the date and the band are right and the age is not');
});

test('P7: a wrong sign on the company-currency amount alone is seen, for an order and for a return', async () => {
  for (const [document_key, open_local] of [['A', '-200'], ['C', '80']]) {
    const load = await published();
    // The figure asked for is on the document basis, so no count or sum of it moves.
    await load.line(document_key, { open_local });
    assert.equal(await load.check(), 'P7', document_key);
  }
});

test('P7: equal lines in each other\'s date, company, currency or sign keep every count and sum and are seen', async () => {
  const dated = await published();
  await swap(dated, 'A', 'B', ['bucket', 'age_days', 'document_date']);
  assert.equal(await dated.check(), 'P7', 'band, age and date');

  const company = await published();
  await swap(company, 'A', 'G', ['company_code']);
  assert.equal(await company.check(), 'P7');
  assert.equal(await company.check({ company_code: 'S002' }), 'P7');

  const currency = await published();
  await swap(currency, 'A', 'E', ['currency_document']);
  assert.equal(await currency.check(), 'P7');
  assert.equal(await currency.check({ currency: 'EUR' }), 'P7');

  const sign = await published();
  await swap(sign, 'C', 'D', ['open_document', 'open_local']);
  assert.equal(await sign.check(), 'P7', 'equal amounts between an order and a return');
});

test('P7: the order, the item, the category and the local currency are those of the same load', async () => {
  for (const [name, damage] of [
    ['no order', (load) => load.drop('jod.raw.EKKO', { EBELN: 'A' })],
    ['no item', (load) => load.drop('jod.raw.EKPO', { EBELN: 'A' })],
    ['another category', (load) => load.change('jod.raw.EKKO', { BSTYP: 'L' }, { EBELN: 'A' })],
    ['another local currency', (load) => load.change('jod.raw.T001', { WAERS: 'CHF' }, { BUKRS: 'S001' })],
    ['a return marked as an order', (load) => load.change('jod.raw.EKPO', { RETPO: '' }, { EBELN: 'C' })],
  ]) {
    const load = await published();
    // A later load that holds the same orders rightly must not stand in for this one.
    await published();
    await damage(load);
    assert.equal(await load.check(), 'P7', name);
  }
});

test('P6: each age at the edge of a band passes in its own band, and nothing older, later or unreadable does', async () => {
  const dayBefore = (days) => new Date(Date.parse(`${BUSINESS_DATE}T00:00:00Z`) - days * 86_400_000).toISOString().slice(0, 10);
  const order = (age_days, bucket, document_date = dayBefore(age_days)) => ({ document_key: 'A', company_code: 'S001',
    currency: 'USD', document_date, age_days, bucket, open: 100 });
  for (const [age, band] of [[0, '0-30'], [30, '0-30'], [31, '31-60'], [60, '31-60'], [61, '61-90'], [90, '61-90'],
    [91, '91+'], [730, '91+']]) {
    const load = await published([order(age, band)]);
    // The proof walks the orders of the load's year, so the load is of the order's year.
    await load.change('jod.load.LoadHeader', { year: order(age, band).document_date.slice(0, 4) });
    assert.equal(await load.check(), null, `age ${age}`);
  }
  for (const [name, line] of [
    ['one day older than the window', order(731, '91+')],
    ['after the business date', order(-1, '0-30')],
  ]) {
    assert.equal(await (await published([line])).check(), 'P6', name);
  }
  // The model would tidy these on the way in, so they are written past it. 29 February 2025 counts as 305 days, as
  // 1 March does.
  for (const [value, age, band] of [['unknown', 11, '0-30'], ['2025-02-29', 305, '91+']]) {
    const load = await published([order(age, band)]);
    await db.run(`UPDATE jod_core_CommitmentAgeingLines SET document_date = '${value}' WHERE load_id = '${load.load_id}'`);
    assert.equal(await load.check(), 'P6', value);
  }
});

test('P7: a missing company currency, or a row of another source or client, never fills the gap', async () => {
  const noCurrency = await published();
  await noCurrency.change('jod.raw.T001', { WAERS: null }, { BUKRS: 'S001' });
  assert.equal(await noCurrency.check(), 'P7');
  // Without its company row the load publishes no coverage row for the company, which already holds it back.
  const noCompany = await published();
  await noCompany.drop('jod.raw.T001', { BUKRS: 'S001' });
  assert.equal(await noCompany.check(), 'P2');
  for (const elsewhere of [{ source: 'other' }, { MANDT: '999' }]) {
    const load = await published();
    await load.change('jod.raw.EKKO', elsewhere, { EBELN: 'A' });
    assert.equal(await load.check(), 'P7', JSON.stringify(elsewhere));
  }
});

test('a company with more than 5,000 lines passes with all of them, and not with one short', async () => {
  const many = Array.from({ length: 5001 }, (_, i) => ({ document_key: String(1_000_000 + i), company_code: 'S001',
    currency: 'USD', document_date: '2025-12-20', age_days: 11, bucket: '0-30', open: 1 }));
  const load = await published(many);
  assert.equal(await load.check(), null);
  await load.drop('jod.core.CommitmentAgeingLines', { document_key: '1005000' });
  assert.equal(await load.check(), 'P3');
});
