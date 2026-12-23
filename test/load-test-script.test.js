// The stop rule of the load test (AUD-24): it has to stop by itself before a deployed app is harmed.
import assert from 'node:assert/strict';
import test from 'node:test';
import { inspectStoredScope } from '../app/dashboard/scope-storage.js';
import { isFailure, isLocal, percentile, readAppStats, SCOPE, stopReason } from '../scripts/load-test.js';

const NOW = 1_000_000;
const answered = (ms, count = 20, at = NOW) => Array.from({ length: count }, () => ({ at, ms }));
const state = (over) => ({ samples: answered(200), failures: [], memoryPercent: 40, restarted: false, ...over });

test('a healthy run goes on', () => assert.equal(stopReason(state(), NOW), null));

test('a failed request, a restart, memory at 80% or slow answers stop it', () => {
  assert.match(stopReason(state({ failures: ['503 /odata/v4/x'] }), NOW), /503/);
  assert.match(stopReason(state({ restarted: true }), NOW), /restarted/);
  assert.match(stopReason(state({ memoryPercent: 80 }), NOW), /80%/);
  assert.match(stopReason(state({ samples: answered(5001) }), NOW), /over 5 s/);
});

test('one slow answer among many, or slowness over a minute old, does not stop it', () => {
  assert.equal(stopReason(state({ samples: [...answered(200, 39), { at: NOW, ms: 9000 }] }), NOW), null);
  assert.equal(stopReason(state({ samples: answered(9000, 20, NOW - 60_001) }), NOW), null);
});

test('not published is an answer; other errors are failures', () => {
  assert.deepEqual([200, 304, 424, 401, 429, 500].map(isFailure), [false, false, false, true, true, true]);
});

test('the slowest 5% begins where the rule says', () => {
  assert.equal(percentile(Array.from({ length: 100 }, (_, index) => index + 1), 95), 95);
  assert.equal(percentile([], 95), 0);
});

test('memory and state are read from cf app', () => {
  const text = [
    '     state     since                  cpu    memory           disk           logging',
    '#0   running   2026-12-23T08:42:11Z   0.4%   221.5M of 512M   310M of 1G     0/s of 16K/s',
    '#1   crashed   2026-12-23T09:00:00Z   0.0%   1.2G of 2G       0 of 1G',
  ].join('\n');
  assert.deepEqual(readAppStats(text), [
    { index: 0, state: 'running', since: '2026-12-23T08:42:11Z', memoryMb: 222, memoryPercent: 43 },
    { index: 1, state: 'crashed', since: '2026-12-23T09:00:00Z', memoryMb: 1229, memoryPercent: 60 },
  ]);
  assert.deepEqual(readAppStats('FAILED\nNot logged in.'), []);
});

test('only a local address counts as local', () => {
  assert.equal(isLocal('http://localhost:4321'), true);
  assert.equal(isLocal('http://127.0.0.1:4321/x'), true);
  assert.equal(isLocal('https://localhost.example.com'), false);
});

test('the company choice the test sets is one the screen accepts', () => {
  const storage = { getItem: (key) => (key === SCOPE[0] ? SCOPE[1] : null) };
  assert.equal(inspectStoredScope(storage).view?.companies, 'all');
});
