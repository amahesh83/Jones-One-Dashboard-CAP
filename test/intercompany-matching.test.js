// Which document answers which (docs/measures/intercompany.md, "Partner document"), past what the parity case holds.
// All values are made up.
import assert from 'node:assert/strict';
import test from 'node:test';
import { matchLines } from '../srv/measures/intercompany-matching.ts';

const DECIMALS = { EUR: 2, GBP: 2 };
const line = (figure, document, more = {}) => ({
  figure, document, year: '2025', company: figure === 'BOUGHT' ? 'BB01' : 'SS01',
  partner_company: figure === 'BOUGHT' ? 'SS01' : 'BB01', currency: 'EUR', amount: '100.00', posting_date: '2025-03-01',
  month: '2025-03', nature: 'GOODS_SERVICES', reference: null, cross_company_number: null, ...more,
});
const match = (...lines) => matchLines(lines, DECIMALS);
const rules = (result) => result.links.map((link) => `${link.rule} ${link.buyer}-${link.seller} ${link.difference}`);
const labels = (result) => result.unlinked.map((row) => `${row.line} ${row.label}`);

test('a reference links only when it is exactly the ten-digit number of the seller, same year and currency', () => {
  const seller = line('SOLD', '1800000001', { amount: '90.00' });
  const buyer = (more) => line('BOUGHT', '1900000001', more);
  assert.deepEqual(rules(match(buyer({ reference: ' 1800000001 ' }), seller)), ['REFERENCE 0-1 10.00']);
  for (const more of [{ reference: '800000001' }, { reference: 'RE 1800000001' }, { reference: '1800000001', year: '2024' },
    { reference: '1800000001', currency: 'GBP' }, { reference: '1800000001', partner_company: 'XX01' }, { reference: null }]) {
    assert.deepEqual(rules(match(buyer(more), seller)), [], JSON.stringify(more));
  }
});

test('several documents of the buyer that name one document of the seller are one link', () => {
  const result = match(line('BOUGHT', '1900000001', { reference: '1800000001', amount: '80.00' }),
    line('BOUGHT', '1900000002', { reference: '1800000001', amount: '30.00' }),
    line('SOLD', '1800000001', { amount: '100.00' }), line('SOLD', '1800000001', { amount: '10.00' }));
  assert.deepEqual(rules(result), ['REFERENCE 0,1-2,3 0.00']);
});

test('a cross-company number links two currencies without a difference, and a blank one links nothing', () => {
  const pair = (number) => match(line('BOUGHT', '1900000001', { cross_company_number: number }),
    line('SOLD', '1800000001', { cross_company_number: number, currency: 'GBP', amount: '85.00' }));
  assert.deepEqual(rules(pair('MADEUP1')), ['CROSS_COMPANY_NUMBER 0-1 null']);
  assert.deepEqual(rules(pair('  ')), []);
});

test('the same amount links at most 90 days apart and only with one choice on each side', () => {
  const buyer = line('BOUGHT', '1900000001');
  const seller = (posting_date, document = '1800000001') => line('SOLD', document, { posting_date, month: posting_date.slice(0, 7) });
  assert.deepEqual(rules(match(buyer, seller('2025-05-30'))), ['SAME_AMOUNT 0-1 0.00']);
  assert.deepEqual(labels(match(buyer, seller('2025-05-31'))), ['0 NONE', '1 NONE']);
  assert.deepEqual(labels(match(buyer, seller('2025-03-01'), seller('2025-03-02', '1800000002'))), ['0 SEVERAL', '1 SEVERAL', '2 SEVERAL']);
  assert.deepEqual(labels(match(buyer, line('BOUGHT', '1900000002'), seller('2025-03-01'))), ['0 SEVERAL', '1 SEVERAL', '2 SEVERAL']);
});

test('linked documents in different months or with different natures are points, and migration entries are not matched', () => {
  const result = match(line('BOUGHT', '1900000001'),
    line('SOLD', '1800000001', { posting_date: '2025-04-01', month: '2025-04', nature: 'NOT_KNOWN' }),
    line('BOUGHT', '1900000002', { amount: '5.00', nature: 'MIGRATION' }), line('SOLD', '1800000002', { amount: '5.00' }));
  assert.deepEqual(result.points, [{ code: 'DIFFERENT_MONTHS', line: 0 }, { code: 'DIFFERENT_NATURES', line: 0 }]);
  assert.deepEqual(labels(result), ['2 MIGRATION', '3 NONE']);
});

test('payments, other figures and lines without one partner company take no part', () => {
  const result = match(line('PAID', '2000000001'), line('SPECIAL_GL', '1900000003'), line('ON_ACCOUNT', '2000000002'),
    line('BOUGHT', '1900000001', { partner_company: '' }));
  assert.deepEqual([result.links, result.unlinked], [[], []]);
});

test('the order of the lines does not change what is linked', () => {
  const lines = [line('BOUGHT', '1900000001', { reference: '1800000002' }), line('BOUGHT', '1900000002'),
    line('SOLD', '1800000001'), line('SOLD', '1800000002', { amount: '40.00' })];
  const named = (input) => {
    const result = matchLines(input, DECIMALS);
    return [result.links.map((link) => `${link.rule} ${link.buyer.map((i) => input[i].document)} ${link.seller.map((i) => input[i].document)}`).sort(),
      result.unlinked.map((row) => `${input[row.line].document} ${row.label}`).sort()];
  };
  assert.deepEqual(named([...lines].reverse()), named(lines));
});

test('a document with two group suppliers links each line only within its own pair', () => {
  const buyer = (partner_company, amount) => line('BOUGHT', '1900000001', { reference: '1800000001', partner_company, amount });
  const seller = (company, amount) => line('SOLD', '1800000001', { company, amount });
  assert.deepEqual(rules(match(buyer('SS01', '100.00'), buyer('TT01', '70.00'), seller('SS01', '100.00'))),
    ['REFERENCE 0-2 0.00']);
  assert.deepEqual(rules(match(buyer('SS01', '100.00'), buyer('TT01', '70.00'), seller('SS01', '100.00'), seller('TT01', '70.00'))),
    ['REFERENCE 0-2 0.00', 'REFERENCE 1-3 0.00']);
});

test('a cross-company number links only within its pair of companies', () => {
  const result = match(line('BOUGHT', '1900000001', { cross_company_number: 'MADEUP1' }),
    line('SOLD', '1800000001', { cross_company_number: 'MADEUP1', company: 'TT01', amount: '7.00' }));
  assert.deepEqual(result.links, []);
});

test('many lines of one pair are matched quickly', () => {
  const count = 6000;
  // Half name their partner document; the other half share one amount, so each has thousands of choices.
  const lines = ['BOUGHT', 'SOLD'].flatMap((figure) => Array.from({ length: count }, (_, at) => {
    const named = at < count / 2;
    return line(figure, String((figure === 'BOUGHT' ? 1900000000 : 1800000000) + at), {
      amount: named ? `${at + 1000}.00` : '5.00', reference: figure === 'BOUGHT' && named ? String(1800000000 + at) : null,
    });
  }));
  const started = Date.now();
  const result = matchLines(lines, DECIMALS);
  assert.ok(Date.now() - started < 10_000, 'the time must not grow with the square of the lines');
  assert.equal(result.links.length, count / 2);
  assert.ok(result.unlinked.length === count && result.unlinked.every((row) => row.label === 'SEVERAL'));
});
