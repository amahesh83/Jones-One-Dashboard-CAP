// The words of the account list panel. Every account here is made up.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fileAccounts, listSummary, refusedWords, replacedWords } from '../app/dashboard/pages/admin-settings/account-list.js';

test('the summary counts the states and names the latest change', () => {
  assert.equal(listSummary([]), 'No list yet. Upload it before the report is first built.');
  const rows = [
    { state: 'CONFIRMED', changed_at: '2026-02-03T10:00:00Z', changed_by: 'later-admin' },
    { state: 'PROPOSED', changed_at: '2026-01-02T10:00:00Z', changed_by: 'earlier-admin' },
  ];
  assert.match(listSummary(rows), /^2 accounts: 1 confirmed, 1 proposed\. Last changed .*2026.* by later-admin\.$/);
  assert.match(listSummary([rows[1]]), /^1 account: 0 confirmed, 1 proposed\./);
});

test('a chosen file is counted without its header and blank end', () => {
  assert.equal(fileAccounts('chart,account,nature,direction,state\r\nAA,1,OTHER,,PROPOSED\r\nAA,2,OTHER,,PROPOSED\r\n\r\n'), 2);
  assert.equal(fileAccounts('chart,account,nature,direction,state\n'), 0);
  assert.equal(fileAccounts(''), 0);
});

test('an upload says what changed, and a refusal that nothing did', () => {
  assert.equal(replacedWords({ added: 2, changed: 1, removed: 0 }), 'The list was replaced: 2 added, 1 changed, 0 removed.');
  assert.equal(replacedWords({ added: 0, changed: 0, removed: 0 }), 'The file holds the same list. Nothing changed.');
  assert.equal(refusedWords({ status: 400, message: 'Line 3: the state must be PROPOSED or CONFIRMED' }),
    'Line 3: the state must be PROPOSED or CONFIRMED. Nothing was changed.');
  assert.match(refusedWords({ status: 403 }), /permission.*Nothing was changed/);
  assert.match(refusedWords({ status: 500, message: 'x' }), /Reload the page to see whether the list changed/);
});
