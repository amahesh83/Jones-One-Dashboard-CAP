import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { BUSINESS, CREATOR_CLASSIFICATION_UNAVAILABLE, TECHNICAL, UNCLASSIFIED, creatorSplit, parseCreatorList } from '../srv/measures/people.ts';

const identities = { technicalUsers: new Set(['BATCH02']), requesterAliases: new Map([['TEAM ALPHA', 'U0009']]) };
const scope = { companies: new Set(['C1']), start: '2026-01-01', end: '2026-01-31' };
const row = (overrides = {}) => ({ company_code: 'C1', document_kind: 'PR', document_key: 'R1', created_on: '2026-01-05', currency_code: 'EUR', amount: '10.00', creator_id: 'BATCH01', ...overrides });

test('A65 audits counts only, canonicalizes valid keys, bounds input and refuses conflicting rows', () => {
  const parsed = parseCreatorList('batch01,technical\nU0009,business\nBATCH01,technical\ninvalid,bad\nſ1,technical');
  assert.deepEqual(parsed.audit, { offered: 5, accepted: 2, rejected: 3, duplicates: 1, technical: 1, business: 1, supplied: true, ruleset: 'creator-list-v1' });
  for (const id of ['BATCH01', 'U0009']) assert.equal(JSON.stringify(parsed.audit).includes(id), false);
  assert.throws(() => parseCreatorList('U0001,technical\nU0001,business'), /two classes/);
  assert.throws(() => parseCreatorList('x'.repeat(256 * 1024 + 1)), /size limit/);
  const manyRows = parseCreatorList(Array(5_001).fill('U0001,technical').join('\n'));
  assert.deepEqual([manyRows.audit.offered, manyRows.audit.accepted, manyRows.audit.rejected, manyRows.audit.duplicates],
    [5_001, 1, 5_000, 5_000]);
  assert.equal(parseCreatorList('BATCH01,technical\rU0009,business').audit.accepted, 2);
  const prefix = 'U0001,technical\n';
  const boundary = prefix + 'é'.repeat((256 * 1024 - Buffer.byteLength(prefix)) / 2);
  assert.equal(Buffer.byteLength(boundary), 256 * 1024);
  assert.equal(parseCreatorList(boundary).audit.offered, 2);
  assert.equal(Buffer.byteLength('é'.repeat(150_009)), 300_018);
  assert.throws(() => parseCreatorList('é'.repeat(150_009)), /size limit/);
  assert.equal(parseCreatorList('BATCH01,technical\u2028U0009,business').audit.accepted, 2);
});

test('B11 groups exact amounts without IDs, and keeps company, date and currencies separate', () => {
  const creatorList = parseCreatorList('BATCH01,technical\nU0009,business\nU0100,business').list;
  const rows = [
    row({ created_on: '2026-01-01', amount: '100.00' }), row({ document_key: 'R1B', created_on: '2026-01-31', amount: '0.10' }),
    row({ document_key: 'R2', creator_id: 'U0009', amount: '250.50' }),
    row({ document_kind: 'PO', document_key: 'P1', creator_id: 'U0001', amount: '40.00' }),
    row({ document_kind: 'PO', document_key: 'P2', creator_id: 'BATCH02', currency_code: 'JPY', amount: '12000' }),
    row({ document_kind: 'PO', document_key: 'P2B', created_on: '2026-01-31', creator_id: 'U0100', amount: '5.00' }),
    row({ document_kind: 'PO', document_key: 'P3', created_on: '2026-02-01' }),
    row({ company_code: 'C2', document_kind: 'PO', document_key: 'P4' }),
  ];
  const split = creatorSplit(rows, { identities, creatorList, ...scope });
  assert.equal(split.state, 'available');
  assert.equal(split.documents, 6);
  assert.equal(split.unclassified_documents, 1);
  assert.deepEqual(split.groups.map(({ kind, currency, classification, amount, documents, basis }) => [kind, currency, classification, amount, documents, basis]), [
    ['PO', 'EUR', BUSINESS, '5.00', 1, 'floor'], ['PO', 'EUR', UNCLASSIFIED, '40.00', 1, 'exact'],
    ['PO', 'JPY', TECHNICAL, '12000', 1, 'exact'], ['PR', 'EUR', BUSINESS, '250.50', 1, 'floor'],
    ['PR', 'EUR', TECHNICAL, '100.10', 2, 'exact'],
  ]);
  for (const id of ['BATCH01', 'BATCH02', 'U0001', 'U0009']) assert.equal(JSON.stringify(split).includes(id), false);
});

test('B11 keeps unmatched separate, refuses list disagreements, and does not render empty groups', () => {
  const empty = { technical: new Set(), business: new Set() };
  assert.equal(creatorSplit([row({ creator_id: 'BATCH02' })], { identities, creatorList: empty, ...scope }).groups[0].classification, TECHNICAL);
  assert.equal(creatorSplit([row({ creator_id: 'U0009' })], { identities, creatorList: empty, ...scope }).groups[0].classification, BUSINESS);
  assert.equal(creatorSplit([row({ creator_id: 'U0001' })], { identities, creatorList: empty, ...scope }).groups[0].classification, UNCLASSIFIED);
  for (const creatorList of [
    { technical: new Set(), business: new Set(['BATCH02']) },
    { technical: new Set(['U0009']), business: new Set() },
  ]) assert.throws(() => creatorSplit([], { identities, creatorList, ...scope }), /Creator list required/);
  const result = creatorSplit([], { identities, creatorList: empty, ...scope });
  assert.deepEqual([result.state, result.documents, result.groups], ['available', 0, []]);
});

test('A65 without technical evidence returns document count and reason only', () => {
  const result = creatorSplit([row()], {
    identities: { technicalUsers: new Set(), requesterAliases: new Map() },
    creatorList: { technical: new Set(), business: new Set(['U0009']) }, ...scope,
  });
  assert.deepEqual(result, { state: 'not_available', documents: 1, reason: CREATOR_CLASSIFICATION_UNAVAILABLE, ruleset: 'creator-classification-v1' });
});

test('B11 validates bounded source rows', () => {
  const options = { identities, creatorList: parseCreatorList('BATCH01,technical').list, ...scope };
  assert.throws(() => creatorSplit([row(), row()], options), /duplicate document/);
  assert.throws(() => creatorSplit([row({ created_on: '2026-02-30' })], options), /Creation date/);
  assert.throws(() => creatorSplit([row({ document_key: ' R1' })], options), /duplicate document/);
  assert.throws(() => creatorSplit([row({ amount: '1_000' })], options), /exact decimal/);
  // A user ID that reads like a code is counted like any other and is in no aggregate field.
  const likeCodes = ['C001', 'PO', 'ASS', 'EUR'];
  const counted = creatorSplit(likeCodes.map((creator_id, index) => row({ company_code: 'C001', document_key: `R${index}`, creator_id })),
    { ...options, companies: new Set(['C001']) });
  assert.equal(counted.documents, likeCodes.length);
  for (const group of counted.groups) {
    assert.deepEqual(Object.keys(group).sort(), ['amount', 'basis', 'classification', 'company', 'currency', 'documents', 'kind', 'label', 'ruleset']);
  }
  const caseSensitive = creatorSplit([row({ company_code: 'c-1', document_key: 'r1' }), row({ company_code: 'c-1', document_key: 'R1' })], { ...options, companies: new Set(['c-1']) });
  assert.equal(caseSensitive.documents, 2);
  assert.equal(caseSensitive.groups[0].company, 'c-1');
  assert.throws(() => creatorSplit([], { ...options, companies: new Set([' c-1']) }), /Explicit company scope/);
});

test('B11 exact decimal sum supports carry beyond operand width and exponent amounts', () => {
  const options = { identities, creatorList: parseCreatorList('BATCH01,technical').list, ...scope };
  const expected = JSON.parse(readFileSync(new URL('../parity/people/decimal-expected.json', import.meta.url), 'utf8'));
  const carry = creatorSplit([row({ amount: '9'.repeat(64) }), row({ document_key: 'R2', amount: '1' })], options);
  assert.equal(carry.groups[0].amount, `1${'0'.repeat(64)}`);
  const exponent = creatorSplit([row({ amount: '1E+50' }), row({ document_key: 'R2', amount: '1' })], options);
  assert.equal(exponent.groups[0].amount, '100000000000000000000000000000000000000000000000001');
  assert.equal(creatorSplit([row({ amount: '1E+50' })], options).groups[0].amount, expected.single_positive_exponent);
  assert.equal(creatorSplit([row({ amount: '1E-7' })], options).groups[0].amount, expected.single_negative_exponent);
  assert.equal(creatorSplit([row({ amount: ' 10.00 ' })], options).groups[0].amount, expected.surrounding_whitespace);
  assert.equal(creatorSplit([row({ amount: ' ١٢.٣٠ ' })], options).groups[0].amount, expected.unicode_digits);
  const zeroExponent = creatorSplit([
    row({ amount: '1E+50' }), row({ document_key: 'R2', amount: '0E+80' }),
  ], options);
  assert.equal(zeroExponent.groups[0].amount, expected.zero_exponent);
  assert.equal(creatorSplit([row({ amount: '\x1c5\x85' })], options).groups[0].amount, expected.python_whitespace);
  assert.throws(() => creatorSplit([row({ amount: '\ufeff5' })], options), /exact decimal/);
});

test('B11 company scope uses exact printable keys and rejects nonprintable values', () => {
  const options = { identities, creatorList: parseCreatorList('BATCH01,technical').list, ...scope };
  const mismatch = creatorSplit([row({ company_code: 'r1' })], { ...options, companies: new Set(['R1']) });
  assert.deepEqual([mismatch.documents, mismatch.groups], [0, []]);
  assert.throws(() => creatorSplit([], { ...options, companies: new Set(['C\u20281']) }), /Explicit company scope/);
});

test('B11 exact parity matches the reference split on the synthetic ledger', () => {
  const directory = new URL('../parity/people/', import.meta.url);
  const source = readFileSync(new URL('input/ledger.csv', directory), 'utf8').trim().split(/\r?\n/);
  const [header, ...lines] = source;
  const columns = header.split(',');
  const rows = lines.map((line) => Object.fromEntries(line.split(',').map((value, index) => [columns[index], value])));
  const expected = JSON.parse(readFileSync(new URL('expected.json', directory), 'utf8'));
  const actual = creatorSplit(rows, {
    ...scope,
    identities,
    creatorList: parseCreatorList('BATCH01,technical\nU0009,business\nU0100,business').list,
  });
  assert.deepEqual(actual, expected);
});
