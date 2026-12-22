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
    editable: false, consumer_status: 'no_active_consumer',
  },
  {
    name: 'committed.categories', group: 'Committed', label: 'Order types that count as committed',
    help: 'Purchase orders always make sense here; scheduling agreements can be added.',
    value: '["PO"]', default_value: '["PO"]', is_default: true, changed_by: null, changed_at: null,
    editable: false, consumer_status: 'no_active_consumer',
  },
  {
    name: 'committed.included_states', group: 'Committed', label: 'Order line states that count as committed',
    help: 'Active lines always count. Blocked and not yet released lines can be added.',
    value: '["ACTIVE"]', default_value: '["ACTIVE"]', is_default: true, changed_by: null, changed_at: null,
    editable: false, consumer_status: 'no_active_consumer',
  },
  {
    name: 'diagnostics.record_detail_roles', group: 'Diagnostics',
    label: 'Roles that may see record-level run problems and download the run log',
    help: 'App roles (viewer, analyst, technical, admin) allowed to see document-level run problems and download the run log. The admin role includes the super admins, who must also hold the admin role.',
    value: '["technical","admin"]', default_value: '["technical","admin"]', is_default: true,
    changed_by: null, changed_at: null,
    editable: true, consumer_status: 'verified',
  },
  {
    name: 'diagnostics.retention_days', group: 'Diagnostics', label: 'Days to keep run problems and run logs',
    help: 'Run problems and run logs older than this many days are removed by the retention clean-up. 1 to 365.',
    value: '45', default_value: '30', is_default: false,
    changed_by: 'synthetic-admin', changed_at: '2026-12-20T08:00:00Z',
    editable: true, consumer_status: 'verified',
  },
  {
    name: 'snapshots.rollback_steps', group: 'Snapshots',
    label: 'How many earlier versions an admin can go back to',
    help: 'After each new version goes live, an admin can go back this many versions, one at a time. 1 to 5. Versions are never deleted.',
    value: '2', default_value: '2', is_default: true, changed_by: null, changed_at: null,
    editable: true, consumer_status: 'verified',
  },
  {
    name: 'people.show_creator', group: 'People', label: 'Show creator IDs in the People report',
    help: 'When off, creator IDs are hidden from the People service and published report; classification counts stay available. When on, each People group shows its creator ID. Personal-data privacy approval remains an owner step.',
    value: 'false', default_value: 'false', is_default: true, changed_by: null, changed_at: null,
    editable: true, consumer_status: 'verified',
  },
];

const CATALOGUE_DETAILS = {
  'timing.overdue_tolerance_days': {
    effective_timing: 'No effect: this setting is not currently applied to reports.',
    consumer_summary: 'No active runtime consumer: the isOverdue helper has no caller in services or load jobs; the timing report measures invoice lag, not overdue, and AP ageing is not overdue.',
  },
  'committed.categories': {
    effective_timing: 'No effect: this setting is not currently applied to reports.',
    consumer_summary: 'No active runtime consumer. Committed and Open Commitment builds use hardcoded categories ["PO"].',
  },
  'committed.included_states': {
    effective_timing: 'No effect: this setting is not currently applied to reports.',
    consumer_summary: 'No active runtime consumer. Committed and Open Commitment builds use hardcoded line states ["ACTIVE"].',
  },
  'diagnostics.record_detail_roles': {
    effective_timing: 'From the next diagnostics request.',
    consumer_summary: 'srv/admin-diagnostics.ts calls settingValue on each request to gate diagnostic summary, detail, CSV, run log and exception reports.',
  },
  'diagnostics.retention_days': {
    effective_timing: 'At the next clean-up sweep.',
    consumer_summary: 'srv/diagnostics-retention.ts reads this setting on every sweep; run problems and run logs older than this many days are removed.',
  },
  'snapshots.rollback_steps': {
    effective_timing: 'At the next snapshot overview.',
    consumer_summary: 'srv/admin-snapshots.ts slices the rollback chain for the snapshot overview; published versions are never deleted and no rollback runs automatically.',
  },
  'people.show_creator': {
    effective_timing: 'Off hides creator IDs at the next People read. On shows them only after a new People build and publication.',
    consumer_summary: 'srv/core-people.ts creatorGroupsFor at build/publication and srv/people-service.ts on every read.',
  },
};

function catalogueFor(rows) {
  return rows.map((row) => {
    const detail = CATALOGUE_DETAILS[row.name] ?? { effective_timing: 'Server timing.', consumer_summary: 'Server consumer.' };
    return {
      id: row.name,
      class: 'E',
      area: 'operations',
      group: 'descriptions',
      steward: 'Operations',
      label: row.label,
      disposition: row.editable === true
        ? 'existing setting - consumer verified; keep editable under C2V contract'
        : 'existing setting - NO ACTIVE RUNTIME CONSUMER; quarantine read-only',
      status: 'register status text',
      summary: 'register summary text',
      editable: row.editable,
      consumer_status: row.consumer_status,
      consumer_summary: detail.consumer_summary,
      consumer_files: `srv/${row.name}.ts`,
      consumer_symbols: 'symbolA; symbolB',
      effective_timing: detail.effective_timing,
      help: row.help,
      default_value: row.default_value,
      current_value: row.value,
      is_default: row.is_default,
      search_text: `${row.name} ${row.label}`.toLowerCase(),
    };
  });
}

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
  await page.getByRole('link', { name: 'Admin Settings', exact: true }).click();
  return page.getByRole('region', { name: 'Admin Settings catalogue' });
}

async function installSettingsMocks(page, options = {}) {
  const state = {
    rows: freshRows(),
    catalogue: [],
    listCalls: 0,
    catalogueCalls: 0,
    tokenCalls: 0,
    setRequests: [],
    resetRequests: [],
    setStatus: options.setStatus ?? 204,
    setError: options.setError ?? 'Synthetic service refusal',
    setCode: options.setCode ?? null,
    resetStatus: options.resetStatus ?? 204,
    resetError: options.resetError ?? 'Synthetic service refusal',
    resetCode: options.resetCode ?? null,
    booleanAsBoolean: options.booleanAsBoolean ?? false,
    configureCatalogue: options.configureCatalogue ?? null,
  };
  state.catalogue = catalogueFor(state.rows);
  if (state.configureCatalogue) state.configureCatalogue(state);
  await page.route(/\/odata\/v4\/settings\/list\(\)$/, async (route) => {
    state.listCalls += 1;
    await route.fulfill({
      status: 200, contentType: 'application/json',
      body: JSON.stringify({ value: state.rows.map((row) => ({ ...row })) }),
    });
  });
  await page.route(/\/odata\/v4\/rules\/catalogue\(\)$/, async (route) => {
    state.catalogueCalls += 1;
    if (options.catalogueStatus && options.catalogueStatus !== 200) {
      await route.fulfill({
        status: options.catalogueStatus, contentType: 'application/json',
        body: JSON.stringify({ error: { message: options.catalogueError ?? 'Synthetic rules catalogue refusal' } }),
      });
      return;
    }
    await route.fulfill({
      status: 200, contentType: 'application/json',
      body: JSON.stringify({ value: state.catalogue.map((row) => ({ ...row })) }),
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
      if (state.setStatus === 409 && state.setCode === 'SettingNotEditable') {
        state.rows = state.rows.map((row) => (row.name === body.name
          ? { ...row, editable: false, consumer_status: 'no_active_consumer' }
          : row));
        state.catalogue = state.catalogue.map((row) => (row.id === body.name
          ? { ...row, editable: false, consumer_status: 'no_active_consumer' }
          : row));
      }
      await route.fulfill({
        status: state.setStatus, contentType: 'application/json',
        body: JSON.stringify({ error: { ...(state.setCode ? { code: state.setCode } : {}), message: state.setError } }),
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
    if (state.resetStatus !== 204) {
      await route.fulfill({
        status: state.resetStatus, contentType: 'application/json',
        body: JSON.stringify({ error: { ...(state.resetCode ? { code: state.resetCode } : {}), message: state.resetError } }),
      });
      return;
    }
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
  expect(state.catalogueCalls).toBe(1);
});

test('the three unused settings show the exact notice read-only and never send actions', async ({ page }) => {
  const state = await installSettingsMocks(page);
  const panel = await openAdminSettings(page);

  const quarantined = [
    ['timing.overdue_tolerance_days', '5 days', '3 days', '5', '3'],
    ['committed.categories', 'Purchase orders', 'Purchase orders', '["PO"]', '["PO"]'],
    ['committed.included_states', 'Active', 'Active', '["ACTIVE"]', '["ACTIVE"]'],
  ];
  for (const [name, current, fallback, exactCurrent, exactDefault] of quarantined) {
    const card = cardFor(panel, name);
    await expect(card).toHaveClass(/is-quarantined/);
    await expect(card.locator('.admin-setting-quarantine-title')).toHaveText('This setting is not currently applied to reports.');
    await expect(card.locator('.admin-setting-quarantine-reason')).toHaveCount(0);
    await expect(card.locator('.admin-setting-readonly-meta')).toHaveCount(0);
    await expect(card.locator('.admin-setting-quarantine')).not.toContainText('Kept for compatibility');
    await expect(card.locator('.admin-setting-values dt').nth(0)).toHaveText('Stored value');
    await expect(card.locator('.admin-setting-values dt').nth(1)).toHaveText('Default value');
    await expect(card.locator('.admin-setting-values div').nth(0).locator('dd')).toHaveText(current);
    await expect(card.locator('.admin-setting-values div').nth(1).locator('dd')).toHaveText(fallback);
    await expect(card.locator('.admin-setting-c2v')).toHaveText('Not used');
    await expect(card.getByRole('button', { name: /Save change|Reset to default|Cancel changes/ })).toHaveCount(0);
    await expect(card.locator('input, textarea, select')).toHaveCount(0);
    const technical = card.locator('details.admin-setting-technical');
    await expect(technical).not.toHaveAttribute('open');
    await expect(technical.locator('summary')).toHaveText('Technical reference');
    await technical.locator('summary').click();
    await expect(technical).toContainText(name);
    await expect(technical.locator('dd code').nth(1)).toHaveText(exactCurrent);
    await expect(technical.locator('dd code').nth(2)).toHaveText(exactDefault);
  }
  await expect(panel.getByText('This setting is not currently applied to reports.', { exact: true })).toHaveCount(3);

  const timingCard = cardFor(panel, 'timing.overdue_tolerance_days');
  await expect(timingCard.getByText('synthetic-admin · 1 Dec 2026, 09:00 UTC')).toBeVisible();
  await expect(timingCard.locator('.admin-setting-values')).not.toContainText('2026-12-01T09:00:00Z');
  await expect(timingCard.locator('details.admin-setting-technical')).toContainText('2026-12-01T09:00:00Z');
  const toggle = timingCard.getByRole('button', { name: 'How this applies' });
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  const explanation = timingCard.getByRole('region', { name: /How this applies: Days a delivery may be late/ });
  await expect(explanation).toBeVisible();
  await expect(explanation).toContainText('No active runtime consumer');
  await expect(explanation).toContainText('invoice lag');
  await expect(explanation).not.toContainText('Kept for compatibility');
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
  await expect(rolesCard.locator('.admin-setting-timing')).toContainText('From the next diagnostics request.');
  await expect(rolesCard.locator('.admin-setting-values div').nth(0).locator('dd')).toHaveText('Technical, Admin');
  await expect(rolesCard.locator('.admin-setting-values div').nth(1).locator('dd')).toHaveText('Technical, Admin');
  const roles = rolesCard.getByRole('group', {
    name: 'New value for Roles that may see record-level run problems and download the run log',
    exact: true,
  });
  const roleLabels = (await roles.locator('label').allTextContents()).map((text) => text.trim());
  expect(roleLabels).toEqual(['Viewer', 'Analyst', 'Technical', 'Admin']);
  await expect(roles.getByRole('checkbox', { name: 'Technical', exact: true })).toBeChecked();
  await expect(roles.getByRole('checkbox', { name: 'Admin', exact: true })).toBeChecked();
  await expect(roles.getByRole('checkbox', { name: 'Viewer', exact: true })).not.toBeChecked();
  await expect(roles.getByRole('checkbox', { name: 'Analyst', exact: true })).not.toBeChecked();
  await expect(rolesCard).toContainText('2 selected.');
  await expect(rolesCard).toContainText('Adding viewer allows viewers to see document-level run problems');
  await expect(rolesCard).toContainText('Choose one or more roles. At least one role is required.');
  await expect(rolesCard.locator('.admin-setting-examples li')).toHaveCount(1);

  // diagnostics.retention_days: integer input with day unit, bounds and examples.
  const retentionCard = cardFor(panel, 'diagnostics.retention_days');
  await expect(retentionCard.locator('.admin-setting-timing')).toContainText('At the next clean-up sweep.');
  await expect(retentionCard.getByText('synthetic-admin · 20 Dec 2026, 08:00 UTC')).toBeVisible();
  await expect(retentionCard.locator('.admin-setting-values div').nth(0).locator('dd')).toHaveText('45 days');
  await expect(retentionCard.locator('.admin-setting-values div').nth(1).locator('dd')).toHaveText('30 days');
  await expect(retentionCard.getByText('New value (days)', { exact: true })).toBeVisible();
  const retention = retentionCard.getByRole('spinbutton', {
    name: 'New value (days) for Days to keep run problems and run logs', exact: true,
  });
  await expect(retention).toHaveValue('45');
  await expect(retention).toHaveAttribute('min', '1');
  await expect(retention).toHaveAttribute('max', '365');
  await expect(retention).toHaveAttribute('step', '1');
  await expect(retentionCard.getByText('Enter a whole number from 1 to 365 days.', { exact: true })).toBeVisible();
  await expect(retentionCard).not.toContainText('Allowed range:');
  await expect(retentionCard.locator('.admin-setting-examples li')).toHaveCount(1);

  // snapshots.rollback_steps: integer input with version unit and bounds.
  const rollbackCard = cardFor(panel, 'snapshots.rollback_steps');
  await expect(rollbackCard.locator('.admin-setting-timing')).toContainText('At the next snapshot overview.');
  await expect(rollbackCard.getByText('New value (versions)', { exact: true })).toBeVisible();
  const rollback = rollbackCard.getByRole('spinbutton', {
    name: 'New value (versions) for How many earlier versions an admin can go back to', exact: true,
  });
  await expect(rollback).toHaveValue('2');
  await expect(rollback).toHaveAttribute('min', '1');
  await expect(rollback).toHaveAttribute('max', '5');
  await expect(rollbackCard.getByText('Enter a whole number from 1 to 5 versions.', { exact: true })).toBeVisible();
  await expect(rollbackCard).not.toContainText('Allowed range:');

  // people.show_creator: Yes/No radios, privacy note and the exact People wording.
  const peopleCard = cardFor(panel, 'people.show_creator');
  await expect(peopleCard.locator('.admin-setting-timing')).toContainText('Off hides creator IDs at the next People read. On shows them only after a new People build and publication.');
  await expect(peopleCard.locator('.admin-setting-values div').nth(0).locator('dd')).toHaveText('No');
  await expect(peopleCard.locator('.admin-setting-values div').nth(1).locator('dd')).toHaveText('No');
  const booleanGroup = peopleCard.getByRole('group', {
    name: 'New value for Show creator IDs in the People report', exact: true,
  });
  const yes = booleanGroup.getByRole('radio', { name: 'Yes', exact: true });
  const no = booleanGroup.getByRole('radio', { name: 'No', exact: true });
  await expect(no).toBeChecked();
  await expect(yes).not.toBeChecked();
  await expect(peopleCard.getByText('Off hides IDs on the next read. On requires privacy approval and a new publication.', { exact: true })).toBeVisible();
  await expect(peopleCard).not.toContainText('service stores true or false');
  await expect(peopleCard.locator('.admin-setting-privacy-note')).toContainText('Privacy D7/DPIA approval remains mandatory');
  await expect(peopleCard.locator('.admin-setting-examples li')).toHaveCount(1);

  // Accessible disclosure: keyboard Enter opens and closes each explanation.
  const rolesToggle = rolesCard.getByRole('button', { name: 'How this applies' });
  await expect(rolesToggle).toHaveAttribute('aria-expanded', 'false');
  await rolesToggle.focus();
  await page.keyboard.press('Enter');
  await expect(rolesToggle).toHaveAttribute('aria-expanded', 'true');
  const rolesExplanation = rolesCard.getByRole('region', { name: /How this applies: Roles that may see/ });
  await expect(rolesExplanation).toBeVisible();
  await expect(rolesExplanation).toContainText('From the next diagnostics request.');
  await expect(rolesExplanation).toContainText('srv/admin-diagnostics.ts');
  await page.keyboard.press('Enter');
  await expect(rolesToggle).toHaveAttribute('aria-expanded', 'false');
  await expect(rolesExplanation).toBeHidden();

  for (const [name, expectedText] of [
    ['diagnostics.retention_days', 'At the next clean-up sweep.'],
    ['snapshots.rollback_steps', 'At the next snapshot overview.'],
    ['people.show_creator', 'Off hides creator IDs at the next People read.'],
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
      await expect(explanation).toContainText('srv/core-people.ts');
    }
    if (name === 'diagnostics.retention_days') {
      await expect(explanation).toContainText('reads this setting on every sweep');
      await expect(explanation).toContainText('srv/diagnostics-retention.ts');
    }
    if (name === 'snapshots.rollback_steps') {
      await expect(explanation).toContainText('no rollback runs automatically');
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
  await rolesCard.getByRole('checkbox', { name: 'Technical', exact: true }).uncheck();
  await rolesCard.getByRole('checkbox', { name: 'Admin', exact: true }).uncheck();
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
  await expect(rolesCard.getByRole('checkbox', { name: 'Viewer', exact: true })).toBeFocused();
  expect(state.setRequests).toHaveLength(0);
  await rolesCard.getByRole('button', {
    name: 'Cancel changes — Roles that may see record-level run problems and download the run log', exact: true,
  }).click();
  await expect(rolesCard.getByRole('checkbox', { name: 'Technical', exact: true })).toBeChecked();
  await expect(rolesCard.getByRole('checkbox', { name: 'Admin', exact: true })).toBeChecked();
  await expect(rolesAlert).toHaveCount(0);

  // Out-of-range and non-integer retention values block without sending.
  const retentionCard = cardFor(panel, 'diagnostics.retention_days');
  const retention = retentionCard.getByRole('spinbutton', {
    name: 'New value (days) for Days to keep run problems and run logs', exact: true,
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
  await expect(retentionCard.locator('.admin-setting-values div').nth(0).locator('dd')).toHaveText('365 days');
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
    name: 'New value (versions) for How many earlier versions an admin can go back to', exact: true,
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
  await expect(rollbackCard.locator('.admin-setting-values div').nth(0).locator('dd')).toHaveText('5 versions');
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
    name: 'New value (days) for Days to keep run problems and run logs', exact: true,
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
  await expect(retentionCard.locator('.admin-setting-values div').nth(0).locator('dd')).toHaveText('45 days');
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
  await expect(peopleCard.locator('.admin-setting-values div').nth(0).locator('dd')).toHaveText('Yes');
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
  await expect(peopleCard.locator('.admin-setting-values div').nth(0).locator('dd')).toHaveText('No');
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
  await expect(retentionCard.locator('.admin-setting-values div').nth(0).locator('dd')).toHaveText('45 days');
  expect(state.resetRequests).toHaveLength(0);

  page.once('dialog', async (dialog) => {
    expect(dialog.message()).toContain('Reset “Days to keep run problems and run logs” to its service default?');
    await dialog.accept();
  });
  await reset.click();
  await expect(panel.locator('.admin-settings-action-notice')).toContainText('Days to keep run problems and run logs was reset to the service default');
  await expect(retentionCard.locator('.admin-setting-values div').nth(0).locator('dd')).toHaveText('30 days');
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
    await expect(rolesCard.getByRole('checkbox', { name: 'Viewer', exact: true })).toBeVisible();
    await expect(rolesCard.getByRole('checkbox', { name: 'Admin', exact: true })).toBeChecked();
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

test('a stale 409 SettingNotEditable on set shows the server message, refreshes and becomes read-only', async ({ page }) => {
  const state = await installSettingsMocks(page, {
    setStatus: 409,
    setCode: 'SettingNotEditable',
    setError: 'This setting is not currently applied to reports.',
  });
  const panel = await openAdminSettings(page);
  const retentionCard = cardFor(panel, 'diagnostics.retention_days');
  await expect(retentionCard).toHaveClass(/is-editable/);
  await expect.poll(() => state.listCalls).toBeGreaterThan(0);
  const listBefore = state.listCalls;
  await retentionCard.getByRole('spinbutton', {
    name: 'New value (days) for Days to keep run problems and run logs', exact: true,
  }).fill('99');
  await retentionCard.getByRole('button', {
    name: 'Save change — Days to keep run problems and run logs', exact: true,
  }).click();
  const refusal = panel.locator('.admin-settings-refusal');
  await expect(refusal).toHaveAttribute('role', 'alert');
  await expect(refusal).toContainText('This setting is not currently applied to reports.');
  await expect.poll(() => state.listCalls).toBe(listBefore + 1);
  await expect(retentionCard).toHaveClass(/is-quarantined/);
  await expect(retentionCard.locator('.admin-setting-c2v')).toHaveText('Not used');
  await expect(retentionCard.locator('.admin-setting-quarantine-title')).toHaveText('This setting is not currently applied to reports.');
  await expect(retentionCard.getByRole('button', { name: /Save change|Reset to default|Cancel changes/ })).toHaveCount(0);
  await expect(retentionCard.locator('input, textarea, select')).toHaveCount(0);
  expect(state.setRequests).toHaveLength(1);
  expect(state.setRequests[0].body).toEqual({ name: 'diagnostics.retention_days', value: '99' });
  await refusal.getByRole('button', { name: 'Clear message' }).click();
  await expect(panel.locator('.admin-settings-refusal')).toHaveCount(0);
});

test('a stale 409 SettingNotEditable on reset shows the server message and refreshes without a success notice', async ({ page }) => {
  const state = await installSettingsMocks(page, {
    resetStatus: 409,
    resetCode: 'SettingNotEditable',
    resetError: 'This setting is not currently applied to reports.',
    configureCatalogue: (mock) => {
      mock.rows = mock.rows.map((row) => (row.name === 'snapshots.rollback_steps'
        ? { ...row, value: '4', is_default: false, changed_by: 'synthetic-admin', changed_at: '2026-12-22T10:00:00Z' }
        : row));
    },
  });
  const panel = await openAdminSettings(page);
  const rollbackCard = cardFor(panel, 'snapshots.rollback_steps');
  await expect(rollbackCard).toHaveClass(/is-editable/);
  await expect.poll(() => state.listCalls).toBeGreaterThan(0);
  const listBefore = state.listCalls;
  page.once('dialog', (dialog) => dialog.accept());
  await rollbackCard.getByRole('button', {
    name: 'Reset to default — How many earlier versions an admin can go back to', exact: true,
  }).click();
  await expect(panel.locator('.admin-settings-refusal')).toContainText('This setting is not currently applied to reports.');
  await expect(rollbackCard.getByRole('alert')).toHaveText('This setting is not currently applied to reports.');
  await expect.poll(() => state.listCalls).toBe(listBefore + 1);
  await expect(rollbackCard.locator('.admin-setting-values div').nth(0).locator('dd')).toHaveText('4 versions');
  await expect(panel.locator('.admin-settings-action-notice')).toHaveCount(0);
  expect(state.resetRequests).toHaveLength(1);
});

test('catalogue failure shows an honest error with retry without making settings editable from client fallback truth', async ({ page }) => {
  const state = await installSettingsMocks(page, {
    catalogueStatus: 503,
    catalogueError: 'Synthetic rules catalogue unavailable',
  });
  const panel = await openAdminSettings(page);
  await expect(panel.getByRole('alert')).toContainText('Rule details could not be loaded');
  await expect(panel.getByRole('alert')).toContainText('Synthetic rules catalogue unavailable');
  await expect(panel.locator('.admin-setting-card')).toHaveCount(7);
  const retentionCard = cardFor(panel, 'diagnostics.retention_days');
  await expect(retentionCard.locator('.admin-setting-timing')).toContainText('Effect timing is not available.');
  // settings/list() still reports server eligibility for the four known editable settings.
  await expect(retentionCard).toHaveClass(/is-editable/);
  await expect(retentionCard.getByRole('spinbutton', {
    name: 'New value (days) for Days to keep run problems and run logs', exact: true,
  })).toBeVisible();
  expect(state.catalogueCalls).toBe(1);

  let retryCalls = 0;
  await page.unroute(/\/odata\/v4\/rules\/catalogue\(\)$/);
  await page.route(/\/odata\/v4\/rules\/catalogue\(\)$/, async (route) => {
    retryCalls += 1;
    await route.fulfill({
      status: 200, contentType: 'application/json',
      body: JSON.stringify({ value: state.catalogue.map((row) => ({ ...row })) }),
    });
  });
  await panel.getByRole('button', { name: 'Retry rule details' }).click();
  await expect.poll(() => retryCalls).toBe(1);
  await expect(panel.getByRole('alert')).toHaveCount(0);
  await expect(retentionCard.locator('.admin-setting-timing')).toContainText('At the next clean-up sweep.');
});

test('settings without server eligibility stay read-only even when the catalogue fails', async ({ page }) => {
  const state = await installSettingsMocks(page, {
    catalogueStatus: 503,
    configureCatalogue: (mock) => {
      mock.rows = mock.rows.map((row) => {
        const copy = { ...row };
        delete copy.editable;
        delete copy.consumer_status;
        return copy;
      });
    },
  });
  const panel = await openAdminSettings(page);
  await expect(panel.getByRole('alert')).toContainText('Rule details could not be loaded');
  await expect(panel.locator('.admin-setting-card')).toHaveCount(7);
  await expect(panel.locator('.admin-setting-card.is-editable')).toHaveCount(0);
  await expect(panel.getByRole('button', { name: /Save change|Reset to default|Cancel changes/ })).toHaveCount(0);
  await expect(panel.locator('.admin-setting-card input, .admin-setting-card textarea, .admin-setting-card select')).toHaveCount(0);
  for (const card of await panel.locator('.admin-setting-card').all()) {
    await expect(card.locator('.admin-setting-c2v')).toHaveText('Read-only');
  }
  expect(state.setRequests).toHaveLength(0);
  expect(state.tokenCalls).toBe(0);
});

test('non-admin roles cannot open Admin Settings and never request the rules catalogue', async ({ page }) => {
  const state = await installSettingsMocks(page);
  await mockMyAccess(page, ['DASH_Viewer']);
  await page.goto('/');
  await expect(page.getByText('Unaudited management information')).toBeVisible();
  await page.evaluate(() => { globalThis.location.hash = '#/admin/admin-settings'; });
  await expect(page.getByRole('heading', { name: 'Page not found', level: 1 })
    .or(page.getByText(/not permitted|no access|denied/i)).first()).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Admin Settings', exact: true, level: 1 })).toHaveCount(0);
  expect(state.catalogueCalls).toBe(0);
  expect(state.listCalls).toBe(0);
});
