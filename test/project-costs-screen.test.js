// What the draft project margin screen says, apart from its figures. All values are made up.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  COMMITMENT_NAME, DRAFT_NOTE, GROUP_NOTE, LINES_TITLE, commitmentNote, groupTitle, groupsNote, hiddenText, leftOutNotes,
  partNote, percentText, periodNames,
} from '../app/dashboard/pages/project-costs/logic.js';

const page = readFileSync(new URL('../app/dashboard/pages/project-costs/index.jsx', import.meta.url), 'utf8');

test('the screen says it is a draft and not consolidated, and names both periods and the commitment', () => {
  assert.match(DRAFT_NOTE, /^Draft: /);
  assert.equal(GROUP_NOTE, 'Not a consolidated margin: sales and costs between group companies are included.');
  assert.deepEqual(periodNames('2025'), { toEnd: 'Project to end of 2025', year: 'Fiscal year 2025' });
  assert.equal(COMMITMENT_NAME, 'Project commitment');
  assert.equal(LINES_TITLE('2025'), 'Order lines dated 2025 for this WBS element');
  assert.match(page, /\{DRAFT_NOTE\} \{GROUP_NOTE\}/);
});

test('a project without revenue says so instead of showing a percentage', () => {
  assert.equal(percentText(null, '0.00', 'in 2025'), 'No revenue in 2025');
  assert.equal(percentText(null, '-5.00', 'in 2025'), '—', 'revenue below zero has no percentage');
  assert.equal(percentText('0.0', '5.00', 'in 2025'), '0.0%');
});

test('commitment is labelled by its last year, and what is left out is said', () => {
  assert.match(commitmentNote('2025'), /dated up to 2025.*Later years are not read/);
  assert.equal(partNote('C1'), 'These are company C1’s part of the project. Elements of another company are not in them.');
  assert.deepEqual(leftOutNotes({ unplaced_elements: 0, unmatched_rows: 0, other_postings: [] }), []);
  const notes = leftOutNotes({ unplaced_elements: 1, unmatched_rows: 2, other_postings: [{ company_code: 'C1', postings: 1, amount: '3.00' }] });
  assert.deepEqual(notes.map((note) => note.key), ['unplaced', 'unmatched', 'other-C1']);
  assert.match(notes[0].text, /^1 WBS element has no company/);
  assert.deepEqual([notes[2].company, notes[2].amount], ['C1', '3.00']);
});

test('cost groups and lines of other companies are told plainly', () => {
  assert.equal(groupsNote('READY'), '');
  for (const state of ['NOT_SET', 'NOT_FOUND', 'AMBIGUOUS']) assert.match(groupsNote(state), /without groups/);
  assert.equal(groupTitle({ group_code: '', group_name: null }), 'No group');
  assert.equal(groupTitle({ group_code: 'SEVERAL', group_name: 'A + B' }), 'In more than one group, counted once here: A + B');
  assert.deepEqual([hiddenText(0), hiddenText(1), hiddenText(3)], ['', '1 line in companies you can’t see.', '3 lines in companies you can’t see.']);
});

test('requisitions and orders are two figures on the screen, never one sum', () => {
  assert.ok(!page.includes('commitment_year'));
  assert.match(page, /'requisition', 'purchase_order'/);
});

test('the screen adds up, rounds and converts nothing', () => {
  assert.ok(!/parseFloat|Number\(|toFixed|\.reduce\(/.test(page));
});
