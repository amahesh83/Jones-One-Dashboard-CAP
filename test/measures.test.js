import assert from 'node:assert/strict';
import test from 'node:test';
import {
  addDecimal,
  compareDecimal,
  parseDecimal,
  roundHalfUp,
  shiftDecimal,
  subtractDecimal,
  toFixedDecimal,
} from '../srv/measures/decimal.ts';
import { parseCsv } from '../srv/measures/csv.ts';

test('exact decimal helpers preserve precision and round half up', () => {
  const large = parseDecimal('12345678901234567890.01');
  const cents = parseDecimal('0.02');
  assert.equal(toFixedDecimal(addDecimal(large, cents), 2), '12345678901234567890.03');
  assert.equal(toFixedDecimal(subtractDecimal(cents, large), 2), '-12345678901234567889.99');
  assert.equal(compareDecimal(large, cents), 1);
  assert.equal(compareDecimal(parseDecimal('-0'), parseDecimal('0.00')), 0);
  assert.equal(toFixedDecimal(shiftDecimal(parseDecimal('1.23'), 2), 2), '123.00');
  assert.equal(toFixedDecimal(roundHalfUp(parseDecimal('1.005'), 2), 2), '1.01');
  assert.equal(toFixedDecimal(roundHalfUp(parseDecimal('-1.005'), 2), 2), '-1.01');
  assert.equal(toFixedDecimal(roundHalfUp(parseDecimal('0.1'), 64), 64), `0.${'1'}${'0'.repeat(63)}`);
  assert.throws(() => roundHalfUp(parseDecimal('1'), 64), /precision/);
  assert.throws(() => toFixedDecimal(parseDecimal('1'), 64), /precision/);
  const smallestNegative = shiftDecimal(parseDecimal('-0.1'), -63);
  const negativeBoundary = `-0.${'0'.repeat(63)}1`;
  assert.equal(toFixedDecimal(smallestNegative, 64), negativeBoundary);
  assert.equal(toFixedDecimal(parseDecimal(negativeBoundary), 64), negativeBoundary);
  assert.equal(toFixedDecimal(roundHalfUp(smallestNegative, 64), 64), negativeBoundary);
  assert.throws(() => roundHalfUp(parseDecimal('9'.repeat(64)), 1), /precision/);
  assert.throws(() => toFixedDecimal(parseDecimal('9'.repeat(64)), 1), /precision/);
  assert.throws(() => parseDecimal('1e3'), /plain decimal/);
  assert.throws(() => toFixedDecimal(parseDecimal('1.001'), 2), /precision/);
});

test('CSV helper handles quoting, CRLF, embedded newlines and final record breaks', () => {
  assert.deepEqual(parseCsv('key,note\r\n1,"a, b"\r\n2,"say ""yes""\nnow"\r\n'), [
    ['key', 'note'],
    ['1', 'a, b'],
    ['2', 'say "yes"\nnow'],
  ]);
  assert.deepEqual(parseCsv(''), []);
  assert.deepEqual(parseCsv('a,b\n,'), [['a', 'b'], ['', '']]);
  assert.throws(() => parseCsv('a,"unfinished'), /unterminated/i);
  assert.throws(() => parseCsv('"a"x,b'), /after closing quote/);
});
