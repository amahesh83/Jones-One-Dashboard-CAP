// AUD-52: one date format on the screens.
import assert from 'node:assert/strict';
import test from 'node:test';
import { dated } from '../app/dashboard/date-format.js';

test('a date and a moment are each written one way, in UTC', () => {
  assert.equal(dated('2026-12-23'), '23 Dec 2026');
  assert.equal(dated('2026-09-01'), '1 Sep 2026');
  assert.equal(dated('2026-12-23T13:35:00.000Z'), '23 Dec 2026, 13:35 UTC');
  assert.equal(dated('2026-12-23T13:35:59.1234567Z'), '23 Dec 2026, 13:35 UTC');
  assert.equal(dated('2026-12-23T13:35Z'), '23 Dec 2026, 13:35 UTC');
  // Another offset is the same moment, so it can fall on another UTC day.
  assert.equal(dated('2026-01-01T00:30:00+01:00'), '31 Dec 2025, 23:30 UTC');
});

test('a value that is not a date is shown as it came, never guessed', () => {
  for (const value of ['', 'not yet', 'Not available', '2026-13-01', '2026-02-30', '2026-12-23 13:35:00', '2026-12-23T13:35:00', '2026-12', 20261223, null, undefined]) {
    assert.equal(dated(value), value);
  }
});
