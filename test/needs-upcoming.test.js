// UXF-08 wording guards for the Action centre, Upcoming destinations and the EUR view notes.
// Reads source text only (these modules render JSX) and checks the stale claims are gone while
// genuine limitations (forecast margin, reports without Group EUR, full PO detail) stay explicit.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const read = (relative) => readFileSync(new URL(`../${relative}`, import.meta.url), 'utf8');

test('Action centre names the draft Project margin report and keeps forecast margin unavailable', () => {
  const source = read('app/dashboard/needs.jsx');
  assert.doesNotMatch(source, /no project margin report is registered/i);
  assert.doesNotMatch(source, /no project margin report is registered or published yet/i);
  assert.doesNotMatch(source, /Project forecast and margin measures are not published/i);
  assert.match(source, /draft Project margin report is registered/i);
  assert.match(source, /Project forecast margin is not published/i);
  assert.match(source, /Project margin \(draft\)/);
  assert.match(source, /id: 'projects-margin'[\s\S]{0,300}reportId: null/);
});

test('Upcoming destinations no longer list the pending EUR conversion or line-level amounts as missing', () => {
  const source = read('app/dashboard/upcoming.jsx');
  assert.doesNotMatch(source, /The approved exchange-rate evidence and group conversion service are still pending/i);
  assert.doesNotMatch(source, /The line-level amounts needed to explain the grouped report are not available yet/i);
  assert.match(source, /EUR group view on every report/);
  assert.match(source, /Group EUR is available on the reports that have an EUR view/);
  assert.match(source, /Recoverable money and Invoiced by company/);
  assert.match(source, /full purchase-order item list with description, quantity and unit of measure is not available yet/);
  assert.match(source, /Document assignments, delivery dates and receipt\/invoice history actions are not wired/);
  assert.match(source, /A draft is under Project margin \(draft\)/);
});

test('EUR view notes say the module is used, not switched off', () => {
  const source = read('app/dashboard/eur-view.js');
  assert.doesNotMatch(source, /No screen uses it yet|stays switched off/);
  assert.match(source, /shared EUR parts, the report pages and the area dashboards/);
});
