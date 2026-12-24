// What every report does to show EUR (srv/eur.ts): the source amount, the three amounts of a line with their rates and
// gaps, the status per rate type and the checks E1 to E5. Made-up rates and amounts only.
import assert from 'node:assert/strict';
import test from 'node:test';
import cds from '@sap/cds';
import {
  checkEuroCompanies, checkEuroLines, checkGaps, checkGroups, checkRecalculation, checkTotal, eurBuild, eurSource, eurStatus,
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

test('the rate type is EURX until an admin changes it, only the three are allowed, and nothing reads it yet', async () => {
  const { settingDef } = await import('../srv/admin-settings-registry.ts');
  const def = settingDef('currency.eur_rate_type');
  assert.deepEqual([def.default, def.check('M'), def.check('P'), def.noConsumer], ['EURX', 'M', 'P', true]);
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
