// Pure model tests for the Administration Centre home landing (#/admin).
import assert from 'node:assert/strict';
import test from 'node:test';
import { parseHash } from '../app/dashboard/router.js';
import { entryFor } from '../app/dashboard/registry.js';
import {
  ADMIN_HOME_CARDS,
  adminHomeCards,
  adminHomeSearchPlaceholder,
  normalizeAdminSearch,
  searchAdminHome,
  stepSearchIndex,
} from '../app/dashboard/admin-home.js';

const ADMIN = ['DASH_Viewer', 'DASH_Analyst', 'DASH_Technical', 'DASH_Admin'];
const TECHNICAL = ['DASH_Viewer', 'DASH_Analyst', 'DASH_Technical'];
const VIEWER = ['DASH_Viewer'];

test('the six approved cards are in order with one task and one real action or honest unavailable state', () => {
  assert.deepEqual(ADMIN_HOME_CARDS.map((card) => card.title), [
    'Report rules',
    'Data & coverage',
    'People & access',
    'Changes to review',
    'History & recovery',
    'Display & defaults',
  ]);
  const ids = ADMIN_HOME_CARDS.map((card) => card.id);
  assert.equal(new Set(ids).size, 6);
  for (const card of ADMIN_HOME_CARDS) {
    assert.ok(card.task.length > 10, `${card.id}: task copy`);
    assert.ok(card.subsections.length > 0, `${card.id}: subsections`);
    assert.ok(['available', 'unavailable'].includes(card.availability), `${card.id}: availability`);
    if (card.availability === 'unavailable') {
      assert.equal(card.action, null, `${card.id}: no dead link/button`);
      assert.ok(card.note.length > 10, `${card.id}: honest note`);
      assert.ok(card.unavailableDetail.length > 10, `${card.id}: unavailable reason`);
    } else {
      assert.ok(card.action, `${card.id}: action`);
      assert.match(card.action.href, /^#\//, `${card.id}: hash href`);
      assert.ok(card.action.label.length > 0, `${card.id}: action label`);
      if (card.note !== undefined) assert.ok(card.note.length > 10, `${card.id}: honest note`);
    }
  }
});

test('Report rules points to the catalogue with a separate Admin Settings shortcut', () => {
  const card = ADMIN_HOME_CARDS.find((entry) => entry.id === 'report-rules');
  assert.equal(card.title, 'Report rules');
  assert.equal(card.action.label, 'Find a rule');
  assert.equal(card.action.href, '#/admin/admin-rules');
  assert.equal(card.secondaryAction.label, 'Admin Settings');
  assert.equal(card.secondaryAction.href, '#/admin/admin-settings');
  assert.equal(card.note, undefined, 'no obsolete catalogue-not-available note');
  for (const query of ['rules', 'report rules', 'settings', 'ageing']) {
    const result = searchAdminHome(query, ADMIN).find((entry) => entry.id === 'report-rules');
    assert.ok(result, `${query}: Report rules result`);
    assert.equal(result.href, '#/admin/admin-rules', `${query}: destination`);
    assert.equal(result.actionLabel, 'Find a rule', `${query}: action label`);
    assert.equal(result.secondaryHref, '#/admin/admin-settings', `${query}: settings shortcut`);
    assert.equal(result.secondaryLabel, 'Admin Settings', `${query}: settings label`);
    assert.equal(result.note, null, `${query}: no obsolete note`);
  }
});

test('search placeholder is role-appropriate and never leaks to unauthorized roles', () => {
  assert.equal(adminHomeSearchPlaceholder(ADMIN), 'Try access, ageing or a rule name');
  assert.equal(adminHomeSearchPlaceholder(TECHNICAL), 'Try feeds or run history');
  assert.equal(adminHomeSearchPlaceholder(['DASH_Admin']), 'Try access, ageing or a rule name');
  assert.equal(adminHomeSearchPlaceholder(['DASH_Technical']), 'Try feeds or run history');
  assert.equal(adminHomeSearchPlaceholder(['DASH_Admin', 'DASH_Technical']), 'Try access, ageing or a rule name');
  for (const roles of [VIEWER, ['DASH_Analyst'], [], null, undefined, 'DASH_Admin']) {
    assert.equal(adminHomeSearchPlaceholder(roles), '', JSON.stringify(roles));
  }
});

test('available cards point at the existing admin/settings destinations only', () => {
  const expected = {
    'report-rules': '#/admin/admin-rules',
    'data-coverage': '#/admin/data-feeds',
    'people-access': '#/admin/users-access',
    'history-recovery': '#/admin/snapshots',
    'display-defaults': '#/settings/appearance',
  };
  for (const card of ADMIN_HOME_CARDS) {
    const href = card.action?.href ?? null;
    assert.equal(href, expected[card.id] ?? null, card.id);
  }
  for (const card of ADMIN_HOME_CARDS.filter((entry) => entry.action)) {
    const route = parseHash(card.action.href);
    if (route.name === 'admin') {
      assert.ok(entryFor(route.id), `${card.id}: admin page ${route.id} is registered`);
      assert.ok(card.action.href.startsWith('#/admin/'), card.id);
    } else {
      assert.deepEqual(route, { name: 'settings', section: 'appearance' }, card.id);
    }
  }
});

test('role filtering hides unauthorized cards without leaking restricted names', () => {
  assert.deepEqual(adminHomeCards(ADMIN).map((card) => card.id), ADMIN_HOME_CARDS.map((card) => card.id));
  assert.deepEqual(adminHomeCards(TECHNICAL).map((card) => card.id), ['data-coverage']);
  for (const roles of [VIEWER, ['DASH_Viewer', 'DASH_Analyst'], [], null, undefined, 'DASH_Admin']) {
    assert.deepEqual(adminHomeCards(roles), [], JSON.stringify(roles));
  }
  const technicalCards = adminHomeCards(TECHNICAL);
  const serialized = JSON.stringify(technicalCards);
  for (const restricted of ['Report rules', 'People & access', 'Changes to review', 'History & recovery', 'Display & defaults']) {
    assert.ok(!serialized.includes(restricted), `technical cards do not mention ${restricted}`);
  }
});

test('search matches cards and subsections with live authorized results', () => {
  const byTitle = (query) => searchAdminHome(query, ADMIN).map((result) => result.title);
  assert.deepEqual(byTitle('company coverage'), ['Data & coverage']);
  assert.deepEqual(byTitle('validation issues'), ['Data & coverage']);
  const validation = searchAdminHome('validation issues', ADMIN)[0];
  assert.deepEqual(validation.matchedSubsections, ['Validation issues']);
  assert.equal(validation.href, '#/admin/data-feeds');

  assert.deepEqual(byTitle('company access'), ['People & access']);
  assert.deepEqual(byTitle('shared definitions'), ['Report rules']);
  assert.deepEqual(byTitle('my numbers'), ['Display & defaults']);
  assert.deepEqual(byTitle('restore plan'), ['History & recovery']);
  assert.deepEqual(byTitle('drafts'), ['Changes to review']);
  const changes = searchAdminHome('drafts', ADMIN)[0];
  assert.equal(changes.href, null);
  assert.equal(changes.availability, 'unavailable');
  assert.deepEqual(byTitle('zzzz-no-such-task'), []);
  assert.deepEqual(searchAdminHome('', ADMIN), []);
  assert.deepEqual(searchAdminHome('   ', ADMIN), []);
});

test('approved synonyms return the same authorized sections', () => {
  const sameResults = (left, right) => {
    assert.deepEqual(
      searchAdminHome(left, ADMIN).map((result) => result.id),
      searchAdminHome(right, ADMIN).map((result) => result.id),
      `${left} / ${right}`,
    );
  };
  sameResults('overdue', 'late');
  sameResults('ap', 'payable');
  sameResults('supplier', 'vendor');
  sameResults('po', 'order');
  sameResults('ageing', 'aging');
  sameResults('fx', 'currency');
  sameResults('display', 'decimals');
  sameResults('recovery', 'undo');

  assert.ok(searchAdminHome('overdue', ADMIN).some((result) => result.id === 'report-rules'));
  assert.ok(searchAdminHome('payable', ADMIN).some((result) => result.id === 'report-rules'));
  assert.ok(searchAdminHome('vendor', ADMIN).some((result) => result.id === 'report-rules'));
  assert.ok(searchAdminHome('order', ADMIN).some((result) => result.id === 'report-rules'));
  assert.ok(searchAdminHome('aging', ADMIN).some((result) => result.id === 'report-rules'));
  assert.ok(searchAdminHome('currency', ADMIN).some((result) => result.id === 'report-rules'));
  assert.ok(searchAdminHome('currency', ADMIN).some((result) => result.id === 'display-defaults'));
  assert.ok(searchAdminHome('decimals', ADMIN).some((result) => result.id === 'display-defaults'));
  assert.ok(searchAdminHome('undo', ADMIN).some((result) => result.id === 'history-recovery'));
  // Two-letter AP must not match "snapshots" or any other unrelated token.
  assert.deepEqual(searchAdminHome('ap', ADMIN).map((result) => result.id), ['report-rules']);
  assert.deepEqual(searchAdminHome('po', ADMIN).map((result) => result.id), ['report-rules']);
  assert.deepEqual(searchAdminHome('fx', ADMIN).map((result) => result.id), ['report-rules', 'display-defaults']);
});

test('search never reveals restricted cards or names to a technical user', () => {
  const queries = ['snapshots', 'users', 'access', 'changes', 'drafts', 'approval', 'preferences', 'decimals', 'undo', 'rules', 'report rules', 'people'];
  for (const query of queries) {
    const results = searchAdminHome(query, TECHNICAL);
    for (const result of results) {
      assert.equal(result.id, 'data-coverage', `${query}: only authorized card`);
      assert.equal(result.href, '#/admin/data-feeds', query);
    }
    const serialized = JSON.stringify(results);
    for (const restricted of ['Report rules', 'People & access', 'Changes to review', 'History & recovery', 'Display & defaults', 'Snapshots', 'Users & Access', 'Admin Settings']) {
      assert.ok(!serialized.includes(restricted), `${query}: must not leak ${restricted}`);
    }
  }
  assert.deepEqual(searchAdminHome('snapshots', TECHNICAL), []);
  assert.deepEqual(searchAdminHome('drafts', TECHNICAL), []);
  assert.deepEqual(searchAdminHome('preferences', TECHNICAL), []);
  assert.ok(searchAdminHome('data feeds', TECHNICAL).some((result) => result.id === 'data-coverage'));
  for (const roles of [VIEWER, [], null, undefined]) {
    assert.deepEqual(searchAdminHome('data feeds', roles), []);
  }
});

test('search normalization and keyboard result stepping are predictable', () => {
  assert.equal(normalizeAdminSearch('  Finance & Payables  '), 'finance payables');
  assert.equal(normalizeAdminSearch('AGÉING'), 'ageing');
  assert.equal(normalizeAdminSearch(undefined), '');

  assert.equal(stepSearchIndex(-1, 'ArrowDown', 3), 0);
  assert.equal(stepSearchIndex(0, 'ArrowDown', 3), 1);
  assert.equal(stepSearchIndex(2, 'ArrowDown', 3), 2, 'does not wrap past the end');
  assert.equal(stepSearchIndex(-1, 'ArrowUp', 3), 2);
  assert.equal(stepSearchIndex(0, 'ArrowUp', 3), 0);
  assert.equal(stepSearchIndex(1, 'Home', 3), 0);
  assert.equal(stepSearchIndex(1, 'End', 3), 2);
  assert.equal(stepSearchIndex(0, 'ArrowDown', 0), -1);
  assert.equal(stepSearchIndex(5, 'ArrowDown', 3), 0, 'an out-of-range index resets');
});
