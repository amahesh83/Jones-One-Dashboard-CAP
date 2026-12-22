// Admin Settings UX acceptance (Wave 1 C1): typed controls for the four
// editable settings, read-only quarantine for the three E-1/E-2 settings,
// search, explanations, validation, CSRF save/reset and responsive focus.
// Synthetic settings only; no server/platform files are changed.
import { expect, test } from '@playwright/test';
import axe from 'axe-core';

const ALL_ROLES = ['DASH_Viewer', 'DASH_Analyst', 'DASH_Technical', 'DASH_Admin'];

const FIXTURE = [
  {
    name: 'timing.overdue_tolerance_days', group: 'Delivery timing',
    label: 'Days a delivery may be late before it counts as overdue',
    help: 'A delivery is overdue only when it is later than this many whole days. Equal is not overdue. 0 to 30.',
    value: '5', default_value: '3', is_default: false,
    changed_by: 'synthetic-admin', changed_at: '2026-12-01T09:00:00Z',
  },
  {
    name: 'committed.categories', group: 'Committed', label: 'Order types that count as committed',
    help: 'Purchase orders always make sense here; scheduling agreements can be added.',
    value: '["PO"]', default_value: '["PO"]', is_default: true, changed_by: null, changed_at: null,
  },
  {
    name: 'committed.included_states', group: 'Committed', label: 'Order line states that count as committed',
    help: 'Active lines always count. Blocked and not yet released lines can be added.',
    value: '["ACTIVE"]', default_value: '["ACTIVE"]', is_default: true, changed_by: null, changed_at: null,
  },
  {
    name: 'diagnostics.record_detail_roles', group: 'Diagnostics',
    label: 'Roles that may see record-level run problems and download the run log',
    help: 'App roles (viewer, analyst, technical, admin) allowed to see document-level run problems and download the run log. The admin role includes the super admins, who must also hold the admin role.',
    value: '["technical","admin"]', default_value: '["technical","admin"]', is_default: true,
    changed_by: null, changed_at: null,
  },
  {
    name: 'diagnostics.retention_days', group: 'Diagnostics', label: 'Days to keep run problems and run logs',
    help: 'Run problems and run logs older than this many days are removed by the retention clean-up. 1 to 365.',
    value: '45', default_value: '30', is_default: false,
    changed_by: 'synthetic-admin', changed_at: '2026-12-20T08:00:00Z',
  },
  {
    name: 'snapshots.rollback_steps', group: 'Snapshots',
    label: 'How many earlier versions an admin can go back to',
    help: 'After each new version goes live, an admin can go back this many versions, one at a time. 1 to 5. Versions are never deleted.',
    value: '2', default_value: '2', is_default: true, changed_by: null, changed_at: null,
  },
  {
    name: 'people.show_creator', group: 'People', label: 'Show creator IDs in the People report',
    help: 'When off, creator IDs are hidden from the People service and published report; classification counts stay available. When on, each People group shows its creator ID. Personal-data privacy approval remains an owner step.',
    value: 'false', default_value: 'false', is_default: true, changed_by: null, changed_at: null,
  },
];

function freshRows() {
  return FIXTURE.map((setting) => ({ ...setting }));
}

async function mockMyAccess(page,
  roles = ALL_ROLES) {
  await page.route(/\/odata\/v4\/companies\/myAccess\(\)/, (route) => route.fulfill({
    status: 200, contentType: 'application/json', body: JSON.stringify({ roles }),
  }));
}

async function openAdminSettings(page) {
  await mockMyAccess(page);
  await page.goto('/');
  await expect(page.getByText('Unaudited management information')).toBeVisible();
  await page.getByRole('navigation', { name: 'Primary' }).getByRole('button', { name: 'Admin' }).click();
  await page.getByRole('navigation', { name: 'Admin sections' }).getByRole('button', { name: 'Admin Settings', exact: true }).click();
  return page.getByRole('region', { name: 'Admin Settings catalogue' });
}

async function installSettingsMocks(page, options = {}) {
  const state = {
    rows: freshRows(),
    listCalls: 0,
    tokenCalls: 0,
    setRequests: [],
    resetRequests: [],
    setStatus: options.setStatus ?? 204,
    setError: options.setError ?? 'Synthetic service refusal',
    booleanAsBoolean: options.booleanAsBoolean ?? false,
  };
  await page.route(/\/odata\/v4\/settings\/list\(\)$/, async (route) => {
    state.listCalls += 1;
    await route.fulfill({
      status: 200, contentType: 'application/json',
      body: JSON.stringify({ value: state.rows.map((row) => ({ ...row })) }),
    });
  });
  await page.route(/\/odata\/v4\/settings\/$/, async (route) => {
    state.tokenCalls += 1;
    const headers = await route.request().allHeaders();
    expect(route.request().method()).toBe('GET');
    expect(headers['x-csrf-token']).toBe('Fetch');
    await route.fulfill({
      status: 200, headers: { 'x-csrf-token': 'SYNTHETIC-UX-CSRF-TOKEN' },
      contentType: 'application/json', body: '{}',
    });
  });
  await page.route(/\/odata\/v4\/settings\/set$/, async (route) => {
    const request = route.request();
    const body = request.postDataJSON();
    state.setRequests.push({ headers: await request.allHeaders(), body });
    if (state.setStatus !== 204) {
      await route.fulfill({
        status: state.setStatus, contentType: 'application/json',
        body: JSON.stringify({ error: { message: state.setError } }),
      });
      return;
    }
    state.rows = state.rows.map((row) => {
      if (row.name !== body.name) return row;
      const value = state.booleanAsBoolean && row.name === 'people.show_creator'
        ? body.value === 'true' : body.value;
      return { ...row, value, is_default: false, changed_by: 'synthetic-admin', changed_at: '2026-12-22T10:00:00Z' };
    });
    await route.fulfill({ status: 204, body: '' });
  });
  await page.route(/\/odata\/v4\/settings\/reset$/, async (route) => {
    const request = route.request();
    const body = request.postDataJSON();
    state.resetRequests.push({ headers: await request.allHeaders(), body });
    state.rows = state.rows.map((row) => (row.name === body.name
      ? { ...row, value: row.default_value, is_default: true, changed_by: null, changed_at: null }
      : row));
    await route.fulfill({ status: 204, body: '' });
  });
  return state;
}

function cardFor(panel, name) {
  return panel.locator(`.admin-setting-card[data-setting-name="${name}"]`);
}

test('Admin Settings groups all seven settings, searches live with a count, and clears to a meaningful empty state', async ({ page }) => {
  const state = await installSettingsMocks(page);
  const panel = await openAdminSettings(page);

  await expect(page.getByRole('heading', { name: 'Admin Settings', exact: true, level: 1 })).toBeVisible();
  await expect(panel.getByText('The registered settings catalogue, exactly as the service returns it.', { exact: true })).toBeVisible();
  for (const group of ['Delivery timing', 'Committed', 'Diagnostics', 'Snapshots', 'People']) {
    await expect(panel.getByRole('heading', { name: group, exact: true })).toBeVisible();
  }
  await expect(panel.locator('.admin-setting-card')).toHaveCount(7);
  await expect(panel.locator('.admin-setting-card.is-quarantined')).toHaveCount(3);
  await expect(panel.locator('.admin-setting-card.is-editable')).toHaveCount(4);
  await expect(panel.locator('.admin-setting-c2v.is-editable')).toHaveCount(4);
  await expect(panel.locator('.admin-setting-c2v.is-quarantined')).toHaveCount(3);

  const search = panel.getByRole('searchbox', { name: 'Search settings' });
  const status = panel.locator('.admin-settings-search-status');
  await expect(search).toBeVisible();
  await expect(status).toHaveAttribute('role', 'status');
  await expect(status).toHaveText('Showing all 7 settings.');

  await search.fill('creator');
  await expect(panel.locator('.admin-setting-card')).toHaveCount(1);
  await expect(cardFor(panel, 'people.show_creator')).toBeVisible();
  await expect(status).toHaveText('Showing 1 of 7 settings for “creator”.');
  await expect(panel.getByRole('heading', { name: 'People', exact: true })).toBeVisible();
  await expect(panel.getByRole('heading', { name: 'Diagnostics', exact: true })).toHaveCount(0);

  await search.fill('retention clean-up');
  await expect(panel.locator('.admin-setting-card')).toHaveCount(1);
  await expect(cardFor(panel, 'diagnostics.retention_days')).toBeVisible();

  await search.fill('Committed');
  await expect(panel.locator('.admin-setting-card')).toHaveCount(2);
  await expect(status).toHaveText('Showing 2 of 7 settings for “Committed”.');

  await search.fill('Days a delivery may be late');
  await expect(panel.locator('.admin-setting-card')).toHaveCount(1);
  await expect(cardFor(panel, 'timing.overdue_tolerance_days')).toBeVisible();

  await search.fill('Committed');
  await search.focus();
  await page.keyboard.press('Escape');
  await expect(search).toHaveValue('');
  await expect(panel.locator('.admin-setting-card')).toHaveCount(7);
  await expect(status).toHaveText('Showing all 7 settings.');
  await expect(panel.getByRole('button', { name: 'Clear search', exact: true })).toBeDisabled();

  await search.fill('no-such-setting-xyz');
  await expect(panel.locator('.admin-setting-card')).toHaveCount(0);
  await expect(panel.getByRole('region', { name: 'No matching settings' })).toContainText('No settings match “no-such-setting-xyz”.');
  await expect(status).toHaveText('No settings match “no-such-setting-xyz”.');

  await panel.getByRole('button', { name: 'Clear search', exact: true }).click();
  await expect(search).toHaveValue('');
  await expect(search).toBeFocused();
  await expect(panel.locator('.admin-setting-card')).toHaveCount(7);

  await search.fill('zzzz');
  await panel.getByRole('button', { name: 'Show all 7 settings' }).click();
  await expect(search).toHaveValue('');
  await expect(panel.locator('.admin-setting-card')).toHaveCount(7);

  expect(state.setRequests).toHaveLength(0);
  expect(state.resetRequests).toHaveLength(0);
  expect(state.tokenCalls).toBe(0);
});

test('the three quarantined settings show the exact notice read-only and never send actions', async ({ page }) => {
  const state = await installSettingsMocks(page);
  const panel = await openAdminSettings(page);

  const quarantined = [
    ['timing.overdue_tolerance_days', '5', '3'],
    ['committed.categories', '["PO"]', '["PO"]'],
    ['committed.included_states', '["ACTIVE"]', '["ACTIVE"]'],
  ];
  for (const [name, current, fallback] of quarantined) {
    const card = cardFor(panel, name);
    await expect(card).toHaveClass(/is-quarantined/);
    await expect(card.locator('.admin-setting-quarantine-title')).toHaveText('This setting is not currently applied to reports.');
    await expect(card.locator('.admin-setting-quarantine-reason')).toHaveText('Kept for compatibility. Changing it would not change any report.');
    await expect(card.locator('.admin-setting-quarantine')).toContainText('Read-only');
    await expect(card.locator('.admin-setting-values div').nth(0).locator('dd')).toHaveText(current);
    await expect(card.locator('.admin-setting-values div').nth(1).locator('dd')).toHaveText(fallback);
    await expect(card.locator('.admin-setting-c2v')).toContainText('Read-only');
    await expect(card.getByRole('button', { name: /Save change|Reset to default|Cancel changes/ })).toHaveCount(0);
    await expect(card.locator('input, textarea, select')).toHaveCount(0);
  }
  await expect(panel.getByText('This setting is not currently applied to reports.', { exact: true })).toHaveCount(3);

  const timingCard = cardFor(panel, 'timing.overdue_tolerance_days');
  await expect(timingCard.getByText('synthetic-admin · 2026-12-01T09:00:00Z')).toBeVisible();
  const toggle = timingCard.getByRole('button', { name: 'How this applies' });
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  const explanation = timingCard.getByRole('region', { name: /How this applies: Days a delivery may be late/ });
  await expect(explanation).toBeVisible();
  await expect(explanation).toContainText('No active runtime consumer');
  await expect(explanation).toContainText('Kept for compatibility. Changing it would not change any report.');
  await expect(explanation).toContainText('Never connect this setting to those reports');
  await toggle.click();
  await expect(explanation).toBeHidden();

  expect(state.setRequests).toHaveLength(0);
  expect(state.resetRequests).toHaveLength(0);
  expect(state.tokenCalls).toBe(0);
});

test('editable settings render typed controls, examples and verified timing explanations', async ({ page }) => {
  await installSettingsMocks(page);
  const panel = await openAdminSettings(page);

  // diagnostics.record_detail_roles: checkbox group in canonical order.
  const rolesCard = cardFor(panel, 'diagnostics.record_detail_roles');
  await expect(rolesCard.locator('.admin-setting-timing')).toContainText('Applies on the next diagnostic request');
  const roles = rolesCard.getByRole('group', {
    name: 'New value for Roles that may see record-level run problems and download the run log',
    exact: true,
  });
  const roleLabels = (await roles.locator('label').allTextContents()).map((text) => text.trim());
  expect(roleLabels).toEqual(['viewer', 'analyst', 'technical', 'admin']);
  await expect(roles.getByRole('checkbox', { name: 'technical', exact: true })).toBeChecked();
  await expect(roles.getByRole('checkbox', { name: 'admin', exact: true })).toBeChecked();
  await expect(roles.getByRole('checkbox', { name: 'viewer', exact: true })).not.toBeChecked();
  await expect(roles.getByRole('checkbox', { name: 'analyst', exact: true })).not.toBeChecked();
  await expect(rolesCard).toContainText('2 selected.');
  await expect(rolesCard).toContainText('Adding viewer allows viewers to see document-level run problems');
  await expect(rolesCard).toContainText('At least one role is required');

  // diagnostics.retention_days: integer input with day unit, bounds and examples.
  const retentionCard = cardFor(panel, 'diagnostics.retention_days');
  await expect(retentionCard.locator('.admin-setting-timing')).toContainText('Applies on the next retention sweep');
  await expect(retentionCard.getByText('synthetic-admin · 2026-12-20T08:00:00Z')).toBeVisible();
  await expect(retentionCard.locator('.admin-setting-values div').nth(0).locator('dd')).toHaveText('45');
  await expect(retentionCard.locator('.admin-setting-values div').nth(1).locator('dd')).toHaveText('30');
  const retention = retentionCard.getByRole('spinbutton', {
    name: 'New value for Days to keep run problems and run logs', exact: true,
  });
  await expect(retention).toHaveValue('45');
  await expect(retention).toHaveAttribute('min', '1');
  await expect(retention).toHaveAttribute('max', '365');
  await expect(retention).toHaveAttribute('step', '1');
  await expect(retentionCard).toContainText('Allowed range: 1 to 365 days inclusive.');
  await expect(retentionCard).toContainText('Enter a whole number of days from 1 to 365 inclusive');
  await expect(retentionCard.getByText('days', { exact: true })).toBeVisible();

  // snapshots.rollback_steps: integer input with version unit and bounds.
  const rollbackCard = cardFor(panel, 'snapshots.rollback_steps');
  await expect(rollbackCard.locator('.admin-setting-timing')).toContainText('Applies to the next snapshot overview and rollback choices; versions are never deleted');
  const rollback = rollbackCard.getByRole('spinbutton', {
    name: 'New value for How many earlier versions an admin can go back to', exact: true,
  });
  await expect(rollback).toHaveValue('2');
  await expect(rollback).toHaveAttribute('min', '1');
  await expect(rollback).toHaveAttribute('max', '5');
  await expect(rollbackCard).toContainText('Allowed range: 1 to 5 versions inclusive.');
  await expect(rollbackCard).toContainText('separate from future business-rule policy rollback');

  // people.show_creator: Yes/No radios, default No, privacy note.
  const peopleCard = cardFor(panel, 'people.show_creator');
  await expect(peopleCard.locator('.admin-setting-timing')).toContainText('Off hides creator IDs on the next read; on needs a new People publication');
  const booleanGroup = peopleCard.getByRole('group', {
    name: 'New value for Show creator IDs in the People report', exact: true,
  });
  const yes = booleanGroup.getByRole('radio', { name: 'Yes', exact: true });
  const no = booleanGroup.getByRole('radio', { name: 'No', exact: true });
  await expect(no).toBeChecked();
  await expect(yes).not.toBeChecked();
  await expect(peopleCard.locator('.admin-setting-privacy-note')).toContainText('Privacy D7/DPIA approval remains mandatory');
  await expect(peopleCard).toContainText('Default is No.');

  // Accessible disclosure: keyboard Enter opens and closes each explanation.
  const rolesToggle = rolesCard.getByRole('button', { name: 'How this applies' });
  await expect(rolesToggle).toHaveAttribute('aria-expanded', 'false');
  await rolesToggle.focus();
  await page.keyboard.press('Enter');
  await expect(rolesToggle).toHaveAttribute('aria-expanded', 'true');
  const rolesExplanation = rolesCard.getByRole('region', { name: /How this applies: Roles that may see/ });
  await expect(rolesExplanation).toBeVisible();
  await expect(rolesExplanation).toContainText('next diagnostic request');
  await expect(rolesExplanation).toContainText('srv/admin-diagnostics.ts');
  await page.keyboard.press('Enter');
  await expect(rolesToggle).toHaveAttribute('aria-expanded', 'false');
  await expect(rolesExplanation).toBeHidden();

  for (const [name, expectedText] of [
    ['diagnostics.retention_days', 'next retention sweep'],
    ['snapshots.rollback_steps', 'versions are never deleted'],
    ['people.show_creator', 'new People publication'],
  ]) {
    const card = cardFor(panel, name);
    const toggle = card.getByRole('button', { name: 'How this applies' });
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    const explanation = card.getByRole('region', { name: /How this applies:/ });
    await expect(explanation).toBeVisible();
    await expect(explanation).toContainText(expectedText);
    if (name === 'people.show_creator') {
      await expect(explanation).toContainText('D7/DPIA');
      await expect(explanation).toContainText('off hides creator IDs on the next People read');
    }
    if (name === 'diagnostics.retention_days') {
      await expect(explanation).toContainText('re-reads this setting on every sweep');
      await expect(explanation).toContainText('srv/diagnostics-retention.ts');
    }
    if (name === 'snapshots.rollback_steps') {
      await expect(explanation).toContainText('never triggers a rollback');
      await expect(explanation).toContainText('srv/admin-snapshots.ts');
    }
    await toggle.click();
    await expect(explanation).toBeHidden();
  }
});

test('invalid drafts block requests with field errors; valid saves send CSRF JSON and refresh', async ({ page }) => {
  const state = await installSettingsMocks(page);
  const panel = await openAdminSettings(page);

  // Empty role list blocks the save and links the error summary to the field.
  const rolesCard = cardFor(panel, 'diagnostics.record_detail_roles');
  await rolesCard.getByRole('checkbox', { name: 'technical', exact: true }).uncheck();
  await rolesCard.getByRole('checkbox', { name: 'admin', exact: true }).uncheck();
  const saveRoles = rolesCard.getByRole('button', {
    name: 'Save change — Roles that may see record-level run problems and download the run log', exact: true,
  });
  await saveRoles.click();
  const rolesAlert = rolesCard.getByRole('alert');
  await expect(rolesAlert).toHaveText('Record-detail roles must be a non-empty list of words');
  await expect(rolesCard.locator('.admin-setting-field-error')).toHaveText('Record-detail roles must be a non-empty list of words');
  const errorLink = rolesAlert.getByRole('link');
  await expect(errorLink).toContainText('Record-detail roles must be a non-empty list of words');
  await errorLink.click();
  await expect(rolesCard.getByRole('checkbox', { name: 'viewer', exact: true })).toBeFocused();
  expect(state.setRequests).toHaveLength(0);
  await rolesCard.getByRole('button', {
    name: 'Cancel changes — Roles that may see record-level run problems and download the run log', exact: true,
  }).click();
  await expect(rolesCard.getByRole('checkbox', { name: 'technical', exact: true })).toBeChecked();
  await expect(rolesCard.getByRole('checkbox', { name: 'admin', exact: true })).toBeChecked();
  await expect(rolesAlert).toHaveCount(0);

  // Out-of-range and non-integer retention values block without sending.
  const retentionCard = cardFor(panel, 'diagnostics.retention_days');
  const retention = retentionCard.getByRole('spinbutton', {
    name: 'New value for Days to keep run problems and run logs', exact: true,
  });
  const saveRetention = retentionCard.getByRole('button', {
    name: 'Save change — Days to keep run problems and run logs', exact: true,
  });
  for (const invalid of ['0', '366', '12.5']) {
    await retention.fill(invalid);
    await saveRetention.click();
    await expect(retentionCard.getByRole('alert')).toHaveText('The retention must be a whole number of days from 1 to 365');
    await expect(retention).toHaveAttribute('aria-invalid', 'true');
    await expect(retention).toHaveValue(invalid);
    expect(state.setRequests).toHaveLength(0);
  }

  // Valid save sends the expected JSON text and CSRF header, then refreshes.
  await retention.fill('365');
  await expect(saveRetention).toBeEnabled();
  await saveRetention.click();
  await expect(panel.locator('.admin-settings-action-notice')).toContainText('Days to keep run problems and run logs was saved; the returned value has been refreshed.');
  await expect(retentionCard.locator('.admin-setting-values div').nth(0).locator('dd')).toHaveText('365');
  await expect(retentionCard.getByText('Changed', { exact: true })).toBeVisible();
  await expect(retention).toHaveValue('365');
  expect(state.setRequests).toHaveLength(1);
  expect(state.setRequests[0].body).toEqual({ name: 'diagnostics.retention_days', value: '365' });
  expect(state.setRequests[0].headers['x-csrf-token']).toBe('SYNTHETIC-UX-CSRF-TOKEN');
  expect(state.setRequests[0].headers['content-type']).toContain('application/json');
  expect(state.tokenCalls).toBe(1);

  // Rollback bounds block 6 and save 5.
  const rollbackCard = cardFor(panel, 'snapshots.rollback_steps');
  const rollback = rollbackCard.getByRole('spinbutton', {
    name: 'New value for How many earlier versions an admin can go back to', exact: true,
  });
  const saveRollback = rollbackCard.getByRole('button', {
    name: 'Save change — How many earlier versions an admin can go back to', exact: true,
  });
  await rollback.fill('6');
  await saveRollback.click();
  await expect(rollbackCard.getByRole('alert')).toHaveText('The number of versions must be a whole number from 1 to 5');
  expect(state.setRequests).toHaveLength(1);
  await rollback.fill('5');
  await saveRollback.click();
  await expect(panel.locator('.admin-settings-action-notice')).toContainText('How many earlier versions an admin can go back to was saved');
  await expect(rollbackCard.locator('.admin-setting-values div').nth(0).locator('dd')).toHaveText('5');
  expect(state.setRequests).toHaveLength(2);
  expect(state.setRequests[1].body).toEqual({ name: 'snapshots.rollback_steps', value: '5' });
});

test('a server 400 refusal keeps the draft and shows the service message', async ({ page }) => {
  const state = await installSettingsMocks(page, {
    setStatus: 400,
    setError: 'The retention must be a whole number of days from 1 to 365',
  });
  const panel = await openAdminSettings(page);
  const retentionCard = cardFor(panel, 'diagnostics.retention_days');
  const retention = retentionCard.getByRole('spinbutton', {
    name: 'New value for Days to keep run problems and run logs', exact: true,
  });
  await expect(retention).toHaveValue('45');
  const listBefore = state.listCalls;
  await retention.fill('99');
  await retentionCard.getByRole('button', {
    name: 'Save change — Days to keep run problems and run logs', exact: true,
  }).click();
  await expect(retentionCard.getByRole('alert')).toHaveText(
    'Could not update Days to keep run problems and run logs: The retention must be a whole number of days from 1 to 365',
  );
  await expect(retention).toHaveValue('99');
  await expect(retentionCard.locator('.admin-setting-values div').nth(0).locator('dd')).toHaveText('45');
  expect(state.setRequests).toHaveLength(1);
  expect(state.setRequests[0].body).toEqual({ name: 'diagnostics.retention_days', value: '99' });
  expect(state.listCalls).toBe(listBefore);

  // Editing clears the error; Cancel restores the server value.
  await retention.fill('100');
  await expect(retentionCard.getByRole('alert')).toHaveCount(0);
  await retentionCard.getByRole('button', {
    name: 'Cancel changes — Days to keep run problems and run logs', exact: true,
  }).click();
  await expect(retention).toHaveValue('45');
});

test('people.show_creator saves true/false JSON exactly and reset confirms then refreshes', async ({ page }) => {
  const state = await installSettingsMocks(page, { booleanAsBoolean: true });
  const panel = await openAdminSettings(page);

  const peopleCard = cardFor(panel, 'people.show_creator');
  const group = peopleCard.getByRole('group', {
    name: 'New value for Show creator IDs in the People report', exact: true,
  });
  const yes = group.getByRole('radio', { name: 'Yes', exact: true });
  const no = group.getByRole('radio', { name: 'No', exact: true });
  await expect(no).toBeChecked();
  await yes.check();
  await peopleCard.getByRole('button', {
    name: 'Save change — Show creator IDs in the People report', exact: true,
  }).click();
  await expect(panel.locator('.admin-settings-action-notice')).toContainText('Show creator IDs in the People report was saved');
  await expect(peopleCard.locator('.admin-setting-values div').nth(0).locator('dd')).toHaveText('true');
  await expect(yes).toBeChecked();
  await expect(no).not.toBeChecked();
  expect(state.setRequests[0].body).toEqual({ name: 'people.show_creator', value: 'true' });
  expect(state.rows.find((row) => row.name === 'people.show_creator').value).toBe(true);
  await expect(peopleCard.getByRole('button', {
    name: 'Save change — Show creator IDs in the People report', exact: true,
  })).toBeDisabled();

  await no.check();
  await expect(yes).not.toBeChecked();
  await peopleCard.getByRole('button', {
    name: 'Save change — Show creator IDs in the People report', exact: true,
  }).click();
  await expect(panel.locator('.admin-settings-action-notice')).toContainText('Show creator IDs in the People report was saved');
  await expect(peopleCard.locator('.admin-setting-values div').nth(0).locator('dd')).toHaveText('false');
  await expect(no).toBeChecked();
  expect(state.setRequests[1].body).toEqual({ name: 'people.show_creator', value: 'false' });
  expect(state.rows.find((row) => row.name === 'people.show_creator').value).toBe(false);
  expect(state.setRequests).toHaveLength(2);

  // Reset: dismissal sends nothing; acceptance sends reset with CSRF and refreshes.
  const retentionCard = cardFor(panel, 'diagnostics.retention_days');
  const reset = retentionCard.getByRole('button', {
    name: 'Reset to default — Days to keep run problems and run logs', exact: true,
  });
  await expect(reset).toBeEnabled();
  page.once('dialog', (dialog) => dialog.dismiss());
  await reset.click();
  await expect(retentionCard.locator('.admin-setting-values div').nth(0).locator('dd')).toHaveText('45');
  expect(state.resetRequests).toHaveLength(0);

  page.once('dialog', async (dialog) => {
    expect(dialog.message()).toContain('Reset “Days to keep run problems and run logs” to its service default?');
    await dialog.accept();
  });
  await reset.click();
  await expect(panel.locator('.admin-settings-action-notice')).toContainText('Days to keep run problems and run logs was reset to the service default');
  await expect(retentionCard.locator('.admin-setting-values div').nth(0).locator('dd')).toHaveText('30');
  await expect(retentionCard.getByText('Using default', { exact: true })).toBeVisible();
  await expect(reset).toBeDisabled();
  expect(state.resetRequests).toHaveLength(1);
  expect(state.resetRequests[0].body).toEqual({ name: 'diagnostics.retention_days' });
  expect(state.resetRequests[0].headers['x-csrf-token']).toBe('SYNTHETIC-UX-CSRF-TOKEN');
  expect(state.tokenCalls).toBe(state.setRequests.length + state.resetRequests.length);
});

test('keyboard focus, responsive reflow and light/dark tokens work at 320px and 1440px', async ({ page }) => {
  const state = await installSettingsMocks(page);
  const panel = await openAdminSettings(page);
  await page.addScriptTag({ content: axe.source });

  for (const width of [320, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await expect(panel.getByRole('heading', { name: 'Admin Settings', exact: true, level: 1 })).toBeVisible();
    const overflow = await page.evaluate(() => ({
      scrollWidth: globalThis.document.documentElement.scrollWidth,
      clientWidth: globalThis.document.documentElement.clientWidth,
    }));
    expect(overflow.scrollWidth, `no horizontal overflow at ${width}px`).toBeLessThanOrEqual(overflow.clientWidth + 1);

    const search = panel.getByRole('searchbox', { name: 'Search settings' });
    await expect(search).toBeVisible();
    await search.fill('retention');
    await expect(panel.locator('.admin-setting-card')).toHaveCount(1);
    await expect(panel.getByText('Showing 1 of 7 settings for “retention”.')).toBeVisible();

    // Tab from the search box to the enabled Clear search button: focus must be visible.
    await search.focus();
    await page.keyboard.press('Tab');
    const focusInfo = await page.evaluate(() => {
      const element = globalThis.document.activeElement;
      const style = globalThis.getComputedStyle(element);
      return {
        text: element?.textContent ?? '',
        outlineStyle: style.outlineStyle,
        outlineWidth: parseFloat(style.outlineWidth),
      };
    });
    expect(focusInfo.text).toContain('Clear search');
    expect(focusInfo.outlineStyle).toBe('solid');
    expect(focusInfo.outlineWidth).toBeGreaterThanOrEqual(2);
    await page.keyboard.press('Enter');
    await expect(search).toHaveValue('');
    await expect(panel.locator('.admin-setting-card')).toHaveCount(7);

    const retentionCard = cardFor(panel, 'diagnostics.retention_days');
    const toggle = retentionCard.getByRole('button', { name: 'How this applies' });
    await toggle.click();
    await expect(retentionCard.getByRole('region', { name: /How this applies: Days to keep/ })).toBeVisible();
    expect(await page.evaluate(
      () => globalThis.document.documentElement.scrollWidth <= globalThis.document.documentElement.clientWidth + 1,
    )).toBe(true);

    const clipped = await panel.evaluate((root) => {
      const viewportWidth = root.ownerDocument.documentElement.clientWidth;
      return [...root.querySelectorAll('button, input, textarea, select')].filter((element) => {
        const rect = element.getBoundingClientRect();
        if (!rect.width || !rect.height) return false;
        return rect.left < -1 || rect.right > viewportWidth + 1;
      }).map((element) => element.getAttribute('aria-label') || element.textContent?.trim().slice(0, 40));
    });
    expect(clipped, `no clipped controls at ${width}px`).toEqual([]);

    const violations = await panel.evaluate(async (element) => {
      const result = await element.ownerDocument.defaultView.axe.run(element);
      return result.violations.map(({ id, impact, nodes }) => ({
        id, impact, targets: nodes.map((node) => node.target),
      }));
    });
    expect(violations, `no axe violations at ${width}px`).toEqual([]);

    const smallButtons = await panel.evaluate((root) => [...root.querySelectorAll('button')]
      .filter((element) => {
        const rect = element.getBoundingClientRect();
        return rect.height > 0 && rect.height < 44;
      })
      .map((element) => element.textContent?.trim().slice(0, 40)));
    expect(smallButtons, `44px targets at ${width}px`).toEqual([]);

    const rolesCard = cardFor(panel, 'diagnostics.record_detail_roles');
    await expect(rolesCard.getByRole('checkbox', { name: 'viewer', exact: true })).toBeVisible();
    await expect(rolesCard.getByRole('checkbox', { name: 'admin', exact: true })).toBeChecked();
    await toggle.click();
    await expect(retentionCard.getByRole('region', { name: /How this applies: Days to keep/ })).toBeHidden();
  }

  // Light/dark theme tokens swap while the catalogue stays readable.
  const lightPaper = await page.evaluate(
    () => globalThis.getComputedStyle(globalThis.document.querySelector('.admin-hub')).getPropertyValue('--ad-paper').trim(),
  );
  const themeToggle = page.getByRole('button', { name: 'Switch to dark theme' });
  if (await themeToggle.count()) {
    await themeToggle.click();
    await expect.poll(() => page.evaluate(
      () => globalThis.document.documentElement.dataset.theme
        || globalThis.document.documentElement.getAttribute('data-theme'),
    )).toMatch(/dark/i);
  }
  const darkPaper = await page.evaluate(
    () => globalThis.getComputedStyle(globalThis.document.querySelector('.admin-hub')).getPropertyValue('--ad-paper').trim(),
  );
  expect(darkPaper).not.toBe(lightPaper);
  await expect(panel.locator('.admin-setting-quarantine').first()).toBeVisible();
  expect(state.setRequests).toHaveLength(0);
  expect(state.resetRequests).toHaveLength(0);
});
