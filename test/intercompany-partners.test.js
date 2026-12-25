// Who is a group company: one test for each evidence rule and each way it can disagree. Synthetic only.
import assert from 'node:assert/strict';
import test from 'node:test';
import { recognisePartners, sapNumber, SIGNS } from '../srv/measures/intercompany-partners.ts';

const companies = [
  { company: 'ZA01', company_number: 'ZA01' }, { company: 'ZB01', company_number: 'ZB01' },
  { company: 'ZC01', company_number: 'ZC01' },
];
const supplier = (number, facts = {}) => ({ side: 'SUPPLIER', number, ...facts });
const customer = (number, facts = {}) => ({ side: 'CUSTOMER', number, ...facts });
const entry = (number, company, state = 'TO_BE_CONFIRMED') => ({ side: 'SUPPLIER', number, company, state });
const lists = { use: SIGNS, account_groups: ['ZGRP'], customer_account_groups: ['ZCUS'] };
const run = (numbers, finance = [], flag = 'COPIED', extra = {}) =>
  recognisePartners({ companies, numbers, finance, flag, signs: lists, ...extra });
const one = (facts, finance = [], flag = 'COPIED') => run([facts], finance, flag).partners[0];
const codes = (result) => result.points.map((point) => point.code).sort();
const named = (row) => [row.company, row.state];

test('each rule alone gives its company and state', () => {
  assert.deepEqual(one(supplier('ICZB01')),
    { side: 'SUPPLIER', number: 'ICZB01', company: 'ZB01', state: 'CONFIRMED', evidence: ['NUMBER:ZB01'] });
  assert.deepEqual(named(one(supplier('100003'), [entry('100003', 'ZB01', 'CONFIRMED')])), ['ZB01', 'CONFIRMED']);
  assert.deepEqual(named(one(supplier('100003'), [entry('100003', 'ZB01')])), ['ZB01', 'TO_BE_CONFIRMED']);
  for (const [facts, evidence] of [[{ flag_values: ['Y'] }, 'FLAG'], [{ account_group: ' zgrp ' }, 'ACCOUNT_GROUP:ZGRP']]) {
    const row = one(supplier('100002', facts));
    assert.deepEqual([...named(row), row.evidence], ['', 'TO_BE_CONFIRMED', [evidence]]);
  }
});

test('a trading partner alone is to be confirmed, on both sides, and is listed', () => {
  for (const row of [supplier, customer]) {
    const result = run([row('100001', { trading_partner: 'ZC01' })]);
    assert.deepEqual(named(result.partners[0]), ['ZC01', 'TO_BE_CONFIRMED']);
    assert.ok(codes(result).includes('TRADING_PARTNER_ONLY'));
  }
});

test('a second sign confirms a trading partner', () => {
  for (const sign of [{ flag_values: ['Y'] }, { account_group: 'ZGRP' }]) {
    const row = one(supplier('100001', { trading_partner: 'ZC01', ...sign }));
    assert.deepEqual(named(row), ['ZC01', 'CONFIRMED'], JSON.stringify(sign));
  }
  assert.deepEqual(named(one(customer('200001', { trading_partner: 'ZC01', account_group: 'ZCUS' }))), ['ZC01', 'CONFIRMED']);
  // The supplier list says nothing about customers, and customers have no flag.
  assert.equal(one(customer('200001', { trading_partner: 'ZC01', account_group: 'ZGRP' })).state, 'TO_BE_CONFIRMED');
  assert.equal(one(customer('200001', { trading_partner: 'ZC01', flag_values: ['Y'] })).state, 'TO_BE_CONFIRMED');
});

test('a linked supplier is a second sign only when it is confirmed for the same company', () => {
  const linked = (supplierFacts) => run([supplier('100005', supplierFacts),
    customer('200003', { trading_partner: 'ZC01', linked_supplier: '100005' })]).partners[0];
  assert.deepEqual([...named(linked({ trading_partner: 'ZC01', flag_values: ['Y'] })),
    linked({ trading_partner: 'ZC01', flag_values: ['Y'] }).evidence],
  ['ZC01', 'CONFIRMED', ['TRADING_PARTNER:ZC01', 'LINKED_SUPPLIER']]);
  assert.equal(linked({ trading_partner: 'ZC01' }).state, 'TO_BE_CONFIRMED', 'the supplier is not confirmed');
  assert.equal(linked({ trading_partner: 'ZB01', flag_values: ['Y'] }).state, 'TO_BE_CONFIRMED', 'another company');
});

test('an IC number with an unknown code is intercompany with no company, and is listed', () => {
  const result = run([supplier('ICQQ99')]);
  assert.deepEqual(result.partners,
    [{ side: 'SUPPLIER', number: 'ICQQ99', company: '', state: 'TO_BE_CONFIRMED', evidence: ['NUMBER_UNKNOWN'] }]);
  assert.deepEqual(codes(result), ['NOT_CONFIRMED', 'UNKNOWN_IC_NUMBER']);
});

test('no account group counts until it is listed', () => {
  const facts = supplier('100006', { account_group: 'ZGRP' });
  assert.deepEqual(recognisePartners({ companies, numbers: [facts], finance: [], flag: 'COPIED' }).partners, []);
});

test('a missing flag never rules a supplier out, and the disagreement is listed', () => {
  for (const facts of [supplier('ICZB01'), supplier('100001', { trading_partner: 'ZC01', account_group: 'ZGRP' })]) {
    const result = run([facts]);
    assert.equal(result.partners[0].state, 'CONFIRMED');
    assert.ok(codes(result).includes('FLAG_NOT_SET'));
  }
  assert.ok(!codes(run([supplier('ICZB01', { flag_values: ['Y'] })])).includes('FLAG_NOT_SET'));
  assert.ok(!codes(run([supplier('ICZB01')], [], 'NOT_COPIED')).includes('FLAG_NOT_SET'));
});

test('a sign that is switched off counts for nothing', () => {
  const numbers = [supplier('ICZB01', { trading_partner: 'ZC01', flag_values: ['Y'], account_group: 'ZGRP' })];
  const only = (sign) => run(numbers, [], 'COPIED', { signs: { ...lists, use: [sign] } }).partners[0].evidence;
  assert.deepEqual(only('IC_NUMBER'), ['NUMBER:ZB01']);
  assert.deepEqual(only('TRADING_PARTNER'), ['TRADING_PARTNER:ZC01']);
  assert.deepEqual(only('FLAG'), ['FLAG']);
  assert.deepEqual(only('ACCOUNT_GROUP'), ['ACCOUNT_GROUP:ZGRP']);
});

test('number and trading partner that disagree give no company', () => {
  const result = run([supplier('ICZC01', { trading_partner: 'ZB01' })]);
  assert.deepEqual(named(result.partners[0]), ['', 'TO_BE_CONFIRMED']);
  assert.deepEqual(codes(result), ['FLAG_NOT_SET', 'NOT_CONFIRMED', 'TRADING_PARTNER_CONFLICT']);
});

test('a line trading partner confirms or contradicts, and alone makes nothing', () => {
  assert.equal(one(supplier('ICZB01', { line_trading_partners: ['ZB01'] })).state, 'CONFIRMED');
  assert.deepEqual(named(one(supplier('ICZB01', { line_trading_partners: ['ZC01', ''] }))), ['', 'TO_BE_CONFIRMED']);
  assert.deepEqual(run([supplier('100005', { line_trading_partners: ['ZC01'] })]).partners, []);
});

test('a line trading partner never names the company of a number nothing else names', () => {
  for (const facts of [supplier('100005', { flag_values: ['Y'] }), supplier('ICQQ99'), supplier('100005', { account_group: 'ZGRP' })]) {
    const row = one({ ...facts, line_trading_partners: ['ZB01'] });
    assert.deepEqual(named(row), ['', 'TO_BE_CONFIRMED'], facts.number);
    assert.ok(row.evidence.includes('LINE_TRADING_PARTNER:ZB01'), 'the line is still shown');
  }
  const two = run([supplier('ICQQ99', { line_trading_partners: ['ZB01', 'ZC01'] })]);
  assert.equal(two.partners[0].company, '');
  assert.ok(codes(two).includes('TRADING_PARTNER_CONFLICT'));
});

test('a Finance list number given twice is refused in either order', () => {
  const entries = [entry('100003', 'ZB01', 'CONFIRMED'), entry('0000100003', 'ZC01', 'CONFIRMED')];
  for (const finance of [entries, [...entries].reverse()]) assert.throws(() => run([], finance), /listed twice/);
  // The same number as a supplier and as a customer is two entries.
  assert.equal(run([], [entry('100003', 'ZB01'), { ...entry('100003', 'ZC01'), side: 'CUSTOMER' }]).partners.length, 2);
});

test('a company written in small letters is the company the load holds', () => {
  const row = one(supplier('ICZB01'), [entry('ICZB01', 'zb01', 'CONFIRMED')]);
  assert.deepEqual(named(row), ['ZB01', 'CONFIRMED']);
});

test('a list entry that names another company is a conflict, never a winner', () => {
  const row = one(supplier('ICZB01'), [entry('ICZB01', 'ZC01', 'CONFIRMED')]);
  assert.deepEqual([...named(row), row.evidence], ['', 'TO_BE_CONFIRMED', ['NUMBER:ZB01', 'FINANCE_CONFIRMED:ZC01']]);
});

test('a flag value other than Y is listed and not read, against any other evidence too', () => {
  for (const flag_values of [['N'], ['X'], ['Y', 'N']]) {
    const result = run([supplier('ICZB01', { flag_values })]);
    assert.deepEqual(named(result.partners[0]), ['ZB01', 'CONFIRMED'], flag_values.join());
    assert.ok(codes(result).includes('UNKNOWN_FLAG_VALUE'));
  }
  assert.deepEqual(run([supplier('100004', { flag_values: ['N'] })]).partners, []);
});

test('a flag table that is missing or unusable counts for nothing', () => {
  for (const state of ['NOT_COPIED', 'UNAVAILABLE']) {
    assert.deepEqual(run([supplier('100002', { flag_values: ['Y'] })], [], state).partners, [], state);
    assert.equal(one(supplier('100001', { trading_partner: 'ZC01', flag_values: ['Y'] }), [], state).state,
      'TO_BE_CONFIRMED', state);
  }
});

test('a trading partner of no company, or of two, names none', () => {
  const facts = [supplier('100001', { trading_partner: 'ZC01' })];
  assert.deepEqual(run([supplier('100001', { trading_partner: 'QQ99' })]).partners, []);
  const shared = [...companies, { company: 'ZD01', company_number: 'ZC01' }];
  assert.deepEqual(run(facts, [], 'COPIED', { companies: shared }).partners, []);
  const uncopied = companies.map(({ company }) => ({ company }));
  assert.deepEqual(run(facts, [], 'COPIED', { companies: uncopied }).partners, []);
});

test('a confirmed supplier that Invoiced does not class as intercompany is listed', () => {
  const second = { trading_partner: 'ZC01', flag_values: ['Y'] };
  assert.deepEqual(codes(run([supplier('100001', second)])), ['MISSED_BY_CLASS']);
  assert.deepEqual(codes(run([supplier('ICZB01', { flag_values: ['Y'] })])), []);
});

test('a list entry counts for a number no line carries, and a company the load does not know is listed', () => {
  assert.equal(run([], [entry('100003', 'ZB01')]).partners[0].number, '0000100003');
  const unknown = run([supplier('100003')], [entry('100003', 'QQ99', 'CONFIRMED')]);
  assert.deepEqual(unknown.partners.map(named), [['', 'TO_BE_CONFIRMED']]);
  assert.deepEqual(codes(unknown), ['NOT_CONFIRMED', 'UNKNOWN_FINANCE_COMPANY']);
});

test('a listed number with no company is a group company that is not identified', () => {
  for (const state of ['CONFIRMED', 'TO_BE_CONFIRMED']) {
    const result = run([supplier('100003')], [entry('100003', '', state)]);
    assert.deepEqual(result.partners.map(named), [['', state]]);
    assert.deepEqual(result.partners[0].evidence, ['LIST_NOT_IDENTIFIED']);
  }
  // A trading partner still names the company when the list names none, but the list does not confirm that name.
  assert.deepEqual(named(one(supplier('100003', { trading_partner: 'ZC01' }), [entry('100003', '', 'CONFIRMED')])),
    ['ZC01', 'TO_BE_CONFIRMED']);
});

test('OUTSIDE takes out a number whose trading partner is its only sign, and says so', () => {
  const result = run([supplier('100003', { trading_partner: 'ZC01' })], [entry('100003', '', 'OUTSIDE')]);
  assert.deepEqual(result.partners, []);
  assert.deepEqual(result.outside, [{ side: 'SUPPLIER', number: '0000100003' }]);
  assert.deepEqual(codes(result), ['OUTSIDE_BY_LIST']);
  // With no sign at all there is nothing to take out and nothing to say.
  const nothing = run([supplier('100003')], [entry('100003', '', 'OUTSIDE')]);
  assert.deepEqual([nothing.partners, nothing.outside, nothing.points], [[], [], []]);
});

test('OUTSIDE against a sign of its own is a conflict: the number stays, to be confirmed', () => {
  for (const [number, facts] of [['ICZB01', {}], ['100002', { flag_values: ['Y'] }], ['100002', { account_group: 'ZGRP' }]]) {
    const result = run([supplier(number, facts)], [entry(number, '', 'OUTSIDE')]);
    assert.equal(result.partners.length, 1, number);
    assert.equal(result.partners[0].state, 'TO_BE_CONFIRMED');
    assert.ok(result.partners[0].evidence.includes('LIST_OUTSIDE'));
    assert.ok(codes(result).includes('OUTSIDE_CONFLICT'));
    assert.deepEqual(result.outside, []);
  }
});

test('the order of the input does not change the result', () => {
  const numbers = [supplier('ICZB01'), supplier('100001', { trading_partner: 'ZC01', flag_values: ['Y'] }),
    customer('200003', { trading_partner: 'ZC01', linked_supplier: '100001' }), supplier('ICZA01')];
  assert.deepEqual(run(numbers), run([...numbers].reverse()));
});

test('numbers are read as SAP holds them, and a number given twice is refused', () => {
  assert.equal(sapNumber(' 100003 '), '0000100003');
  assert.equal(sapNumber('iczb01'), 'ICZB01');
  assert.throws(() => run([supplier('100003'), supplier('0000100003')]), /listed twice/);
});
