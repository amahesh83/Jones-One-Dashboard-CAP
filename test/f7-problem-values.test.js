// F7a shared raw-value problem helpers (srv/problem-values.ts; docs/blank-source-values.md §3 STOP row,
// §9 DQ-9/16/18/21, §12). Synthetic values only. This module did not exist before F7a, so every case here
// fails without it. Assertions check the problem's code, outcome and records only -- never the catalogue's
// sentence text, which can change without changing behaviour.
import assert from 'node:assert/strict';
import test from 'node:test';
import { RunProblem, problemSummary } from '../srv/run-problems.ts';
import { parseDecimal } from '../srv/measures/decimal.ts';
import { compositeValue, dateProblem, parseRawAmount, rawCurrencyPlaces, stopRecords, stopped } from '../srv/problem-values.ts';

const ctx = {
  company_code: 'IE01', table_name: 'BKPF', field_name: 'WRBTR', document: '5100000001', item: '1',
  currency_document: 'EUR',
};

/** Runs `fn` expecting a RunProblem and returns it; fails when nothing is thrown. */
function problemOf(fn) {
  try {
    fn();
  } catch (error) {
    assert.ok(error instanceof RunProblem, `expected a RunProblem, got ${error?.name}: ${error?.message}`);
    return error;
  }
  return assert.fail('expected a RunProblem');
}

/** Synthetic offender records, numbered by document so the expected order is obvious. */
const offenders = (n) => Array.from({ length: n }, (_, i) => ({
  company_code: 'IE01', table_name: 'BKPF', field_name: 'WRBTR', document: String(1000 + i), item: '1',
}));

test('parseRawAmount: every SAP blank variant is blank_amount_text, never zero', () => {
  for (const value of [null, undefined, '', ' ', '   ', ' \t ']) {
    const problem = problemOf(() => parseRawAmount(value, ctx));
    assert.equal(problem.code, 'blank_amount_text', JSON.stringify(value));
    assert.equal(problem.outcome, 'STOP');
    assert.equal(problem.step, 'build');
    assert.equal(problem.records.length, 1);
    const [record] = problem.records;
    assert.equal(record.company_code, 'IE01');
    assert.equal(record.table_name, 'BKPF');
    assert.equal(record.field_name, 'WRBTR');
    assert.equal(record.document, '5100000001');
    assert.equal(record.item, '1');
    assert.equal(record.currency_document, 'EUR');
    assert.equal(record.value, 'blank');
    assert.equal(record.amount_document, undefined, 'a blank amount never fills the decimal column');
  }
});

test('parseRawAmount: a present but unparsable value is malformed_value with the raw text kept', () => {
  const malformed = ['1,2', '1e3', 'abc', '12.', '.5', '9'.repeat(68), `0.${'9'.repeat(65)}`, '- 1'];
  for (const value of malformed) {
    const problem = problemOf(() => parseRawAmount(value, ctx));
    assert.equal(problem.code, 'malformed_value', value);
    assert.equal(problem.outcome, 'STOP');
    assert.equal(problem.records.length, 1);
    assert.equal(problem.records[0].value, value, 'the raw text is stored verbatim');
    assert.equal(problem.records[0].amount_document, undefined, 'unparsable text never fills the decimal column');
  }
  // The precision limit is the reason a long-but-parseable-shaped text is refused.
  assert.equal('9'.repeat(68).length > 67, true);
  assert.throws(() => parseDecimal(`0.${'9'.repeat(65)}`), /precision/);
});

test('parseRawAmount: valid amounts return the parsed decimal, including a real zero', () => {
  assert.deepEqual(parseRawAmount('123.45', ctx), parseDecimal('123.45'));
  assert.deepEqual(parseRawAmount(' 42 ', ctx), { coefficient: 42n, scale: 0 });
  assert.deepEqual(parseRawAmount('-7.5', ctx), { coefficient: -75n, scale: 1 });
  assert.deepEqual(parseRawAmount(42, ctx), { coefficient: 42n, scale: 0 });
  assert.deepEqual(parseRawAmount('0', ctx), { coefficient: 0n, scale: 0 });
  assert.deepEqual(parseRawAmount('0.00', ctx), { coefficient: 0n, scale: 2 });
});

test('parseRawAmount: injection strings stay verbatim in the record and out of the message and summary', () => {
  const injections = ['"; DROP TABLE jod.load.RunProblems; --', '<script>alert(1)</script>', '1\n2', 'x|y\\z'];
  for (const value of injections) {
    const problem = problemOf(() => parseRawAmount(value, ctx));
    assert.equal(problem.code, 'malformed_value');
    assert.equal(problem.records[0].value, value);
    assert.ok(!problem.message.includes(value), 'message is the catalogue sentence');
    const summary = problemSummary(problem);
    assert.ok(!summary.includes(value) && !summary.includes('DROP') && !summary.includes('<script>'));
    assert.equal(summary, 'malformed_value: 1 row(s) in companies IE01');
  }
});

test('stopRecords: 25 offenders become 20 named records plus one aggregate of 5', () => {
  const input = offenders(25);
  const capped = stopRecords(input);
  assert.equal(capped.length, 21);
  assert.deepEqual(capped.slice(0, 20), offenders(20), 'named records keep their deterministic order');
  const aggregate = capped[20];
  assert.equal(aggregate.count, 5);
  assert.equal(aggregate.company_code, 'IE01', 'shared context is kept on the aggregate');
  assert.equal(aggregate.table_name, 'BKPF');
  assert.equal(aggregate.document, undefined, 'a document is not shared, so it is not named');
  assert.equal(input.length, 25, 'the input is not mutated');
});

test('stopRecords: at or under the limit there is no aggregate, and order is deterministic', () => {
  const five = offenders(5);
  assert.deepEqual(stopRecords(five), five);
  assert.ok(stopRecords(five).every((record) => record.count === undefined));
  assert.equal(stopRecords([]).length, 0);
  // Reversed input sorts back to the same order, and a custom limit caps at that number.
  assert.deepEqual(stopRecords([...offenders(25)].reverse()), stopRecords(offenders(25)));
  const three = stopRecords(offenders(25), 3);
  assert.equal(three.length, 4);
  assert.equal(three[3].count, 22);
  assert.throws(() => stopRecords(five, 0), /positive integer/);
});

test('stopRecords: the aggregate counts rows, not records, when records carry counts', () => {
  const counted = offenders(22).map((record, i) => ({ ...record, count: i === 0 ? 4 : 1 }));
  // 25 rows over 22 records; the first 20 records hold 4 + 19 = 23 rows, so 2 rows remain.
  const capped = stopRecords(counted);
  assert.equal(capped.length, 21);
  assert.equal(capped[20].count, 2);
});

test('stopRecords: ordering is by company, table, field, document, item, currency and value', () => {
  const records = [
    { company_code: 'IE02', document: '1' },
    { company_code: 'IE01', table_name: 'EKKO', document: '2' },
    { company_code: 'IE01', table_name: 'BKPF', document: '3' },
    { company_code: 'IE01', table_name: 'BKPF', document: '1' },
  ];
  assert.deepEqual(stopRecords(records).map((r) => `${r.company_code}/${r.table_name ?? ''}/${r.document}`), [
    'IE01/BKPF/1', 'IE01/BKPF/3', 'IE01/EKKO/2', 'IE02//1',
  ]);
});

test('stopped: returns a capped STOP RunProblem and fills context without overriding a record field', () => {
  const problem = stopped('malformed_value', offenders(25));
  assert.ok(problem instanceof RunProblem);
  assert.equal(problem.code, 'malformed_value');
  assert.equal(problem.outcome, 'STOP');
  assert.equal(problem.step, 'build');
  assert.equal(problem.records.length, 21);
  assert.equal(problem.records[20].count, 5);

  const filled = stopped('blank_amount_text', [{ document: 'D1' }, { company_code: 'IE02' }], ctx);
  const byCompany = new Map(filled.records.map((record) => [record.company_code, record]));
  assert.equal(byCompany.get('IE02').document, '5100000001', 'context fills a field the record does not carry');
  assert.equal(byCompany.get('IE02').table_name, 'BKPF');
  assert.equal(byCompany.get('IE01').document, 'D1', 'a record field wins over context');
});

test('compositeValue: v1 prefix, insertion order, null marker and escaping', () => {
  assert.equal(compositeValue({ a: 'x', b: null, c: 2 }), 'v1|x|blank|2');
  assert.equal(compositeValue({ b: null, a: 'x' }), 'v1|blank|x', 'insertion order, not key order');
  assert.equal(compositeValue({}), 'v1');
  assert.equal(compositeValue({ a: '' }), 'v1|', 'an empty text stays an empty field, distinct from null');
});

test('compositeValue: escaping is injective, including values holding both backslash and pipe', () => {
  // A reference unescape: split on unescaped pipes, then undo the escaping.
  const split = (text) => {
    assert.equal(text.slice(0, 3), 'v1|');
    const fields = [];
    let current = '';
    let escaped = false;
    for (const ch of text.slice(3)) {
      if (escaped) { current += ch; escaped = false; }
      else if (ch === '\\') escaped = true;
      else if (ch === '|') { fields.push(current); current = ''; }
      else current += ch;
    }
    fields.push(current);
    return fields;
  };
  const cases = [
    { plain: 'x' },
    { 'a|b': 'c' },
    { 'a\\b': 'c|d' },
    { 'a\\|b': 'c\\|d' },
    { 'k\\': 'v|', 'k|': 'v\\' },
    { one: 'x\\', two: '|y' },
    { one: 'x\\|y', two: '' },
  ];
  for (const fields of cases) {
    const composite = compositeValue(fields);
    assert.equal(split(composite).length, Object.keys(fields).length);
    assert.deepEqual(split(composite), Object.values(fields).map((v) => (v === null ? 'blank' : String(v))));
  }
  // Distinct field maps never share a composite: the escaping keeps \ and | apart.
  const composites = cases.map(compositeValue);
  assert.equal(new Set(composites).size, composites.length);
});

test('rawCurrencyPlaces: a TCURX hit wins, a missing row defaults only from a complete extract', () => {
  assert.equal(rawCurrencyPlaces('BHD', { BHD: 3 }, true, ctx), 3);
  assert.equal(rawCurrencyPlaces('JPY', new Map([['JPY', '0']]), true, ctx), 0);
  assert.equal(rawCurrencyPlaces('EUR', { JPY: 0 }, true, ctx), 2);
});

test('rawCurrencyPlaces: a missing row from an incomplete extract is reference_table_incomplete', () => {
  const problem = problemOf(() => rawCurrencyPlaces('EUR', { JPY: 0 }, false, ctx));
  assert.equal(problem.code, 'reference_table_incomplete');
  assert.equal(problem.outcome, 'STOP');
  assert.equal(problem.step, 'build');
  assert.equal(problem.records.length, 1);
  const [record] = problem.records;
  assert.equal(record.table_name, 'TCURX');
  assert.equal(record.field_name, 'CURRDEC');
  assert.equal(record.value, 'EUR');
  assert.equal(record.company_code, 'IE01');
  assert.equal(record.document, '5100000001');
});

test('rawCurrencyPlaces: an invalid currency or unusable CURRDEC is malformed_value', () => {
  for (const [currency, tcurx] of [['eu', {}], ['', {}], ['EUR', { EUR: 9 }], ['EUR', { EUR: 'x' }]]) {
    const problem = problemOf(() => rawCurrencyPlaces(currency, tcurx, true, ctx));
    assert.equal(problem.code, 'malformed_value', `${currency} ${JSON.stringify(tcurx)}`);
    assert.equal(problem.outcome, 'STOP');
    assert.equal(problem.records[0].table_name, 'BKPF');
    assert.equal(problem.records[0].field_name, 'WRBTR');
    assert.equal(problem.records[0].value, currency);
  }
});

test('dateProblem: blank routes to LIST, an invalid date stops, a valid DATS is ISO', () => {
  for (const value of [null, undefined, '', '   ', '00000000']) {
    assert.deepEqual(dateProblem(value, ctx), { kind: 'blank' }, JSON.stringify(value));
  }
  assert.deepEqual(dateProblem('20260110', ctx), { kind: 'ok', iso: '2026-01-10' });
  for (const value of ['20260230', '20261301', '2026-01-10', 'abc', '2026011']) {
    const result = dateProblem(value, ctx);
    assert.equal(result.kind, 'invalid', value);
    assert.equal(result.problem.code, 'malformed_value');
    assert.equal(result.problem.outcome, 'STOP');
    assert.equal(result.problem.records[0].value, value, 'the raw value is kept');
    assert.ok(!result.problem.message.includes(value));
  }
});
