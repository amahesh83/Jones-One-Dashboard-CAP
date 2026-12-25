// AUD-52: one date format on the screens. Clock times are the reader's own; plain dates never move.
import assert from 'node:assert/strict';
import test from 'node:test';
import { dated, datedText, listed, listText } from '../app/dashboard/date-format.js';

// Node reads TZ again each time it is set.
function inZone(zone, check) {
  const before = process.env.TZ;
  process.env.TZ = zone;
  try { check(); } finally {
    if (before === undefined) delete process.env.TZ; else process.env.TZ = before;
  }
}

test('a moment is written in local time: Ireland, in winter and in summer', () => {
  inZone('Europe/Dublin', () => {
    assert.equal(dated('2026-12-23T13:35:00.000Z'), '23 Dec 2026, 13:35');
    assert.equal(dated('2026-07-23T13:35:00.000Z'), '23 Jul 2026, 14:35');
    assert.equal(dated('2026-12-23T13:35:59.1234567Z'), '23 Dec 2026, 13:35');
    assert.equal(dated('2026-07-31T23:30Z'), '1 Aug 2026, 00:30');
  });
});

test('a moment is written in local time: New York', () => {
  inZone('America/New_York', () => {
    assert.equal(dated('2026-12-23T13:35:00.000Z'), '23 Dec 2026, 08:35');
    assert.equal(dated('2026-01-01T00:30:00+01:00'), '31 Dec 2025, 18:30');
  });
});

test('a plain date is the same day in every time zone', () => {
  for (const zone of ['Europe/Dublin', 'America/New_York', 'Pacific/Kiritimati', 'Pacific/Pago_Pago']) {
    inZone(zone, () => {
      assert.equal(dated('2026-12-23'), '23 Dec 2026', zone);
      assert.equal(dated('2026-01-01'), '1 Jan 2026', zone);
      assert.equal(dated('2026-09-30'), '30 Sep 2026', zone);
    });
  }
});

test('a value that is not a date is shown as it came, never guessed', () => {
  for (const value of ['', 'not yet', 'Not available', '2026-13-01', '2026-02-30', '2026-12-23 13:35:00', '2026-12-23T13:35:00', '2026-12', 20261223, null, undefined]) {
    assert.equal(dated(value), value);
  }
});

test('every date and moment inside a sentence is written the same way, and nothing else moves', () => {
  for (const zone of ['Europe/Dublin', 'Pacific/Pago_Pago']) {
    inZone(zone, () => assert.equal(datedText('Posting date · 2026-01-01 to 2026-12-31 inclusive'), 'Posting date · 1 Jan 2026 to 31 Dec 2026 inclusive', zone));
  }
  inZone('Europe/Dublin', () => assert.equal(datedText('Loaded 2026-07-23T13:35:00Z. Version 8.'), 'Loaded 23 Jul 2026, 14:35. Version 8.'));
  for (const value of ['export_2026-01-01.csv', 'run-2026-01-01-a', 'date_from=2026-01-01Z9', '2026-02-30 is not a day', 'no date here']) {
    assert.equal(datedText(value), value);
  }
  for (const value of [null, undefined, 7]) assert.equal(datedText(value), value);
  // AUD-52: a month on its own is written as a month; a month inside other words is left alone.
  assert.equal(datedText('2026-01'), 'Jan 2026');
  assert.equal(datedText('2026-12'), 'Dec 2026');
  for (const value of ['2026-13', '2026-00', 'run 2026-01', '2026-01-x']) assert.equal(datedText(value), value);
});

// AUD-53: the server sends some lists written as text.
test('a list written as text is shown as a list', () => {
  assert.equal(listText('["PO"]'), 'PO');
  assert.equal(listText('["end-of-job","retention"]'), 'end-of-job, retention');
  assert.equal(listText('PO,SCHEDULING_AGREEMENT'), 'PO, SCHEDULING_AGREEMENT');
  assert.deepEqual(listed('OPEN'), ['OPEN']);
  for (const value of ['', '[]', null, undefined]) assert.equal(listText(value), 'Not returned');
});
