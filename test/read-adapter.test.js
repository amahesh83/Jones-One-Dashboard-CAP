// Isolated read adapters over the existing summary and read-only entity
// endpoints: exact amounts stay strings, versions are pinned, mixed versions
// are withheld and no total is computed in the browser.
import assert from 'node:assert/strict';
import test from 'node:test';
import { RESULT_STATES } from '../app/dashboard/contracts.js';
import {
  adaptEntityRows,
  adaptSummary,
  adaptSupplierSpend,
  classifyError,
  entityReadUrl,
  readEntity,
  readSummary,
  summaryUrl,
} from '../app/dashboard/read-adapter.js';

const view = { companies: 'S001,S002', from: '2026-02-01', to: '2026-02-28', currency: 'company' };
const summary = {
  readiness: 'ready', version: 41, covered_from: '2026-01-01', covered_to: '2026-03-31', not_published: ['S002'],
  totals: [
    { company_code: 'S001', basis: 'DOCUMENT', currency: 'BHD', origin: 'PO', total: '10.125', lines: 2 },
    { company_code: 'S001', basis: 'LOCAL', currency: 'JPY', origin: 'NON_PO', total: '0', lines: 0 },
  ],
};

test('summary URL names companies and adds only a complete date pair', () => {
  assert.equal(summaryUrl('invoiced', view),
    "odata/v4/invoiced/summary(companies='S001%2CS002',date_from=2026-02-01,date_to=2026-02-28)");
  assert.equal(summaryUrl('paid', { companies: 'all', from: '2026-02-01', to: '' }),
    "odata/v4/paid/summary(companies='all')");
  assert.throws(() => summaryUrl('invoiced', null), /company scope/);
  assert.throws(() => summaryUrl('../invoiced', view), /relative service name/);
});

test('entity read URL keeps company scope, paired dates, version pin and safe params', () => {
  assert.equal(entityReadUrl('invoiced', 'Lines', view, {
    expectedVersion: 41, params: [['$top', 50], ['$orderby', 'company_code,posting_date']],
  }), 'odata/v4/invoiced/Lines?companies=S001%2CS002&date_from=2026-02-01&date_to=2026-02-28'
    + '&expected_version=41&%24top=50&%24orderby=company_code%2Cposting_date');
  assert.equal(entityReadUrl('po-counts', 'Companies', { companies: 'S001' }, { includeDates: false }),
    'odata/v4/po-counts/Companies?companies=S001');
  assert.throws(() => entityReadUrl('invoiced', 'Bad Entity', view), /entity name/);
  assert.throws(() => entityReadUrl('invoiced', 'Lines', {}), /company scope/);
});

test('summary adapter keeps exact strings, reports partial coverage and never builds a total', () => {
  const result = adaptSummary(summary, {
    service: 'invoiced', source: 'invoiced/summary', view, requested: view.companies, dateBasis: 'posting-date',
  });
  assert.equal(result.kind, 'summary');
  assert.equal(result.version, 41);
  assert.equal(result.state, RESULT_STATES.READY);
  assert.equal(result.readiness, 'ready');
  assert.deepEqual(result.timestamps, {
    coveredFrom: '2026-01-01', coveredTo: '2026-03-31', asOf: null, loadedAt: null,
  });
  assert.deepEqual(result.coverage, {
    scope: 'selected', total: 2, reported: 1, missing: ['S002'], missingCount: 1,
    partial: true, complete: false, known: true,
  });
  assert.deepEqual(result.bases, ['DOCUMENT', 'LOCAL']);
  assert.deepEqual(result.currencies, ['BHD', 'JPY']);
  assert.deepEqual(result.amounts, [
    { key: 'S001|DOCUMENT|BHD|PO', company: 'S001', basis: 'DOCUMENT', currency: 'BHD', origin: 'PO', amount: '10.125', lines: 2 },
    { key: 'S001|LOCAL|JPY|NON_PO', company: 'S001', basis: 'LOCAL', currency: 'JPY', origin: 'NON_PO', amount: '0', lines: 0 },
  ]);
  assert.deepEqual(result.scopeTotals, []);
  assert.equal('total' in result, false, 'no pooled total is invented');
  assert.equal(result.key, 'invoiced/summary|v41|S001,S002|2026-02-01|2026-02-28|company');
  assert.deepEqual(result.requestedFilters, {
    companies: 'S001,S002', from: '2026-02-01', to: '2026-02-28',
  });
  assert.deepEqual(result.appliedFilters, { dateBasis: 'posting-date', companies: 1 });
});

test('summary adapter maps wrong period, no activity, zero and invalid amounts honestly', () => {
  const base = { version: 5, covered_from: '2026-01-01', covered_to: '2026-01-31', not_published: [] };
  const wrong = adaptSummary({ ...base, readiness: 'wrong-period', totals: [] }, { view: { companies: 'S001' } });
  assert.equal(wrong.state, RESULT_STATES.OUTSIDE_PERIOD);
  const none = adaptSummary({ ...base, readiness: 'no-data', totals: [] }, { view: { companies: 'S001' } });
  assert.equal(none.state, RESULT_STATES.NO_ACTIVITY);
  const zero = adaptSummary({
    ...base, readiness: 'ready',
    totals: [{ company_code: 'S001', basis: 'LOCAL', currency: 'EUR', total: '0.00', lines: 0 }],
  }, { view: { companies: 'S001' } });
  assert.equal(zero.state, RESULT_STATES.VALID_ZERO);
  assert.equal(zero.amounts[0].amount, '0.00');
  const invalid = adaptSummary({
    ...base, readiness: 'ready',
    totals: [
      { company_code: 'S001', basis: 'LOCAL', currency: 'EUR', total: 100, lines: '2' },
      { company_code: 'S001', basis: 'LOCAL', currency: 'EUR', total: 'not-a-decimal', lines: -1 },
    ],
  }, { view: { companies: 'S001' } });
  assert.equal(invalid.amounts[0].amount, null, 'a JS number is never treated as money');
  assert.equal(invalid.amounts[0].lines, 2);
  assert.equal(invalid.amounts[1].amount, null);
  assert.equal(invalid.amounts[1].lines, null);
  assert.throws(() => adaptSummary(null), /invalid summary response/);
  assert.throws(() => adaptSummary([]), /invalid summary response/);
});

test('summary adapter for all companies does not invent a company total', () => {
  const result = adaptSummary(summary, {
    service: 'invoiced', view: { companies: 'all' }, requested: 'all',
  });
  assert.deepEqual(result.coverage, {
    scope: 'all', total: null, reported: null, missing: ['S002'], missingCount: 1,
    partial: true, complete: false, known: false,
  });
});

test('supplierSpend adapter withholds groups when the summary version does not match', () => {
  const matching = adaptSupplierSpend({
    version: 41, not_published: ['S002'],
    groups: [{
      company_code: 'S001', basis: 'DOCUMENT', currency: 'BHD', invoiced: '10.125',
      buckets: [{ bucket: 'CREDITOR', amount: '10.125' }, { bucket: 'UNCLASSIFIED', amount: '0.000' }],
    }],
  }, { view, requested: 'S001,S002', summary: { version: 41 } });
  assert.equal(matching.state, RESULT_STATES.READY);
  assert.equal(matching.version, 41);
  assert.equal(matching.groups[0].invoiced, '10.125');
  assert.deepEqual(matching.groups[0].buckets, [
    { bucket: 'CREDITOR', amount: '10.125' }, { bucket: 'UNCLASSIFIED', amount: '0.000' },
  ]);
  assert.deepEqual(matching.coverage.missing, ['S002']);

  const stale = adaptSupplierSpend({
    version: 42, not_published: [], groups: [{ company_code: 'S001', basis: 'DOCUMENT', currency: 'BHD', invoiced: '1' }],
  }, { view, summary: { version: 41 } });
  assert.equal(stale.state, RESULT_STATES.STALE);
  assert.deepEqual(stale.groups, []);
  assert.equal(stale.version, 42);

  const empty = adaptSupplierSpend({ version: 41, not_published: [], groups: [] },
    { view, summary: { version: 41 } });
  assert.equal(empty.state, RESULT_STATES.NO_MATCH);
  assert.deepEqual(empty.groups, []);
  assert.throws(() => adaptSupplierSpend('nope'), /invalid supplierSpend response/);
});

test('entity rows adapter pins versions and withholds mixed or unexpected rows', () => {
  const rows = [
    { version: 9, company_code: 'S001', document_key: 'D1', line_key: '1', net_document: '10.125', currency_document: 'BHD' },
    { version: 9, company_code: 'S001', document_key: 'D2', line_key: '1', net_document: '-0.125', currency_document: 'BHD' },
  ];
  const ready = adaptEntityRows(rows, {
    service: 'invoiced', source: 'invoiced/Lines', view, expectedVersion: 9,
    idFields: ['company_code', 'document_key', 'line_key'], dateBasis: 'posting-date',
  });
  assert.equal(ready.state, RESULT_STATES.READY);
  assert.equal(ready.version, 9);
  assert.equal(ready.records.length, 2);
  assert.equal(ready.records[0].key, 'S001|D1|1');
  assert.deepEqual(ready.records[0].row, rows[0]);
  assert.deepEqual(ready.scopeTotals, []);

  const mixed = adaptEntityRows([{ version: 9 }, { version: 10 }], { view, expectedVersion: 9 });
  assert.equal(mixed.state, RESULT_STATES.STALE);
  assert.deepEqual(mixed.rows, []);
  assert.deepEqual(mixed.records, []);
  assert.equal(mixed.version, null);

  const pinned = adaptEntityRows([{ version: 10, id: 1 }], { view, expectedVersion: 9 });
  assert.equal(pinned.state, RESULT_STATES.STALE);
  assert.deepEqual(pinned.rows, []);

  const empty = adaptEntityRows([], { view, expectedVersion: 9 });
  assert.equal(empty.state, RESULT_STATES.NO_MATCH);
  assert.equal(empty.version, 9);
  assert.throws(() => adaptEntityRows({ value: [] }), /invalid rows response/);
});

test('readSummary and readEntity use the same-origin URLs, signals and adapt the response', async () => {
  const calls = [];
  const originalFetch = globalThis.fetch;
  const signal = new globalThis.AbortController().signal;
  globalThis.fetch = async (url, options) => {
    calls.push({ url, options });
    if (url.includes('/summary(') && calls.length === 1) return globalThis.Response.json(summary);
    if (url.includes('/Lines?')) return globalThis.Response.json({ value: [{ version: 41, company_code: 'S001' }] });
    return new globalThis.Response(JSON.stringify({ error: { code: 'VersionChanged', message: 'changed' } }), {
      status: 409, headers: { 'content-type': 'application/json' },
    });
  };
  try {
    const adapted = await readSummary('invoiced', view, {
      signal, service: 'invoiced', source: 'invoiced/summary', requested: view.companies, dateBasis: 'posting-date',
    });
    assert.equal(adapted.version, 41);
    assert.equal(calls[0].url, "odata/v4/invoiced/summary(companies='S001%2CS002',date_from=2026-02-01,date_to=2026-02-28)");
    assert.equal(calls[0].options.signal, signal);

    const entity = await readEntity('invoiced', 'Lines', view, {
      signal, expectedVersion: 41, context: { idFields: ['company_code'] },
    });
    assert.equal(entity.state, RESULT_STATES.READY);
    assert.equal(calls[1].url,
      'odata/v4/invoiced/Lines?companies=S001%2CS002&date_from=2026-02-01&date_to=2026-02-28&expected_version=41');
    assert.equal(calls[1].options.signal, signal);

    await assert.rejects(readSummary('invoiced', view), (error) => {
      assert.equal(error.status, 409);
      assert.equal(error.code, 'VersionChanged');
      assert.equal(classifyError(error).state, RESULT_STATES.STALE);
      return true;
    });
  } finally {
    globalThis.fetch = originalFetch;
  }
});
