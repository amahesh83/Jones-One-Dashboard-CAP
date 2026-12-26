// The Group EUR screen helpers for incomplete-origin groups: URLs, missing-rate states and route support.
// All amounts and rate types are made up.
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  ORIGIN_EUR_GROUP_COLUMNS, originEurCoverageUrl, originEurField, originEurGroupsUrl, originEurProbeRequest,
  originEurProbeUrl, originEurRateNote, readOriginEur,
} from '../app/dashboard/incomplete-origin-eur.js';
import { supportsEur } from '../app/dashboard/eur-choice.js';
import { parseHash } from '../app/dashboard/router.js';

test('EUR URLs name GroupsEur, pin coverage version and shown rate type, and never ask for row keys', () => {
  const url = originEurGroupsUrl('S001,S002', 200, 17, 'EURX');
  assert.match(url, /^odata\/v4\/incomplete-origin\/GroupsEur\?/);
  assert.match(url, /companies=S001%2CS002/);
  assert.match(url, /expected_version=17/);
  assert.match(url, /expected_rate_type=EURX/);
  assert.match(url, /top=200/);
  assert.match(url, /skip=200/);
  assert.doesNotMatch(url, /row_key|Details/);
  for (const field of ['rate_type', 'po_total', 'non_po_total', 'lines', 'lines_without_rate', 'eur_status']) {
    assert.ok(url.includes(field), field);
  }
  assert.deepEqual(ORIGIN_EUR_GROUP_COLUMNS.includes('currency'), true);
  assert.match(originEurCoverageUrl('S001', 0, 17), /Coverage\?companies=S001&expected_version=17/);
  assert.match(originEurProbeUrl('S001'), /GroupsEur\?companies=S001&\$select=version,rate_type&\$top=1$/);
});

test('AUD-57: the EUR probe is not requested while incomplete-origin is unpublished or unknown', () => {
  assert.deepEqual(originEurProbeRequest('S001', false), { url: null, unpublished: true });
  assert.deepEqual(originEurProbeRequest('S001', null), { url: null, unpublished: false });
  assert.deepEqual(originEurProbeRequest('S001', true), {
    url: 'odata/v4/incomplete-origin/GroupsEur?companies=S001&$select=version,rate_type&$top=1',
    unpublished: false,
  });
  assert.deepEqual(originEurProbeRequest(null, false), { url: null, unpublished: false });
  assert.deepEqual(originEurProbeRequest(null, true), { url: null, unpublished: false });
});

test('a missing origin has no amount and a present origin with a missing rate is incomplete, never zero', () => {
  const row = {
    missing_origins: 'PO', po_total: null, non_po_total: '0.000000', lines_without_rate: 0, eur_status: 'ready',
  };
  assert.deepEqual(originEurField(row, 'PO'),
    { missing: true, state: 'missing', value: null, linesWithoutRate: 0 });
  const zero = originEurField(row, 'NON_PO');
  assert.equal(zero.state, 'ready');
  assert.equal(zero.value, '0.000000');

  const none = originEurField({
    missing_origins: 'PO', po_total: null, non_po_total: null, lines_without_rate: 1, eur_status: 'none',
  }, 'NON_PO');
  assert.deepEqual(none, { missing: false, state: 'incomplete', value: null, linesWithoutRate: 1 });

  const partial = originEurField({
    missing_origins: 'PO', po_total: null, non_po_total: '12.630000', lines_without_rate: 1, eur_status: 'incomplete',
  }, 'NON_PO');
  assert.equal(partial.state, 'incomplete');
  assert.equal(partial.value, '12.630000');
  assert.equal(originEurRateNote({ lines_without_rate: 1 }), '1 line has no EUR rate');
  assert.equal(originEurRateNote({ lines_without_rate: 2 }), '2 lines have no EUR rate');
  assert.equal(originEurRateNote({ lines_without_rate: 0 }), null);
});

test('the reader takes Coverage first, pins GroupsEur to its version, and keeps the returned rate type', async () => {
  const rows = [{
    version: 3, company_code: 'S001', rate_type: 'EURX', metric_revision: 'incomplete-origin-v1',
    expected_origins: 'PO,NON_PO', missing_origins: 'PO', po_total: null, non_po_total: '0.000000',
    currency: 'EUR', lines: 2, lines_without_rate: 0, eur_status: 'ready',
  }];
  const calls = [];
  const fetchImpl = async (url) => {
    calls.push(url);
    const value = url.includes('/Coverage?')
      ? (url.includes('expected_version') ? [] : [{ version: 3, company_code: 'S001', basis: 'DOCUMENT', currency: 'BHD', source_rows: 2 }])
      : rows;
    return { ok: true, json: async () => ({ value }) };
  };
  const data = await readOriginEur('S001', new globalThis.AbortController().signal, { fetchImpl });
  assert.equal(data.version, 3);
  assert.equal(data.rateType, 'EURX');
  assert.equal(data.groups.length, 1);
  assert.equal(data.coverage.length, 1);
  assert.equal(calls.length, 2);
  assert.match(calls[0], /Coverage\?companies=S001&/);
  assert.match(calls[1], /GroupsEur\?companies=S001&expected_version=3&/);
  assert.doesNotMatch(calls[1], /expected_rate_type/);
});

test('the Action centre, Compare, the default Home and business-area routes support the EUR address; other areas do not', () => {
  assert.equal(supportsEur({ name: 'home' }), true);
  assert.equal(supportsEur(parseHash('#/home-next')), true);
  assert.equal(supportsEur({ name: 'home-classic' }), false);
  assert.equal(supportsEur({ name: 'needs' }), true);
  assert.equal(supportsEur({ name: 'compare' }), true);
  for (const id of ['procurement', 'payables', 'projects', 'suppliers', 'group-finance']) {
    assert.equal(supportsEur({ name: 'area', id }), true, id);
  }
  assert.equal(supportsEur({ name: 'area', id: 'unknown' }), false);
  assert.equal(supportsEur({ name: 'report' }, 'invoiced'), true);
  assert.equal(supportsEur({ name: 'report' }, 'po-counts'), true);
  assert.equal(supportsEur({ name: 'report' }, 'project-costs'), false);
});
