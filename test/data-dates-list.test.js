// AUD-08: every registered report is dated, and a faulty read listener leaves the
// report's own request alone.
import assert from 'node:assert/strict';
import test from 'node:test';
import { AREAS } from '../app/dashboard/areas.js';
import { AREA_MEASURES, PAGE_MEASURES } from '../app/dashboard/data-dates-pages.js';
import { entries } from '../app/dashboard/registry.js';
import { odataFetch, subscribeODataReads } from '../app/dashboard/request-guard.js';

test('the data-dates list names exactly the registered reports', () => {
  const reports = entries.filter((entry) => entry.kind === 'report').map((entry) => entry.id);
  assert.deepEqual(Object.keys(PAGE_MEASURES).sort(), reports.sort());
});

test('every area page that reads figures is dated', () => {
  const reading = AREAS.filter((area) => area.reads?.length).map((area) => area.id);
  assert.deepEqual(Object.keys(AREA_MEASURES).sort(), reading.sort());
});

test('a read listener that throws does not fail the request', async () => {
  const stop = subscribeODataReads(() => { throw new Error('synthetic listener fault'); });
  try {
    const answer = new globalThis.Response('{"version":3}', { headers: { 'content-type': 'application/json' } });
    const response = await odataFetch('odata/v4/paid/summary()', {}, async () => answer, { origin: 'http://localhost', href: 'http://localhost/' });
    assert.deepEqual(await response.json(), { version: 3 });
  } finally {
    stop();
  }
});
