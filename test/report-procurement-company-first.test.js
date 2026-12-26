// Procurement report pages Company First contracts: shared exact formatting,
// state mapping, ordered ageing buckets, Received movement/reversal labels,
// same-snapshot ageing tie-out and the page source guards that fail the old
// un-converted pages. Synthetic values only; no SAP or business data.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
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
  sortRowsByBucket,
  sumDecimalStrings,
  typedCount,
  typedIdentifier,
  typedMoney,
  UNPUBLISHED_HEADING,
} from '../app/dashboard/pages/po-overview/procurement-cf.js';
import { resolveReportValue } from '../app/dashboard/report-values.js';
import { NUMBER_FORMAT_DEFAULTS } from '../app/dashboard/number-format.js';

const PAGES = ['po-overview', 'po-counts', 'committed', 'open-commitment', 'commitment-ageing', 'received', 'people'];
const readPage = (folder) => readFileSync(new URL(`../app/dashboard/pages/${folder}/index.jsx`, import.meta.url), 'utf8');
const readKit = () => readFileSync(new URL('../app/dashboard/pages/po-overview/procurement-cf.js', import.meta.url), 'utf8');

test('typed money/count/identifier helpers use the shared exact formatter and never turn missing into zero', () => {
  let result = typedMoney('4307094.84', { iso: 'EUR', company: 'IE01', basis: 'LOCAL' });
  assert.equal(result.state, 'ready');
  assert.equal(result.display, 'EUR 4,307,094.84');
  assert.match(result.ariaLabel, /company IE01/);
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

  // Missing, blank and missing currency are distinct from a published zero.
  assert.equal(typedMoney(null, { iso: 'EUR' }).state, 'null');
  assert.equal(typedMoney(null, { iso: 'EUR' }).display, null);
  assert.equal(typedMoney('  ', { iso: 'EUR' }).state, 'blank');
  assert.equal(typedMoney('10.00', {}).state, 'invalid');
  assert.equal(typedMoney('10.00', {}).display, null);

  assert.equal(typedCount('100100', { company: 'S001' }).display, '100,100');
  assert.equal(typedCount(23).display, '23');
  assert.equal(typedCount('1.5').ok, false);
  assert.equal(typedCount(0).state, 'zero');
  assert.equal(typedCount(null).state, 'null');

  assert.equal(typedIdentifier('00010').display, '00010');
  assert.equal(typedIdentifier('4500000010').display, '4500000010');
  assert.equal(countText(100100), '100,100');
  assert.equal(countText(0), '0');
  assert.equal(countText(null), 'Not available');
  assert.equal(moneyText('12.5', 'USD'), 'USD 12.50');
  assert.equal(moneyText('12.5', null), 'Not available');
  assert.equal(exactDisplay('90.125000', { iso: 'BHD' }).display, 'BHD 90.13');
  assert.equal(exactDisplay(null, { iso: 'BHD' }), null);
});

test('scientific decimal strings are expanded exactly without floating-point parsing', () => {
  assert.equal(canonicalDecimalText('1E-7'), '0.0000001');
  assert.equal(canonicalDecimalText('1E+50'), `1${'0'.repeat(50)}`);
  assert.equal(canonicalDecimalText('-1.25E+3'), '-1250');
  assert.equal(canonicalDecimalText('00010'), '00010');
  assert.equal(canonicalDecimalText('12.50'), '12.50');
  assert.equal(canonicalDecimalText('1E+99999'), '1E+99999');

  const tiny = resolveReportValue(canonicalDecimalText('1E-7'), { role: 'amount', iso: 'EUR' });
  assert.equal(tiny.display, 'EUR 0.00');
  assert.equal(tiny.residualNonZero, true);
  assert.match(tiny.title, /0\.0000001/);
});

test('ageing buckets are ordered 0-30, 31-60, 61-90, 91+ with unknown/other buckets kept last', () => {
  assert.equal(isKnownBucket('0-30'), true);
  assert.equal(isKnownBucket('UNKNOWN'), false);
  const ordered = orderBuckets(['91+', 'UNKNOWN', '0-30', 'other', '61-90', '31-60', '0-30']);
  assert.deepEqual(ordered.slice(0, 4), ['0-30', '31-60', '61-90', '91+']);
  assert.deepEqual([...ordered.slice(4)].sort(), ['UNKNOWN', 'other']);
  assert.ok(bucketRank('UNKNOWN') > bucketRank('91+'));
  const rows = [
    { company_code: 'S001', basis: 'DOCUMENT', currency: 'EUR', category: 'PO', bucket: '91+', open_commitment: '1.000000', lines: 1 },
    { company_code: 'S001', basis: 'DOCUMENT', currency: 'EUR', category: 'PO', bucket: 'UNKNOWN', open_commitment: '2.000000', lines: 1 },
    { company_code: 'S001', basis: 'DOCUMENT', currency: 'EUR', category: 'PO', bucket: '0-30', open_commitment: '3.000000', lines: 1 },
    { company_code: 'S001', basis: 'DOCUMENT', currency: 'EUR', category: 'PO', bucket: '31-60', open_commitment: '-4.000000', lines: 1 },
    { company_code: 'S001', basis: 'DOCUMENT', currency: 'EUR', category: 'PO', bucket: '61-90', open_commitment: '0.000000', lines: 1 },
  ];
  assert.deepEqual(sortRowsByBucket(rows).map((row) => row.bucket), ['0-30', '31-60', '61-90', '91+', 'UNKNOWN']);
});

test('same-snapshot ageing buckets tie exactly to Open Commitment per company, basis and currency', () => {
  // Synthetic ledger outputs: in-window buckets plus a negative return sum to
  // the Open Commitment group for the same company, basis and currency.
  const ageingGroups = [
    { company_code: 'S001', basis: 'DOCUMENT', currency: 'EUR', category: 'PO', bucket: '0-30', open_commitment: '9007199254740993.125000', lines: 2 },
    { company_code: 'S001', basis: 'DOCUMENT', currency: 'EUR', category: 'PO', bucket: '31-60', open_commitment: '-12.340000', lines: 1 },
    { company_code: 'S001', basis: 'LOCAL', currency: 'GBP', category: 'NB', bucket: '61-90', open_commitment: '0.000000', lines: 1 },
    { company_code: 'S002', basis: 'DOCUMENT', currency: 'JPY', category: 'NB', bucket: 'UNKNOWN', open_commitment: '7.125000', lines: 3 },
  ];
  const totals = Object.fromEntries(ageingTotalsByScope(ageingGroups).map((row) => [`${row.company_code}|${row.basis}|${row.currency}`, row.total]));
  assert.equal(totals['S001|DOCUMENT|EUR'], '9007199254740980.785000');
  assert.equal(totals['S001|LOCAL|GBP'], '0.000000');
  assert.equal(totals['S002|DOCUMENT|JPY'], '7.125000');
  // The same numbers in the Open Commitment group service must match exactly.
  const openCommitment = [
    { company_code: 'S001', basis: 'DOCUMENT', currency: 'EUR', open_commitment: '9007199254740980.785000' },
    { company_code: 'S001', basis: 'LOCAL', currency: 'GBP', open_commitment: '0.000000' },
    { company_code: 'S002', basis: 'DOCUMENT', currency: 'JPY', open_commitment: '7.125000' },
  ];
  for (const group of openCommitment) {
    assert.equal(totals[`${group.company_code}|${group.basis}|${group.currency}`], group.open_commitment);
  }
  assert.equal(sumDecimalStrings(['0.1', '0.2']), '0.300000');
  assert.equal(sumDecimalStrings(['-12.340000', '7.125000']), '-5.215000');
  assert.equal(sumDecimalStrings(['1E-7']), null);
});

test('Received event labels derive movement, reversal/credit and zero from signed amounts only', () => {
  assert.equal(receivedEventKind({ amount_document: '125.000000', amount_local: '137.500000' }).label, 'Receipt movement');
  assert.equal(receivedEventKind({ amount_document: '-0.010000', amount_local: '-0.011000' }).label, 'Reversal / credit');
  assert.equal(receivedEventKind({ amount_document: '0.000000', amount_local: '0.000000' }).label, 'Zero event');
  assert.equal(receivedEventKind({ amount_document: null, amount_local: null }).key, 'unknown');
  for (const row of [{ amount_document: '1' }, { amount_document: '-1' }, { amount_document: '0' }]) {
    assert.doesNotMatch(receivedEventKind(row).label, /paid/i);
  }
});

test('failure states map to distinct ReportStatePanel states without leaking denied metadata', () => {
  const unpublished = panelStateForFailure({ status: 424, code: 'SourceNotPublished' });
  assert.equal(unpublished.state, 'unpublished');
  assert.equal(unpublished.title, UNPUBLISHED_HEADING);
  assert.match(unpublished.reason, /not an empty result and does not mean zero/);
  // AUD-26: the plain line, with no service code on a business screen.
  assert.match(unpublished.reason, /Ask your dashboard administrator/);
  assert.doesNotMatch(unpublished.reason, /SourceNotPublished/);

  const conflict = panelStateForFailure({ status: 409, code: 'VersionChanged' }, { versionMessage: 'Previous values are withheld.' });
  assert.equal(conflict.state, 'error');
  assert.equal(conflict.title, 'Version changed');
  assert.equal(conflict.reason, 'Previous values are withheld.');
  assert.equal(conflict.retryLabel, 'Retry report');

  const denied = panelStateForFailure({ status: 403, code: 'Forbidden' });
  assert.equal(denied.state, 'denied');
  assert.equal(denied.reason, undefined, 'denied carries no reason, company, dates or values');

  const server = panelStateForFailure({ status: 503, message: 'Unavailable' }, { subject: 'PO counts', retryLabel: 'Refresh counts' });
  assert.equal(server.state, 'error');
  assert.match(server.reason, /PO counts|server/i);
  assert.equal(server.retryLabel, 'Refresh counts');
  assert.equal(panelStateForFailure(null), null);
});

const stripComments = (source) => source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
test('all seven Procurement pages use shared exact values and ReportStatePanel; no parseFloat or raw old paths', () => {
  for (const folder of PAGES) {
    const source = stripComments(readPage(folder));
    assert.ok(source.includes('procurement-cf.js'), `${folder}: uses the Procurement Company First helper`);
    assert.ok(source.includes('ReportStatePanel'), `${folder}: uses the shared state panel`);
    assert.ok(source.includes('ReportNumber') || source.includes("typed: { role: 'amount'") || source.includes('typedMoney') || source.includes('typedCount'), `${folder}: uses the shared exact formatted value renderer`);
    assert.doesNotMatch(source, /\bparseFloat\b/, `${folder}: no parseFloat`);
    assert.doesNotMatch(source, /dangerouslySetInnerHTML|insertAdjacentHTML|\.innerHTML\s*=/, `${folder}: no server HTML`);
    assert.doesNotMatch(source, /Number\(\s*row\.(?:open_commitment|amount|document_net)/, `${folder}: no Number() on money`);
  }
  const kit = stripComments(readKit());
  assert.doesNotMatch(kit, /\bparseFloat\b/, 'helper never uses parseFloat');
  assert.ok(kit.includes('resolveReportValue'), 'helper delegates to the shared exact report value resolver');
});

test('page-specific Company First content contracts are present in source', () => {
  const overview = readPage('po-overview');
  for (const text of ['distinctCoveredCompanies', 'Settled services', 'Companies covered', 'document and company local currency', 'PO counts report']) {
    assert.ok(overview.toLowerCase().includes(text.toLowerCase()), `PO Overview: ${text}`);
  }
  const poCounts = readPage('po-counts');
  for (const text of ['counts once as a distinct eligible header', 'not split into months', 'vendor', 'PO headers', 'Eligible PO lines']) {
    assert.ok(poCounts.toLowerCase().includes(text.toLowerCase()), `PO counts: ${text}`);
  }
  const committed = readPage('committed');
  for (const text of ['document_date', 'PO document-date basis only', 'Document amount', 'Local amount', 'returns (negative)', 'scheduling agreements']) {
    assert.ok(committed.includes(text), `Committed: ${text}`);
  }
  const open = readPage('open-commitment');
  for (const text of ['current published position', 'not a dated as-of', 'View items beside a PO group lists its order lines', 'basisField: \'basis\'']) {
    assert.ok(open.includes(text), `Open Commitment: ${text}`);
  }
  const ageing = readPage('commitment-ageing');
  for (const text of ['reference date (workspace business date)', 'unknown or other bucket', 'tie to Open Commitment', 'bucketRank', 'orderBuckets']) {
    assert.ok(ageing.includes(text), `Commitment Ageing: ${text}`);
  }
  const received = readPage('received');
  for (const text of ['EVENT_TYPE_COLUMN', 'Received is not Paid', 'Posting basis', 'receivedEventKind', 'MSEG']) {
    if (text === 'MSEG') continue;
    assert.ok(received.includes(text), `Received: ${text}`);
  }
  assert.doesNotMatch(received, /\bpaid total\b/i, 'Received never labels its values as paid');
  const people = readPage('people');
  for (const text of ['not a creation date', 'PR and PO documents are counted separately', 'Purchasing-group breakdown is not published', 'no individual performance ranking', 'creator IDs and names are not requested or displayed', 'canonicalDecimalText', 'definition={PEOPLE_NOTES.definition}', 'calculation={calculationLines(PEOPLE_NOTES)}']) {
    assert.ok(people.includes(text), `People: ${text}`);
  }
  const peopleCode = people.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
  assert.ok(!peopleCode.includes('Creation date'), 'People page code never renders the shared Creation date wording');
  const notes = readFileSync(new URL('../app/dashboard/report-notes.js', import.meta.url), 'utf8');
  const peopleStart = notes.indexOf('  people: {');
  const peopleEnd = notes.indexOf("  'down-payment-summary': {");
  assert.ok(peopleStart > 0 && peopleEnd > peopleStart, 'shared People note block is found');
  const peopleNotes = notes.slice(peopleStart, peopleEnd);
  assert.ok(peopleNotes.includes('PR and PO documents counted separately on the published document-date basis (not a creation date)'),
    'shared People note uses the published document-date definition');
  assert.ok(peopleNotes.includes('PO document date (EKKO.BEDAT)'), 'shared People note uses the PO document-date basis');
  assert.doesNotMatch(peopleNotes, /Creation date/, 'shared People note never says Creation date');
});
