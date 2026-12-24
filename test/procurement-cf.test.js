// Pure unit contracts for the Procurement Company First helper module.
// Covers every exported helper (formatting, typed roles, state mapping, ageing
// bucket ordering/tie-out, Received classification, scientific decimals and
// applied-scope route validation). Synthetic values only; no SAP or business data.
import assert from 'node:assert/strict';
import test from 'node:test';
import { NUMBER_FORMAT_DEFAULTS } from '../app/dashboard/number-format.js';
import {
  UNPUBLISHED_HEADING,
  UNPUBLISHED_REASON,
  ageingTotalsByScope,
  bucketRank,
  canonicalDecimalText,
  countText,
  exactDisplay,
  isKnownBucket,
  moneyText,
  orderBuckets,
  panelStateForFailure,
  receivedEventKind,
  scopedRouteCompany,
  sortRowsByBucket,
  sumDecimalStrings,
  typedCount,
  typedIdentifier,
  typedMoney,
} from '../app/dashboard/pages/po-overview/procurement-cf.js';

test('typed money uses the shared exact formatter and keeps missing distinct from zero', () => {
  let result = typedMoney('4307094.84', { iso: 'EUR', company: 'IE01', basis: 'LOCAL' });
  assert.equal(result.ok, true);
  assert.equal(result.state, 'ready');
  assert.equal(result.display, 'EUR 4,307,094.84');
  assert.match(result.ariaLabel, /currency EUR/);
  assert.match(result.ariaLabel, /company IE01/);
  assert.match(result.ariaLabel, /basis LOCAL/);
  assert.match(result.ariaLabel, /exact source 4307094\.84/);

  result = typedMoney('4307094.84', { iso: 'EUR', preferences: { ...NUMBER_FORMAT_DEFAULTS, grouping: 'point' } });
  assert.equal(result.display, 'EUR 4.307.094,84');

  result = typedMoney('-155245.800000', { iso: 'EUR' });
  assert.equal(result.display, 'EUR (155,245.80)');

  result = typedMoney('0', { iso: 'EUR' });
  assert.equal(result.state, 'zero');
  assert.equal(result.display, 'EUR 0.00');

  result = typedMoney('9007199254740993.125000', { iso: 'EUR' });
  assert.equal(result.display, 'EUR 9,007,199,254,740,993.13');
  assert.equal(result.sourceValue, '9007199254740993.125000');
  assert.match(result.ariaLabel, /exact source 9007199254740993\.125000/);

  assert.equal(typedMoney(null, { iso: 'EUR' }).state, 'null');
  assert.equal(typedMoney(null, { iso: 'EUR' }).display, null);
  assert.equal(typedMoney('  ', { iso: 'EUR' }).state, 'blank');
  assert.equal(typedMoney('not-a-number', { iso: 'EUR' }).state, 'invalid');
  assert.equal(typedMoney('10.00', {}).state, 'invalid', 'amount requires an explicit ISO');

  const partial = typedMoney('10.00', { iso: 'EUR', state: 'partial', reason: 'December pending', effectiveDates: '2025-01-01 to 2025-11-30' });
  assert.equal(partial.state, 'partial');
  assert.equal(partial.display, 'EUR 10.00');
  assert.match(partial.ariaLabel, /status Partial data: December pending/);
  assert.match(partial.ariaLabel, /effective 1 Jan 2025 to 30 Nov 2025/);

  const denied = typedMoney('10.00', { iso: 'EUR', company: 'S001', state: 'denied' });
  assert.equal(denied.ok, false);
  assert.equal(denied.state, 'denied');
  assert.equal(denied.display, null);
  assert.ok(!denied.ariaLabel.includes('S001'));
  assert.ok(!denied.ariaLabel.includes('EUR'));
});

test('typed counts, identifiers, inline text and exactDisplay keep their roles distinct', () => {
  assert.equal(typedCount('100100', { company: 'S001' }).display, '100,100');
  assert.equal(typedCount(23).display, '23');
  assert.equal(typedCount('1.5').ok, false, 'counts are integers only');
  assert.equal(typedCount(0).state, 'zero');
  assert.equal(typedCount(null).state, 'null');
  assert.match(typedCount('7', { company: 'S001' }).ariaLabel, /company S001/);

  assert.equal(typedIdentifier('00010').display, '00010');
  assert.equal(typedIdentifier('4500000010').display, '4500000010');
  assert.equal(typedIdentifier(null).state, 'null');

  assert.equal(countText(100100), '100,100');
  assert.equal(countText(0), '0');
  assert.equal(countText(null), 'Not available');
  assert.equal(moneyText('12.5', 'USD'), 'USD 12.50');
  assert.equal(moneyText('12.5', null), 'Not available');
  assert.equal(moneyText('bad', 'EUR'), 'Invalid value');

  assert.equal(exactDisplay('90.125000', { iso: 'BHD' }).display, 'BHD 90.13');
  assert.equal(exactDisplay(null, { iso: 'BHD' }), null);
  assert.equal(exactDisplay('bad', { iso: 'BHD' }), null);
});

test('scientific decimal strings are expanded exactly using string operations only', () => {
  assert.equal(canonicalDecimalText('1E-7'), '0.0000001');
  assert.equal(canonicalDecimalText('1E+50'), `1${'0'.repeat(50)}`);
  assert.equal(canonicalDecimalText('-1.25E+3'), '-1250');
  assert.equal(canonicalDecimalText('1E+99999'), '1E+99999', 'oversized exponent stays unchanged for the invalid state');
  assert.equal(canonicalDecimalText('00010'), '00010');
  assert.equal(canonicalDecimalText('12.50'), '12.50');
  assert.equal(canonicalDecimalText(null), null);
});

test('failure mapping produces distinct ReportStatePanel states without denied metadata leakage', () => {
  assert.equal(UNPUBLISHED_HEADING, 'Not published for this selection');
  assert.match(UNPUBLISHED_REASON, /does not mean zero/);

  const unpublished = panelStateForFailure({ status: 424, code: 'SourceNotPublished' });
  assert.equal(unpublished.state, 'unpublished');
  assert.equal(unpublished.title, UNPUBLISHED_HEADING);
  assert.match(unpublished.reason, /does not mean zero/);
  // AUD-26: the plain line, with no service code on a business screen.
  assert.match(unpublished.reason, /Ask your dashboard administrator/);
  assert.doesNotMatch(unpublished.reason, /SourceNotPublished/);
  assert.equal(unpublished.retryLabel, undefined);

  const partialEvidence = panelStateForFailure({ status: 424, code: 'SourceNotPublished' }, { includeEvidence: false });
  assert.equal(partialEvidence.reason, UNPUBLISHED_REASON);

  const conflict = panelStateForFailure({ status: 409, code: 'VersionChanged' }, {
    versionMessage: 'The snapshot version changed. Previous values are withheld.',
    retryLabel: 'Refresh report',
  });
  assert.equal(conflict.state, 'error');
  assert.equal(conflict.title, 'Version changed');
  assert.equal(conflict.reason, 'The snapshot version changed. Previous values are withheld.');
  assert.equal(conflict.retryLabel, 'Refresh report');

  const denied = panelStateForFailure({ status: 403, code: 'Forbidden' }, { subject: 'Committed', fallback: 'secret S001 EUR 10.00' });
  assert.equal(denied.state, 'denied');
  assert.equal(denied.title, 'Access denied');
  assert.equal(denied.reason, undefined);

  const signIn = panelStateForFailure({ status: 401, code: 'Unauthorized' });
  // AUD-62: an ended session asks for sign-in; only a 403 is a refusal of access.
  assert.equal(signIn.state, 'sign-in');
  assert.equal(signIn.title, 'Sign-in required');

  const server = panelStateForFailure({ status: 503, message: 'Unavailable' }, {
    subject: 'PO counts',
    fallback: 'PO counts could not be loaded.',
    retryLabel: 'Retry report',
  });
  assert.equal(server.state, 'error');
  assert.equal(server.reason, 'PO counts could not be loaded.');
  assert.equal(server.retryLabel, 'Retry report');

  const generic = panelStateForFailure({ status: 500, message: 'Boom' }, { subject: 'PO counts' });
  assert.equal(generic.state, 'error');
  assert.match(generic.reason, /PO counts/);
  assert.equal(panelStateForFailure(null), null);
});

test('ageing bucket helpers order known buckets and keep unknown/other buckets last', () => {
  assert.equal(isKnownBucket('0-30'), true);
  assert.equal(isKnownBucket(' 91+ '), true);
  assert.equal(isKnownBucket('UNKNOWN'), false);
  assert.equal(isKnownBucket(null), false);

  assert.ok(bucketRank('0-30') < bucketRank('31-60'));
  assert.ok(bucketRank('61-90') < bucketRank('91+'));
  assert.ok(bucketRank('91+') < bucketRank('UNKNOWN'));
  assert.equal(bucketRank('0-30'), bucketRank('0-30'));
  assert.ok(bucketRank('121-150') > bucketRank('91+'));

  const ordered = orderBuckets(['91+', 'UNKNOWN', '0-30', 'other', '61-90', '31-60', '0-30', '', null]);
  assert.deepEqual(ordered.slice(0, 4), ['0-30', '31-60', '61-90', '91+']);
  assert.deepEqual([...ordered.slice(4)].sort(), ['UNKNOWN', 'other']);

  const rows = [
    { company_code: 'S001', basis: 'DOCUMENT', currency: 'EUR', category: 'PO', bucket: '91+', open_commitment: '1.000000' },
    { company_code: 'S001', basis: 'DOCUMENT', currency: 'EUR', category: 'PO', bucket: 'UNKNOWN', open_commitment: '2.000000' },
    { company_code: 'S001', basis: 'DOCUMENT', currency: 'EUR', category: 'PO', bucket: '0-30', open_commitment: '3.000000' },
    { company_code: 'S001', basis: 'DOCUMENT', currency: 'EUR', category: 'PO', bucket: '31-60', open_commitment: '-4.000000' },
    { company_code: 'S001', basis: 'DOCUMENT', currency: 'EUR', category: 'PO', bucket: '61-90', open_commitment: '0.000000' },
    { company_code: 'S002', basis: 'DOCUMENT', currency: 'EUR', category: 'PO', bucket: '0-30', open_commitment: '5.000000' },
  ];
  const sorted = sortRowsByBucket(rows);
  assert.deepEqual(sorted.filter((row) => row.company_code === 'S001').map((row) => row.bucket), ['0-30', '31-60', '61-90', '91+', 'UNKNOWN']);
  assert.equal(sortRowsByBucket('not-an-array').length, 0);
});

test('exact decimal summing and ageing tie-out keep signed precision per company/basis/currency', () => {
  assert.equal(sumDecimalStrings(['0.1', '0.2']), '0.300000');
  assert.equal(sumDecimalStrings(['-12.340000', '7.125000']), '-5.215000');
  assert.equal(sumDecimalStrings(['9007199254740993.125000', '-12.340000']), '9007199254740980.785000');
  assert.equal(sumDecimalStrings(['1.1234560']), '1.123456', 'exact trailing zero beyond scale is accepted');
  assert.equal(sumDecimalStrings(['1.1234567']), null, 'non-zero digits beyond scale are refused');
  assert.equal(sumDecimalStrings(['1E-7']), null);
  assert.equal(sumDecimalStrings([]), '0.000000');
  assert.equal(sumDecimalStrings(['-0.000000']), '0.000000');

  const ageingGroups = [
    { company_code: 'S001', basis: 'DOCUMENT', currency: 'EUR', category: 'PO', bucket: '0-30', open_commitment: '9007199254740993.125000', lines: 2 },
    { company_code: 'S001', basis: 'DOCUMENT', currency: 'EUR', category: 'PO', bucket: '31-60', open_commitment: '-12.340000', lines: 1 },
    { company_code: 'S001', basis: 'LOCAL', currency: 'GBP', category: 'NB', bucket: '61-90', open_commitment: '0.000000', lines: 1 },
    { company_code: 'S002', basis: 'DOCUMENT', currency: 'JPY', category: 'NB', bucket: 'UNKNOWN', open_commitment: '7.125000', lines: 3 },
    null,
  ];
  const totals = Object.fromEntries(ageingTotalsByScope(ageingGroups).map((row) => [`${row.company_code}|${row.basis}|${row.currency}`, row]));
  assert.equal(totals['S001|DOCUMENT|EUR'].total, '9007199254740980.785000');
  assert.deepEqual(totals['S001|DOCUMENT|EUR'].buckets, ['0-30', '31-60']);
  assert.equal(totals['S001|LOCAL|GBP'].total, '0.000000');
  assert.equal(totals['S002|DOCUMENT|JPY'].total, '7.125000');

  // Same numbers published by Open Commitment for the same snapshot scope must match exactly.
  const openCommitment = [
    { company_code: 'S001', basis: 'DOCUMENT', currency: 'EUR', open_commitment: '9007199254740980.785000' },
    { company_code: 'S001', basis: 'LOCAL', currency: 'GBP', open_commitment: '0.000000' },
    { company_code: 'S002', basis: 'DOCUMENT', currency: 'JPY', open_commitment: '7.125000' },
  ];
  for (const group of openCommitment) {
    assert.equal(totals[`${group.company_code}|${group.basis}|${group.currency}`].total, group.open_commitment);
  }
});

test('Received event labels derive movement, reversal/credit and zero from signed amounts only', () => {
  assert.deepEqual(receivedEventKind({ amount_document: '125.000000', amount_local: '137.500000' }), { key: 'movement', label: 'Receipt movement' });
  assert.deepEqual(receivedEventKind({ amount_document: '-0.010000', amount_local: '-0.011000' }), { key: 'reversal', label: 'Reversal / credit' });
  assert.deepEqual(receivedEventKind({ amount_document: '0.000000', amount_local: '0.000000' }), { key: 'zero', label: 'Zero event' });
  assert.deepEqual(receivedEventKind({ amount_document: '-0.000000', amount_local: '0.000000' }), { key: 'zero', label: 'Zero event' });
  assert.deepEqual(receivedEventKind({ amount_document: null, amount_local: undefined }), { key: 'unknown', label: 'Event type not available' });
  assert.deepEqual(receivedEventKind({ amount_document: '', amount_local: '5' }), { key: 'movement', label: 'Receipt movement' });
  for (const row of [{ amount_document: '1' }, { amount_document: '-1' }, { amount_document: '0' }, {}]) {
    assert.doesNotMatch(receivedEventKind(row).label, /paid/i);
  }
});

test('route company slice is validated against the applied company scope', () => {
  assert.equal(scopedRouteCompany('S001', 'S001,S002'), 'S001');
  assert.equal(scopedRouteCompany('S002', 'S001,S002'), 'S002');
  assert.equal(scopedRouteCompany('S003', 'S001,S002'), null, 'out-of-scope company is ignored');
  assert.equal(scopedRouteCompany('S001', 'S002'), null);
  assert.equal(scopedRouteCompany('S001', 'all'), 'S001', 'all-authorised scope keeps pattern-valid company; service rechecks access');
  assert.equal(scopedRouteCompany('s001', 'S001'), null, 'company keys are exact and case-sensitive');
  assert.equal(scopedRouteCompany('', 'S001'), null);
  assert.equal(scopedRouteCompany(null, 'S001'), null);
  assert.equal(scopedRouteCompany('TOOLONG', 'all'), null);
  assert.equal(scopedRouteCompany('S001', ''), null);
  assert.equal(scopedRouteCompany('S001', ' S001 , S002 '), 'S001');
});
