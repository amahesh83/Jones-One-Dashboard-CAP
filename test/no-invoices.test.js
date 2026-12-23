// AUD-18: only the server's list says a company has no invoices.
import assert from 'node:assert/strict';
import test from 'node:test';
import { noInvoicesText, quietCodes } from '../app/dashboard/no-invoices.js';
import { errorFromResponse } from '../app/dashboard/request-guard.js';
import { sanitizeServiceError } from '../app/dashboard/service-state.js';

test('only listed companies are said to have no invoices', () => {
  assert.deepEqual(quietCodes({ no_activity: ['B', 'C'] }, ['A', 'B']), ['B']);
  assert.deepEqual(quietCodes({ noActivity: ['A'] }, ['A', 'B']), ['A']);
  assert.deepEqual(quietCodes({}, ['A']), []);
  assert.deepEqual(quietCodes(undefined, ['A']), []);
});

test('the year comes from the figures and is never assumed', () => {
  assert.equal(noInvoicesText(['2025-01-02', '2025-12-31']), 'No invoices in FY2025');
  assert.equal(noInvoicesText(['2025', '2025']), 'No invoices in FY2025');
  assert.equal(noInvoicesText(['2025-01-02', '2026-03-01']), 'No invoices in the published data');
  assert.equal(noInvoicesText([null, undefined]), 'No invoices in the published data');
});

test('the list on a "not published" refusal reaches the screen, and only when sent', async () => {
  const refusal = (extra) => new globalThis.Response(JSON.stringify({ error: { code: 'SourceNotPublished', message: 'Synthetic', ...extra } }), {
    status: 424, headers: { 'content-type': 'application/json' },
  });
  const listed = sanitizeServiceError(await errorFromResponse(refusal({ '@jod.no_activity': ['A'] })));
  assert.deepEqual(quietCodes(listed, ['A', 'B']), ['A']);
  const bare = sanitizeServiceError(await errorFromResponse(refusal({})));
  assert.deepEqual(quietCodes(bare, ['A', 'B']), []);
});
