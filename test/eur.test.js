// What every report does to show EUR (srv/eur.ts): the source amount, the three amounts of a line with their rates and
// gaps, the status per rate type and the checks E1 to E5. Made-up rates and amounts only.
import assert from 'node:assert/strict';
import test from 'node:test';
import cds from '@sap/cds';
import {
  checkEuroCompanies, checkEuroLines, checkGaps, checkGroups, checkRecalculation, checkTotal, eurBuild, eurLine, eurSource, eurStatus,
} from '../srv/eur.ts';
import { rateBook } from '../srv/group-currency.ts';

const gdatu = (iso) => String(99_999_999 - Number(iso.replaceAll('-', '')));
const rate = (KURST, FCURR, UKURS, from = '2025-06-01', TCURR = 'EUR') =>
  ({ KURST, FCURR, TCURR, GDATU: gdatu(from), UKURS, FFACT: 1, TFACT: 1 });
// EURX holds GBP (indirect) and USD; M holds GBP only; P holds nothing.
const tables = { rates: [rate('EURX', 'GBP', '-0.8'), rate('EURX', 'USD', '0.5'), rate('M', 'GBP', '1.2')], factors: [], types: [] };
const DATE = '2025-06-30';
const amounts = (local, currency_local, document, currency_document) => ({ local, currency_local, document, currency_document });

const LINES = [
  { company_code: 'S001', ...amounts('80', 'GBP', '80', 'GBP') },
  { company_code: 'S001', ...amounts('40', 'GBP', '100', 'USD') },
  { company_code: 'S002', ...amounts('25.5', 'EUR', '30', 'USD') },
];
function built() {
  const book = eurBuild(rateBook(tables), 'load-1', 'invoiced');
  const lines = LINES.map((line) => ({ ...line, ...book.line({ company_code: line.company_code, source: eurSource(line), rateDate: DATE }) }));
  return { lines, gaps: book.gaps(), used: book.ratesUsed() };
}

test('a company with books in EUR shows its books amount; any other converts the document amount', () => {
  assert.deepEqual(eurSource(LINES[2]), { amount: '25.5', currency: 'EUR' });
  assert.deepEqual(eurSource(LINES[1]), { amount: '100', currency: 'USD' });
  assert.deepEqual(eurSource(LINES[1], 'company'), { amount: '40', currency: 'GBP' });
});

test('each line gets the three amounts, with the rates used and every gap counted', () => {
  const { lines, gaps, used } = built();
  assert.deepEqual(lines.map((line) => [line.eur_eurx, line.eur_m, line.eur_p]),
    [['100.00', '96.00', null], ['50.00', null, null], ['25.50', '25.50', '25.50']]);
  assert.deepEqual(used.map((row) => [row.rate_type, row.currency, row.used_type, row.rate]).sort(),
    [['EURX', 'GBP', 'EURX', '-0.8'], ['EURX', 'USD', 'EURX', '0.5'], ['M', 'GBP', 'M', '1.2']]);
  assert.deepEqual(gaps.map((gap) => [gap.rate_type, gap.company_code, gap.month, gap.currency, gap.reason, gap.lines, gap.amount]).sort(), [
    ['M', 'S001', '2025-06', 'USD', 'no_rate', 1, '100'],
    ['P', 'S001', '2025-06', 'GBP', 'no_rate', 1, '80'],
    ['P', 'S001', '2025-06', 'USD', 'no_rate', 1, '100'],
  ]);
  assert.deepEqual(eurStatus(gaps, []), [
    { rate_type: 'EURX', state: 'ready', reason: '' },
    { rate_type: 'M', state: 'incomplete', reason: '1 lines without a rate' },
    { rate_type: 'P', state: 'incomplete', reason: '2 lines without a rate' },
  ]);
  assert.equal(eurStatus(gaps, [{ check: 'E3', rate_type: 'M', company_code: 'S001' }])[1].state, 'failed');
});

test('E1 and E2: a euro line that is not its books amount, or a missing amount that is not counted, is seen', () => {
  const { lines, gaps } = built();
  assert.deepEqual([checkEuroCompanies(lines), checkGaps(lines, gaps)], [[], []]);
  assert.deepEqual(checkEuroCompanies([{ ...lines[2], eur_m: '25.51' }]), [{ check: 'E1', rate_type: 'M', company_code: 'S002' }]);
  const documentAmount = (line) => ({ amount: line.document, currency: line.currency_document });
  assert.deepEqual(checkEuroLines([{ ...lines[2], currency_document: 'EUR', document: '25.5' }], documentAmount), []);
  assert.deepEqual(checkEuroLines([{ ...lines[2], currency_document: 'EUR', document: '30' }], documentAmount).map((entry) => entry.rate_type),
    ['EURX', 'M', 'P'], 'a EUR document of an intercompany line shows its document amount');
  assert.deepEqual(checkGaps(lines, gaps.filter((gap) => gap.rate_type !== 'M')), [{ check: 'E2', rate_type: 'M', company_code: 'S001' }]);
  assert.deepEqual(checkGaps([{ ...lines[0], eur_eurx: null }], []).map((entry) => entry.rate_type), ['EURX', 'P']);
});

test('E3 and E5: a group or a total that is not the sum of its lines is seen', () => {
  const { lines } = built();
  const keyOf = (line) => line.company_code;
  const groups = [
    ['S001', 'EURX', '150.00', 0], ['S001', 'M', '96.00', 1], ['S001', 'P', '0', 2],
    ['S002', 'EURX', '25.50', 0], ['S002', 'M', '25.50', 0], ['S002', 'P', '25.50', 0],
  ].map(([company_code, rate_type, amount, missing]) => ({ key: company_code, company_code, rate_type, amount, missing }));
  assert.deepEqual(checkGroups(lines, keyOf, groups), []);
  const damaged = [{ ...groups[0], amount: '150.01' }, { ...groups[1], missing: 0 }, ...groups.slice(2, 5)];
  assert.deepEqual(checkGroups(lines, keyOf, damaged).map((entry) => [entry.rate_type, entry.company_code]),
    [['EURX', 'S001'], ['M', 'S001'], ['P', 'S002']]);
  const totals = new Map([['S001', '150.00'], ['S002', '25.50']]);
  assert.deepEqual(checkTotal('EURX', '175.50', totals), []);
  assert.deepEqual(checkTotal('EURX', '150.00', totals), [{ check: 'E5', rate_type: 'EURX', company_code: '' }]);
});

const SUM = {
  company_code: 'S001', currency: 'GBP', rateDate: DATE, source: '80', lines: 1,
  eur: { EURX: { amount: '100.00', lines: 1 }, M: { amount: '96.00', lines: 1 }, P: { amount: '0', lines: 0 } },
};
const failedTypes = (sum, over = tables) => checkRecalculation([sum], over).map((entry) => entry.rate_type);

test('E4: the recalculation agrees with sound sums and sees a turned rate, swapped factors and a lost amount', () => {
  assert.deepEqual(failedTypes(SUM), []);
  // What a wrong direction would have stored: 80 × 0.8.
  assert.deepEqual(failedTypes({ ...SUM, eur: { ...SUM.eur, EURX: { amount: '64.00', lines: 1 } } }), ['EURX']);
  assert.deepEqual(failedTypes(SUM, { ...tables, factors: [{ KURST: 'M', FCURR: 'GBP', TCURR: 'EUR', GDATU: gdatu('2025-01-01'), FFACT: 10, TFACT: 1 }] }), ['M']);
  assert.deepEqual(failedTypes({ ...SUM, eur: { ...SUM.eur, M: { amount: '0', lines: 0 } } }), ['M'], 'a rate exists, but no line has an amount');
  assert.deepEqual(failedTypes({ ...SUM, eur: { ...SUM.eur, P: { amount: '80.00', lines: 1 } } }), ['P'], 'an amount without any rate');
  assert.deepEqual(failedTypes({ ...SUM, lines: 2 }), ['EURX', 'M'], 'a line of the group has no amount');
});

test('E4 takes the alternative type, the opposite direction and the age limit as the rules say', () => {
  const only = (rows, factors = [], types = []) => ({ rates: rows, factors, types });
  const sum = (amount) => ({ ...SUM, eur: { EURX: { amount, lines: 1 }, M: { amount: '0', lines: 0 }, P: { amount: '0', lines: 0 } } });
  const back = [rate('EURX', 'EUR', '0.8', '2025-06-01', 'GBP')];
  assert.deepEqual(failedTypes(sum('100.00'), only(back, [{ KURST: 'EURX', FCURR: 'EUR', TCURR: 'GBP', GDATU: gdatu('2025-01-01'), FFACT: 1, TFACT: 1 }], [{ KURST: 'EURX', XINVR: 'X' }])), []);
  const old = only([rate('EURX', 'GBP', '1.25', '2024-06-01')]);
  assert.deepEqual(failedTypes(sum('100.00'), old), ['EURX'], 'older than 366 days');
  const pointed = only([rate('EURX', 'GBP', '1.25')], [{ KURST: 'M', FCURR: 'GBP', TCURR: 'EUR', GDATU: gdatu('2025-01-01'), FFACT: 1, TFACT: 1, ABWCT: 'EURX', ABWGA: '' }]);
  assert.deepEqual(failedTypes({ ...sum('100.00'), eur: { ...sum('100.00').eur, M: { amount: '100.00', lines: 1 } } }, pointed), []);
});

test('the rate type is EURX until an admin changes it, only the three are allowed, and it is in use', async () => {
  const { settingDef } = await import('../srv/admin-settings-registry.ts');
  const def = settingDef('currency.eur_rate_type');
  assert.deepEqual([def.default, def.check('M'), def.check('P'), def.noConsumer], ['EURX', 'M', 'P', undefined]);
  for (const value of ['eurx', 'P/EURX', ['M'], '']) assert.throws(() => def.check(value), JSON.stringify(value));
});

test('the rates and gaps of a measure can be stored, and are cleared with it by a rebuild', async () => {
  const db = await cds.deploy(await cds.load('db')).to({ kind: 'sqlite', credentials: { url: ':memory:' } });
  const { INSERT, SELECT } = cds.ql;
  const { gaps, used } = built();
  await db.run(INSERT.into('jod.core.EurGaps').entries(gaps));
  await db.run(INSERT.into('jod.core.EurRatesUsed').entries(used));
  await db.run(INSERT.into('jod.mart.EurStatus').entries(eurStatus(gaps, []).map((state) => ({ measure: 'invoiced', version: 1, ...state }))));
  assert.equal((await db.run(SELECT.from('jod.core.EurGaps'))).length, 3);
  const { SHARED_CORE_TABLES } = await import('../load/rebuild.ts');
  for (const table of ['EurRatesUsed', 'EurGaps']) assert.ok(SHARED_CORE_TABLES.includes(table), table);
  await db.disconnect();
});

test('E4 gives no rate where the module gives none: two rows with one date, or a date that cannot be read', () => {
  const nothing = { ...SUM, eur: { EURX: { amount: '0', lines: 0 }, M: { amount: '0', lines: 0 }, P: { amount: '0', lines: 0 } } };
  const rows = [rate('EURX', 'GBP', '1.25')];
  for (const extra of [rate('EURX', 'GBP', '2'), { ...rate('EURX', 'GBP', '2'), GDATU: 'today' }]) {
    const spoiled = { rates: [...rows, extra], factors: [], types: [] };
    const book = eurBuild(rateBook(spoiled), 'load-1', 'invoiced');
    assert.equal(book.line({ company_code: 'S001', source: { amount: '80', currency: 'GBP' }, rateDate: DATE }).eur_eurx, null);
    assert.deepEqual(failedTypes(nothing, spoiled), []);
  }
});

// ----- What the module and the checks must notice, case by case -----

const factor = (KURST, FCURR, FFACT, TFACT = 1, extra = {}, from = '2025-01-01', TCURR = 'EUR') =>
  ({ KURST, FCURR, TCURR, GDATU: gdatu(from), FFACT, TFACT, ...extra });
const tablesOf = (rates, factors = [], types = []) => ({ rates, factors, types });
const gbp = (amount) => ({ amount, currency: 'GBP' });
const build = (over = tables) => eurBuild(rateBook(over), 'load-1', 'invoiced');

test('a gap counts every line and adds its amount, and is kept apart by company, month, currency and reason', () => {
  const book = build(tablesOf([rate('EURX', 'USD', '0.5', '2025-07-10'), rate('EURX', 'CHF', '0', '2025-01-01')]));
  const line = (company_code, amount, currency, rateDate) =>
    book.line({ company_code, source: { amount, currency }, rateDate });
  line('S001', '10', 'USD', '2025-06-02');
  line('S001', '5.5', 'USD', '2025-06-03');
  line('S002', '1', 'USD', '2025-06-02');
  line('S001', '2', 'USD', '2025-05-02');
  line('S001', '3', 'JPY', '2025-06-02');
  line('S001', '4', 'CHF', '2025-06-02');
  const found = book.gaps().filter((gap) => gap.rate_type === 'EURX')
    .map((gap) => [gap.company_code, gap.month, gap.currency, gap.reason, gap.lines, gap.amount, gap.first_rate]).sort();
  assert.deepEqual(found, [
    ['S001', '2025-05', 'USD', 'first_rate_later', 1, '2', '2025-07-10'],
    ['S001', '2025-06', 'CHF', 'rate_zero', 1, '4', null],
    ['S001', '2025-06', 'JPY', 'no_rate', 1, '3', null],
    ['S001', '2025-06', 'USD', 'first_rate_later', 2, '15.5', '2025-07-10'],
    ['S002', '2025-06', 'USD', 'first_rate_later', 1, '1', '2025-07-10'],
  ]);
  // Two reasons in one company, month and currency stay two gaps: before the first rate, and on a rate of zero.
  const two = build(tablesOf([rate('EURX', 'CHF', '0', '2025-06-15')]));
  for (const rateDate of ['2025-06-02', '2025-06-20']) {
    two.line({ company_code: 'S001', source: { amount: '1', currency: 'CHF' }, rateDate });
  }
  assert.deepEqual(two.gaps().filter((gap) => gap.rate_type === 'EURX').map((gap) => gap.reason).sort(),
    ['first_rate_later', 'rate_zero']);
});

test('each rate used is kept for its own date, with its age, direction, factors and whether the factors differ', () => {
  const book = build(tablesOf(
    [rate('EURX', 'GBP', '1.25', '2025-01-01'), rate('EURX', 'EUR', '0.8', '2025-06-01', 'CHF')],
    [factor('EURX', 'GBP', 10, 1)], [{ KURST: 'EURX', XINVR: 'X' }]));
  book.line({ company_code: 'S001', source: gbp('80'), rateDate: '2025-01-15' });
  book.line({ company_code: 'S001', source: gbp('80'), rateDate: DATE });
  book.line({ company_code: 'S001', source: { amount: '8', currency: 'CHF' }, rateDate: DATE });
  const used = book.ratesUsed().filter((row) => row.rate_type === 'EURX')
    .map((row) => [row.currency, row.rate_date, row.direction, row.old, row.factors_differ, row.factor_from]).sort();
  // The CHF row has factors of its own and TCURF has none for EUR to CHF, so nothing differs there.
  assert.deepEqual(used, [
    ['CHF', DATE, 'opposite', false, false, '1'],
    ['GBP', '2025-01-15', 'wanted', false, true, '10'],
    ['GBP', DATE, 'wanted', true, true, '10'],
  ]);
});

test('E1 sees a EUR line without its EUR amount, and E2 sees more gaps than lines without an amount', () => {
  const { lines, gaps } = built();
  assert.deepEqual(checkEuroCompanies([{ ...lines[2], eur_p: null }]), [{ check: 'E1', rate_type: 'P', company_code: 'S002' }]);
  const counted = gaps.map((gap) => (gap.rate_type === 'M' ? { ...gap, lines: gap.lines + 1 } : gap));
  assert.deepEqual(checkGaps(lines, counted), [{ check: 'E2', rate_type: 'M', company_code: 'S001' }]);
});

// One company, one currency and one date: what the module makes of `lines` equal lines, and what E4 says about it.
function recalculation(over, { amount = '80', currency = 'GBP', rateDate = DATE, lines = 1, add = 0 } = {}) {
  const book = build(over);
  const columns = book.line({ company_code: 'S001', source: { amount, currency }, rateDate });
  const eur = Object.fromEntries([['EURX', 'eur_eurx'], ['M', 'eur_m'], ['P', 'eur_p']].map(([type, column]) => [type,
    columns[column] === null ? { amount: '0', lines: 0 } : { amount: String(Number(columns[column]) * lines + add), lines }]));
  const sum = { company_code: 'S001', currency, rateDate, source: String(Number(amount) * lines), lines, eur };
  return { eurx: columns.eur_eurx, failed: checkRecalculation([sum], over).map((entry) => entry.rate_type) };
}
const agreed = (over, expected, options) => assert.deepEqual(recalculation(over, options), { eurx: expected, failed: [] });

test('E4 allows half a cent for each line and no more', () => {
  const one = tablesOf([rate('EURX', 'GBP', '1.25')]);
  assert.deepEqual(recalculation(one, { add: 0.004 }).failed, []);
  assert.deepEqual(recalculation(one, { add: 0.006 }).failed, ['EURX']);
  assert.deepEqual(recalculation(one, { lines: 3, add: 0.012 }).failed, []);
  assert.deepEqual(recalculation(one, { lines: 3, add: -0.017 }).failed, ['EURX']);
});

test('E4 takes the newest rate on or before the date, up to 366 days old, never a later one', () => {
  agreed(tablesOf([rate('EURX', 'GBP', '1.25', '2025-03-01'), rate('EURX', 'GBP', '2', '2025-06-30'),
    rate('EURX', 'GBP', '3', '2025-07-01'), rate('EURX', 'GBP', '4', '2024-09-01')]), '160.00');
  agreed(tablesOf([rate('EURX', 'GBP', '1.25', '2024-06-29')]), '100.00');
  agreed(tablesOf([rate('EURX', 'GBP', '1.25', '2024-06-28')]), null);
  agreed(tablesOf([rate('EURX', 'GBP', '1.25', '2025-07-01')]), null);
});

test('E4 turns a rate round only with XINVR of the used type, and takes the factors of the used type and direction', () => {
  const back = rate('EURX', 'EUR', '0.8', '2025-06-01', 'GBP');
  const factors = [factor('EURX', 'EUR', 1, 1, {}, '2025-01-01', 'GBP'), factor('EURX', 'GBP', 7, 1)];
  agreed(tablesOf([back], factors, [{ KURST: 'EURX', XINVR: 'X' }]), '100.00');
  agreed(tablesOf([back], factors), null);
  agreed(tablesOf([back], factors, [{ KURST: 'M', XINVR: 'X' }, { KURST: 'EURX', XINVR: '' }]), null);
  // Factors: TCURF before the rate row, for the type really used and the direction of the rate.
  const own = { ...rate('EURX', 'GBP', '1.25'), FFACT: 100, TFACT: 1 };
  agreed(tablesOf([own]), '1.00');
  agreed(tablesOf([own], [factor('EURX', 'GBP', 10, 1), factor('EURX', 'EUR', 3, 1, {}, '2025-01-01', 'GBP')]), '10.00');
  const pointed = [factor('M', 'GBP', 1000, 1, { ABWCT: 'EURX', ABWGA: '' }), factor('EURX', 'GBP', 2, 1)];
  const both = tablesOf([rate('EURX', 'GBP', '1.25')], pointed);
  const sum = { company_code: 'S001', currency: 'GBP', rateDate: DATE, source: '80', lines: 1,
    eur: { EURX: { amount: '50.00', lines: 1 }, M: { amount: '50.00', lines: 1 }, P: { amount: '0', lines: 0 } } };
  assert.deepEqual(checkRecalculation([sum], both), [], 'M points to EURX: its rate and its factors');
});

test('E4 follows the alternative type from its date on, and leaves an amount in EUR as it is', () => {
  const rates = [rate('EURX', 'GBP', '1.25'), rate('M', 'GBP', '2')];
  const alternative = (ABWGA) => tablesOf(rates, [factor('EURX', 'GBP', 1, 1, { ABWCT: 'M', ABWGA })]);
  agreed(alternative(''), '160.00');
  agreed(alternative('99999999'), '160.00');
  agreed(alternative(gdatu(DATE)), '160.00');
  agreed(alternative(gdatu('2025-07-01')), '100.00');
  agreed(tablesOf([]), '80.00', { currency: 'EUR' });
  assert.deepEqual(recalculation(tablesOf([]), { currency: 'EUR', add: 1 }).failed, ['EURX', 'M', 'P']);
});

test('a stored date that is no day gives no rate to what needs it: a gap with its reason, and E4 agrees', () => {
  const good = rate('EURX', 'GBP', '1.25');
  const usd = rate('EURX', 'USD', '0.5');
  const spoiled = [
    ...['79749768', '00000000', '99999999'].map((GDATU) => tablesOf([good, usd, { ...good, GDATU }])),
    tablesOf([good, usd], [factor('EURX', 'GBP', 1, 1), { ...factor('EURX', 'GBP', 1, 1), GDATU: '79749768' }]),
    tablesOf([good, usd, rate('M', 'GBP', '2')], [factor('EURX', 'GBP', 1, 1, { ABWCT: 'M', ABWGA: '79749768' })]),
  ];
  for (const over of spoiled) {
    agreed(over, null);
    agreed(over, '40.00', { currency: 'USD' });
    const book = build(over);
    const lines = [{ company_code: 'S001', ...book.line({ company_code: 'S001', source: gbp('80'), rateDate: DATE }) }];
    assert.deepEqual(book.gaps().filter((gap) => gap.rate_type === 'EURX').map((gap) => [gap.reason, gap.lines]),
      [['unreadable', 1]], 'listed for the administrator');
    assert.deepEqual(checkGaps(lines, book.gaps()), []);
  }
});

test('E4 reads the rate rows once, however many sums it checks', () => {
  let reads = 0;
  const counted = Array.from({ length: 2000 }, (_, i) => {
    const day = new Date(Date.UTC(2020, 0, 1) + i * 86_400_000).toISOString().slice(0, 10);
    const row = rate('EURX', 'GBP', '1.25', day);
    return Object.defineProperty(row, 'KURST', { get: () => { reads += 1; return 'EURX'; } });
  });
  const sum = { company_code: 'S001', currency: 'GBP', rateDate: DATE, source: '80', lines: 1,
    eur: { EURX: { amount: '100.00', lines: 1 }, M: { amount: '0', lines: 0 }, P: { amount: '0', lines: 0 } } };
  assert.deepEqual(checkRecalculation(Array.from({ length: 500 }, () => sum), tablesOf(counted)), []);
  assert.ok(reads <= counted.length, `${reads} reads of ${counted.length} rows`);
});

// A zero amount needs no rate. There is no P rate at all, and no M rate for USD.
test('a line with both amounts zero is 0.00 EUR without a rate: no rate is used and no gap is counted', () => {
  const book = eurBuild(rateBook(tables), 'load-1', 'invoiced');
  const line = eurLine(book, 'S001', amounts('0.000', 'GBP', '0', 'USD'), { date: DATE, source: 'order' });
  assert.deepEqual([line.eur_eurx, line.eur_m, line.eur_p], ['0.00', '0.00', '0.00']);
  assert.deepEqual([line.eur_eurx_reason, line.eur_m_reason, line.eur_p_reason],
    ['no_rate_needed', 'no_rate_needed', 'no_rate_needed']);
  assert.deepEqual([book.ratesUsed(), book.gaps()], [[], []]);
  assert.deepEqual(eurStatus(book.gaps(), []).map((state) => state.state), ['ready', 'ready', 'ready']);
  // A report that holds one amount only tests that one.
  assert.equal(book.line({ company_code: 'S001', source: { amount: '-0.00', currency: 'USD' }, rateDate: DATE }).eur_p, '0.00');
});

test('zero is per line, of both amounts, before rounding; an empty amount is not zero', () => {
  const book = eurBuild(rateBook(tables), 'load-1', 'invoiced');
  const under = (line) => eurLine(book, 'S001', line, { date: DATE, source: 'order' });
  // An exchange difference: nothing in the document currency, something in the books.
  assert.equal(under(amounts('0.01', 'GBP', '0', 'USD')).eur_p_reason, 'no_rate');
  // Too small to show, but not zero.
  assert.equal(under(amounts('0.001', 'BHD', '0.001', 'BHD')).eur_p, null);
  // Lines that add up to zero each need their rate.
  assert.deepEqual([under(amounts('5', 'GBP', '5', 'USD')).eur_p, under(amounts('-5', 'GBP', '-5', 'USD')).eur_p], [null, null]);
  for (const empty of ['', null]) {
    const source = { amount: '0', currency: 'USD' };
    assert.equal(book.line({ company_code: 'S001', source, rateDate: DATE, other: empty }).eur_p, null, `other ${empty}`);
  }
  // One zero line and one other line without a rate: incomplete, and one line counted.
  const two = eurBuild(rateBook(tables), 'load-1', 'invoiced');
  for (const line of [amounts('0', 'GBP', '0', 'USD'), amounts('5', 'GBP', '5', 'USD')]) {
    eurLine(two, 'S001', line, { date: DATE, source: 'order' });
  }
  assert.deepEqual(two.gaps().filter((gap) => gap.rate_type === 'P').map((gap) => gap.lines), [1]);
});

test('E2 and E4 hold the zero lines to 0.00 and count them themselves', () => {
  const zero = { company_code: 'S001', eur_eurx: '0.00', eur_m: '0.00', eur_p: '0.00', eur_eurx_reason: 'no_rate_needed',
    eur_m_reason: 'no_rate_needed', eur_p_reason: 'no_rate_needed' };
  assert.deepEqual(checkGaps([zero], []), []);
  assert.deepEqual(checkGaps([{ ...zero, eur_p: '1.00' }], []), [{ check: 'E2', rate_type: 'P', company_code: 'S001' }]);
  // Two lines of one currency and day: 80 and a zero one. There is no P rate, so only the zero line has a P amount.
  const stored = (amount, lines, zeros) => ({ amount, lines, zeros });
  const sum = { ...SUM, lines: 2, zeros: 1, eur: { EURX: stored(SUM.eur.EURX.amount, 2, 1), M: stored(SUM.eur.M.amount, 2, 1), P: stored('0.00', 1, 1) } };
  assert.deepEqual(failedTypes(sum), []);
  assert.deepEqual(failedTypes({ ...sum, zeros: 0 }), ['EURX', 'M', 'P'], 'a line says it needs no rate, and is not zero');
  assert.deepEqual(failedTypes({ ...sum, eur: { ...sum.eur, P: stored('0.00', 0, 0) } }), ['P'], 'a zero line left without an amount');
  // Only zero lines: no rate is looked for.
  const only = { ...SUM, source: '0', lines: 1, zeros: 1, eur: { EURX: stored('0.00', 1, 1), M: stored('0.00', 1, 1), P: stored('0.00', 1, 1) } };
  assert.deepEqual(failedTypes(only), []);
});
