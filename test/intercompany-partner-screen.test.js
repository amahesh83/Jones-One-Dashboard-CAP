// The words of the group partner list panel. Every number and name here is made up.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { partnerSummary } from '../app/dashboard/pages/admin-settings/partner-list.js';

test('the summary counts the three states and names the latest change', () => {
  assert.equal(partnerSummary([]), 'No list yet. The report then goes by the SAP signs alone. Upload a list before a load.');
  const rows = [
    { state: 'CONFIRMED', changed_at: '2026-02-03T10:00:00Z', changed_by: 'later-admin' },
    { state: 'OUTSIDE', changed_at: '2026-01-02T10:00:00Z', changed_by: 'earlier-admin' },
    { state: 'PROPOSED', changed_at: '2026-01-02T10:00:00Z', changed_by: 'earlier-admin' },
    { state: 'PROPOSED', changed_at: '2026-01-02T10:00:00Z', changed_by: 'earlier-admin' },
  ];
  assert.match(partnerSummary(rows),
    /^4 numbers: 1 confirmed, 2 proposed, 1 outside the group\. Last changed .*2026.* by later-admin\.$/);
  assert.match(partnerSummary([rows[1]]), /^1 number: 0 confirmed, 0 proposed, 1 outside the group\./);
});
