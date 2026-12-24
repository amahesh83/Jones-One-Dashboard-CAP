// Supplier-class date narrowing and error shape helpers for the Invoiced
// supplier-class panel and the standalone Spend by supplier class report.
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  classifySupplierSpendError,
  normalizeDate,
  safeSupplierErrorMessage,
  supplierSpendUrl,
  supplierWindow,
  supplierWindowError,
  validIsoDate,
} from '../app/dashboard/supplier-spend-window.js';

const FY2025 = { companies: 'IE01', from: '2025-01-01', to: '2025-12-31' };

test('validIsoDate and normalizeDate accept only real calendar dates', () => {
  assert.equal(validIsoDate('2025-12-31'), true);
  assert.equal(validIsoDate('2024-02-29'), true);
  assert.equal(validIsoDate('2025-02-29'), false);
  assert.equal(validIsoDate('2025-13-01'), false);
  assert.equal(validIsoDate('2025-1-1'), false);
  assert.equal(validIsoDate(''), false);
  assert.equal(validIsoDate(null), false);
  assert.equal(normalizeDate('2025-12-01'), '2025-12-01');
  assert.equal(normalizeDate('not-a-date'), '');
});

test('no local narrowing uses the complete global posting-date range directly', () => {
  assert.deepEqual(supplierWindow(FY2025, null), {
    from: '2025-01-01', to: '2025-12-31', narrowed: false, valid: true, globalActive: true, error: '',
  });
  // An already narrow global range (e.g. December 2025) is used as given.
  assert.deepEqual(supplierWindow({ companies: 'IE01', from: '2025-12-01', to: '2025-12-31' }, null), {
    from: '2025-12-01', to: '2025-12-31', narrowed: false, valid: true, globalActive: true, error: '',
  });
  // All posting dates: no date parameters are sent unless narrowed.
  assert.deepEqual(supplierWindow({ companies: 'IE01', from: '', to: '' }, null), {
    from: '', to: '', narrowed: false, valid: true, globalActive: false, error: '',
  });
});

test('a local range narrows inside the global range and never widens it', () => {
  assert.deepEqual(supplierWindow(FY2025, { from: '2025-12-01', to: '2025-12-31' }), {
    from: '2025-12-01', to: '2025-12-31', narrowed: true, valid: true, globalActive: true, error: '',
  });
  assert.deepEqual(supplierWindow(FY2025, { from: '2024-12-01', to: '2026-01-31' }), {
    from: '2025-01-01', to: '2025-12-31', narrowed: true, valid: true, globalActive: true, error: '',
  });
  assert.deepEqual(supplierWindow(FY2025, { from: '2025-12-01', to: '2026-01-31' }), {
    from: '2025-12-01', to: '2025-12-31', narrowed: true, valid: true, globalActive: true, error: '',
  });
  assert.deepEqual(supplierWindow(FY2025, { from: '2024-01-01', to: '2025-01-31' }), {
    from: '2025-01-01', to: '2025-01-31', narrowed: true, valid: true, globalActive: true, error: '',
  });
});

test('a disjoint, reversed or incomplete local range is invalid and never sent', () => {
  const outside = supplierWindow(FY2025, { from: '2024-01-01', to: '2024-12-31' });
  assert.equal(outside.valid, false);
  assert.equal(outside.error, 'outside-global');
  assert.match(supplierWindowError(outside.error, FY2025), /outside the selected posting-date range 1 Jan 2025 to 31 Dec 2025/);
  assert.match(supplierWindowError(outside.error, FY2025), /not widened/);
  assert.equal(supplierWindow(FY2025, { from: '2025-12-31', to: '2025-12-01' }).error, 'reversed');
  assert.equal(supplierWindow(FY2025, { from: '2025-12-01', to: '' }).error, 'missing');
  assert.equal(supplierWindow(FY2025, { from: '2025-02-30', to: '2025-03-01' }).error, 'missing');
});

test('with no global date range a local range is used as chosen', () => {
  assert.deepEqual(supplierWindow({ companies: 'IE01', from: '', to: '' }, { from: '2025-12-01', to: '2025-12-31' }), {
    from: '2025-12-01', to: '2025-12-31', narrowed: true, valid: true, globalActive: false, error: '',
  });
  // A one-sided global range is ignored like dated() does, so the local range is not half-clamped.
  assert.deepEqual(supplierWindow({ companies: 'IE01', from: '2025-06-01', to: '' }, { from: '2025-12-01', to: '2025-12-31' }), {
    from: '2025-12-01', to: '2025-12-31', narrowed: true, valid: true, globalActive: false, error: '',
  });
});

test('supplierSpendUrl uses only the authorised contract and exact window', () => {
  const url = supplierSpendUrl('IE01', supplierWindow(FY2025, { from: '2025-12-01', to: '2025-12-31' }), 7);
  assert.equal(url,
    "odata/v4/invoiced/supplierSpend(companies='IE01',date_from=2025-12-01,date_to=2025-12-31,expected_version=7)");
  const params = [...url.matchAll(/(\w+)=/g)].map((match) => match[1]);
  assert.deepEqual(params, ['companies', 'date_from', 'date_to', 'expected_version']);
  assert.equal(supplierSpendUrl('IE01,AE01', supplierWindow(FY2025, null), 12),
    "odata/v4/invoiced/supplierSpend(companies='IE01%2CAE01',date_from=2025-01-01,date_to=2025-12-31,expected_version=12)");
  const allDates = supplierSpendUrl('IE01', supplierWindow({ companies: 'IE01', from: '', to: '' }, null), 3);
  assert.equal(allDates, "odata/v4/invoiced/supplierSpend(companies='IE01',expected_version=3)");
});

test('classifySupplierSpendError handles current and nested error shapes distinctly', () => {
  assert.equal(classifySupplierSpendError({ status: 422, code: 'TooManyRows' }).kind, 'too-many-rows');
  assert.equal(classifySupplierSpendError({ statusCode: 422 }).kind, 'too-many-rows');
  assert.equal(classifySupplierSpendError({ code: 'TooManyRows' }).kind, 'too-many-rows');
  assert.equal(classifySupplierSpendError({ response: { status: 422 }, body: { error: { code: 'TooManyRows' } } }).kind, 'too-many-rows');
  assert.equal(classifySupplierSpendError({ status: 424, code: 'SourceNotPublished' }).kind, 'unpublished');
  assert.equal(classifySupplierSpendError({ statusCode: 424 }).kind, 'unpublished');
  assert.equal(classifySupplierSpendError({ status: 409, code: 'VersionChanged' }).kind, 'version-changed');
  assert.equal(classifySupplierSpendError({ status: 409 }).kind, 'version-changed');
  assert.equal(classifySupplierSpendError({ status: 403 }).status, 403);
  assert.equal(classifySupplierSpendError({ status: 403 }).kind, 'error');
  assert.equal(classifySupplierSpendError({ status: 503, code: 'Unavailable', message: 'Service temporarily unavailable' }).kind, 'error');
  assert.equal(classifySupplierSpendError(new Error('Request failed (500)')).kind, 'error');
});

test('safeSupplierErrorMessage avoids raw JSON, HTML or oversized error text', () => {
  assert.equal(safeSupplierErrorMessage({ message: 'Service temporarily unavailable' }), 'Service temporarily unavailable');
  assert.equal(safeSupplierErrorMessage({ message: '{"error":{"code":"TooManyRows"}}' }), 'The service could not complete this request.');
  assert.equal(safeSupplierErrorMessage({ message: '<html><body>Error</body></html>' }), 'The service could not complete this request.');
  assert.equal(safeSupplierErrorMessage({ message: 'x'.repeat(201) }), 'The service could not complete this request.');
  assert.equal(safeSupplierErrorMessage({ body: { error: { message: 'Concise body message' } } }), 'Concise body message');
  assert.equal(safeSupplierErrorMessage(null), 'The service could not complete this request.');
});
