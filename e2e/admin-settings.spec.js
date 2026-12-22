import { expect, test } from '@playwright/test';
import axe from 'axe-core';

const settings = [
  {
    name: 'timing.overdue_tolerance_days', group: 'Delivery timing',
    label: 'Days a delivery may be late before it counts as overdue',
    help: 'A delivery is overdue only when it is later than this many whole days. Equal is not overdue. 0 to 30.',
    value: '5', default_value: '3', is_default: false, changed_by: 'PRIVATE-SYNTHETIC-CHANGED-BY', changed_at: '2026-12-01T09:00:00Z',
    editable: false, consumer_status: 'no_active_consumer',
  },
  {
    name: 'committed.categories', group: 'Committed', label: 'Order types that count as committed',
    help: 'Purchase orders always make sense here; scheduling agreements can be added.',
    value: '["PO"]', default_value: '["PO"]', is_default: true, changed_by: 'PRIVATE-SYNTHETIC-CHANGED-BY', changed_at: null,
    editable: false, consumer_status: 'no_active_consumer',
  },
  {
    name: 'committed.included_states', group: 'Committed', label: 'Order line states that count as committed',
    help: 'Active lines always count. Blocked and not yet released lines can be added.',
    value: '["ACTIVE"]', default_value: '["ACTIVE"]', is_default: true, changed_by: 'PRIVATE-SYNTHETIC-CHANGED-BY', changed_at: null,
    editable: false, consumer_status: 'no_active_consumer',
  },
  {
    name: 'snapshots.rollback_steps', group: 'Snapshots', label: 'How many earlier versions an admin can go back to',
    help: 'After each new version goes live, an admin can go back this many versions, one at a time. Versions are never deleted.',
    value: '2', default_value: '2', is_default: true, changed_by: 'PRIVATE-SYNTHETIC-CHANGED-BY', changed_at: null,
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

async function mockCatalogue(page, rows = settings) {
  await page.route(/\/odata\/v4\/rules\/catalogue\(\)$/, (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ value: catalogueFor(rows) }),
  }));
}

async function mockSettings(page, { response = { value: settings }, failOnce = false } = {}) {
  const requests = [];
  let failed = false;
  await page.route(/\/odata\/v4\/settings\/list\(\)$/, async (route) => {
    requests.push(route.request().url());
    if (failOnce && !failed) {
      failed = true;
      await route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: { message: 'Synthetic settings service unavailable' } }) });
      return;
    }
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(response) });
  });
  return requests;
}

async function mockMyAccess(page, roles = ['DASH_Viewer', 'DASH_Analyst', 'DASH_Technical', 'DASH_Admin']) {
  await page.route(/\/odata\/v4\/companies\/myAccess\(\)/, (route) => route.fulfill({
    status: 200, contentType: 'application/json', body: JSON.stringify({ roles }),
  }));
}

// Admin hub routes are global: no company scope is chosen (or needed) to open
// them, and the page itself states that selections do not filter it.
async function openAdminSettings(page, { catalogueRows = settings } = {}) {
  await mockMyAccess(page);
  await mockCatalogue(page, catalogueRows);
  await page.goto('/');
  await expect(page.getByText('Unaudited management information')).toBeVisible();
  await page.getByRole('navigation', { name: 'Primary' }).getByRole('button', { name: 'Admin' }).click();
  await page.getByRole('link', { name: 'Admin Settings', exact: true }).click();
  return page.getByRole('region', { name: 'Admin Settings catalogue' });
}

async function violations(panel) {
  return panel.evaluate(async (element) => {
    const result = await element.ownerDocument.defaultView.axe.run(element);
    return result.violations.map(({ id, impact, help, nodes }) => ({ id, impact, help, targets: nodes.map((node) => node.target) }));
  });
}

test('catalogue shows returned setting groups, exact values and scoped editors', async ({ page }) => {
  const requests = await mockSettings(page);
  const panel = await openAdminSettings(page);
  await expect(page.getByRole('heading', { name: 'Admin Settings', exact: true, level: 1 })).toBeVisible();
  await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1);
  await expect(panel.getByText('The registered settings catalogue, exactly as the service returns it.', { exact: true })).toBeVisible();
  await expect(panel.getByText(/Dashboard company and posting-date selections do not filter/)).toBeVisible();
  await expect(panel.getByRole('heading', { name: 'Delivery timing' })).toBeVisible();
  await expect(panel.getByRole('region', { name: 'Delivery timing' })).toBeVisible();
  await expect(panel.getByRole('heading', { name: 'Committed', exact: true })).toBeVisible();

  const cardFor = (name) => panel.locator(`.admin-setting-card[data-setting-name="${name}"]`);
  const changed = cardFor('timing.overdue_tolerance_days');
  await expect(changed.getByRole('heading', { name: 'Days a delivery may be late before it counts as overdue' })).toBeVisible();
  await expect(changed.getByText('A delivery is overdue only when it is later than this many whole days. Equal is not overdue. 0 to 30.')).toBeVisible();
  await expect(changed.locator('.admin-setting-values dt').nth(0)).toHaveText('Stored value');
  await expect(changed.locator('.admin-setting-values dt').nth(1)).toHaveText('Default value');
  await expect(changed.locator('.admin-setting-values div').nth(0).locator('dd')).toHaveText('5 days');
  await expect(changed.locator('.admin-setting-values div').nth(1).locator('dd')).toHaveText('3 days');
  await expect(changed.getByText('Changed', { exact: true })).toBeVisible();
  await expect(changed.getByText('PRIVATE-SYNTHETIC-CHANGED-BY · 1 Dec 2026, 09:00 UTC')).toBeVisible();
  await expect(changed.locator('.admin-setting-values')).not.toContainText('2026-12-01T09:00:00Z');
  await expect(changed.locator('.admin-setting-c2v')).toHaveText('Not used');
  await expect(changed.getByText('This setting is not currently applied to reports.', { exact: true })).toBeVisible();
  await expect(changed.getByRole('spinbutton')).toHaveCount(0);
  await expect(changed.getByRole('button', { name: /Save change|Reset to default|Cancel changes/ })).toHaveCount(0);
  const changedTechnical = changed.locator('details.admin-setting-technical');
  await expect(changedTechnical).not.toHaveAttribute('open');
  await changedTechnical.locator('summary').click();
  await expect(changedTechnical).toContainText('timing.overdue_tolerance_days');
  await expect(changedTechnical.locator('dd code').nth(1)).toHaveText('5');
  await expect(changedTechnical.locator('dd code').nth(2)).toHaveText('3');
  await expect(changedTechnical.locator('dd code').nth(3)).toHaveText('2026-12-01T09:00:00Z');
  await expect(changedTechnical.locator('dd code').nth(4)).toHaveText('PRIVATE-SYNTHETIC-CHANGED-BY');

  const defaulted = cardFor('committed.categories');
  await expect(defaulted.locator('.admin-setting-values div').nth(0).locator('dd')).toHaveText('Purchase orders');
  await expect(defaulted.locator('.admin-setting-values div').nth(1).locator('dd')).toHaveText('Purchase orders');
  await expect(defaulted.getByText('Using default', { exact: true })).toBeVisible();
  await expect(defaulted.locator('.admin-setting-values').getByText('Not available', { exact: true })).toBeVisible();
  await expect(defaulted.getByText('This setting is not currently applied to reports.', { exact: true })).toBeVisible();
  await expect(panel.getByRole('textbox', { name: /New value \(JSON text\) for/ })).toHaveCount(0);
  await expect(panel.getByRole('spinbutton')).toHaveCount(1);
  await expect(panel.getByRole('button', { name: /^Save change — / })).toHaveCount(1);
  await expect(panel.getByRole('button', { name: /^Reset to default — / })).toHaveCount(1);
  await expect(panel.getByRole('button', { name: /^Cancel changes — / })).toHaveCount(1);
  for (const setting of settings) {
    const card = cardFor(setting.name);
    const quarantined = ['timing.overdue_tolerance_days', 'committed.categories', 'committed.included_states'].includes(setting.name);
    await expect(card.getByRole('button', { name: `Save change — ${setting.label}`, exact: true })).toHaveCount(quarantined ? 0 : 1);
    await expect(card.getByRole('button', { name: `Reset to default — ${setting.label}`, exact: true })).toHaveCount(quarantined ? 0 : 1);
  }

  const categoriesChoices = cardFor('committed.categories');
  await expect(categoriesChoices.getByRole('checkbox')).toHaveCount(0);
  const stateChoices = cardFor('committed.included_states');
  await expect(stateChoices.getByRole('checkbox')).toHaveCount(0);
  const rollbackEditor = panel.getByRole('spinbutton', { name: 'New value (versions) for How many earlier versions an admin can go back to', exact: true });
  await expect(rollbackEditor).toHaveValue('2');
  await expect(rollbackEditor).toHaveAttribute('min', '1');
  await expect(rollbackEditor).toHaveAttribute('max', '5');

  expect(requests).toHaveLength(1);
  expect(new URL(requests[0]).pathname).toBe('/odata/v4/settings/list()');
  expect(new URL(requests[0]).search).toBe('');

  const refresh = panel.getByRole('button', { name: 'Refresh settings' });
  let releaseRefresh;
  let markRefreshStarted;
  const refreshStarted = new Promise((resolve) => { markRefreshStarted = resolve; });
  const refreshWaiting = new Promise((resolve) => { releaseRefresh = resolve; });
  await page.unroute(/\/odata\/v4\/settings\/list\(\)$/);
  await page.route(/\/odata\/v4\/settings\/list\(\)$/, async (route) => {
    requests.push(route.request().url());
    markRefreshStarted();
    await refreshWaiting;
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ value: settings }) });
  });
  await refresh.focus();
  await page.keyboard.press('Enter');
  await refreshStarted;
  await expect(panel.locator('.admin-settings-status')).toHaveText('Loading settings…');
  await expect(refresh).toBeFocused();
  releaseRefresh();
  await expect(panel.locator('.admin-setting-card')).toHaveCount(4);
  await expect(refresh).toBeFocused();
  expect(requests).toHaveLength(2);

  await page.addScriptTag({ content: axe.source });
  for (const theme of ['light', 'dark']) {
    if (theme === 'dark') await page.getByRole('button', { name: 'Switch to dark theme' }).click();
    for (const width of [320, 390]) {
      await page.setViewportSize({ width, height: 844 });
      expect(await panel.evaluate((element) => element.ownerDocument.documentElement.scrollWidth <= element.ownerDocument.documentElement.clientWidth)).toBe(true);
      expect(await violations(panel)).toEqual([]);
      await page.screenshot({ path: `test-results/admin-settings-${theme}-${width}.png`, fullPage: true });
    }
    if (theme === 'dark') await page.getByRole('button', { name: 'Switch to light theme' }).click();
  }
});

test('set fetches a same-origin CSRF token, posts exact JSON text, then refreshes server values', async ({ page }) => {
  let rows = settings.map((setting) => ({ ...setting }));
  let listCount = 0;
  let releaseRefresh;
  let markRefreshStarted;
  const refreshStarted = new Promise((resolve) => { markRefreshStarted = resolve; });
  const refreshWaiting = new Promise((resolve) => { releaseRefresh = resolve; });
  let tokenCount = 0;
  const posts = [];
  await page.context().addCookies([{ name: 'settings-session', value: 'synthetic-cookie', url: 'http://localhost:4321' }]);
  await page.route(/\/odata\/v4\/settings\/list\(\)$/, async (route) => {
    listCount += 1;
    if (listCount === 2) {
      markRefreshStarted();
      await refreshWaiting;
    }
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ value: rows }) });
  });
  await page.route(/\/odata\/v4\/settings\/$/, async (route) => {
    tokenCount += 1;
    expect(route.request().method()).toBe('GET');
    expect((await route.request().allHeaders())['x-csrf-token']).toBe('Fetch');
    expect(route.request().url()).toContain('/odata/v4/settings/');
    await route.fulfill({ status: 200, headers: { 'x-csrf-token': 'SYNTHETIC-CSRF-TOKEN' }, body: '{}' });
  });
  await page.route(/\/odata\/v4\/settings\/set$/, async (route) => {
    const request = route.request();
    const headers = await request.allHeaders();
    posts.push({ method: request.method(), headers, body: request.postDataJSON() });
    const payload = request.postDataJSON();
    rows = rows.map((setting) => setting.name === payload.name
      ? { ...setting, value: payload.value, is_default: false, changed_at: '2026-12-14T17:00:00Z' }
      : setting);
    await route.fulfill({ status: 204, body: '' });
  });

  const panel = await openAdminSettings(page);
  const card = panel.locator('.admin-setting-card[data-setting-name="snapshots.rollback_steps"]');
  const editor = card.getByRole('spinbutton', { name: 'New value (versions) for How many earlier versions an admin can go back to', exact: true });
  await editor.fill('3');
  const save = panel.getByRole('button', { name: 'Save change — How many earlier versions an admin can go back to', exact: true });
  await save.focus();
  await page.keyboard.press('Enter');
  await refreshStarted;
  await expect(panel.locator('.admin-settings-status')).toHaveText('Loading settings…');
  await expect(panel.getByRole('button', { name: 'Refresh settings' })).toBeFocused();
  releaseRefresh();
  await expect(panel.locator('.admin-settings-action-notice')).toContainText('How many earlier versions an admin can go back to was saved');
  const updated = panel.locator('.admin-setting-card[data-setting-name="snapshots.rollback_steps"]');
  await expect(updated.locator('.admin-setting-values div').nth(0).locator('dd')).toHaveText('3 versions');
  await expect(updated.getByText('Changed', { exact: true })).toBeVisible();
  await expect(updated.getByRole('spinbutton', { name: /New value \(versions\) for/ })).toHaveValue('3');
  await expect(updated.getByRole('spinbutton', { name: /New value \(versions\) for/ })).toBeFocused();

  expect(listCount).toBe(2);
  expect(tokenCount).toBe(1);
  expect(posts).toHaveLength(1);
  expect(posts[0].method).toBe('POST');
  expect(posts[0].headers['x-csrf-token']).toBe('SYNTHETIC-CSRF-TOKEN');
  expect(posts[0].headers.cookie).toContain('settings-session=synthetic-cookie');
  expect(posts[0].headers['content-type']).toContain('application/json');
  expect(posts[0].body).toEqual({ name: 'snapshots.rollback_steps', value: '3' });
});

test('reset requires confirmation and refreshes the exact returned default; dismissal sends no action', async ({ page }) => {
  let rows = settings.map((setting) => setting.name === 'snapshots.rollback_steps'
    ? { ...setting, value: '4', is_default: false, changed_by: 'synthetic-admin', changed_at: '2026-12-14T17:00:00Z' }
    : ({ ...setting }));
  const posts = [];
  const postHeaders = [];
  await page.route(/\/odata\/v4\/settings\/list\(\)$/, async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ value: rows }) });
  });
  await page.route(/\/odata\/v4\/settings\/$/, async (route) => {
    expect((await route.request().allHeaders())['x-csrf-token']).toBe('Fetch');
    await route.fulfill({ status: 200, headers: { 'x-csrf-token': 'SYNTHETIC-CSRF-TOKEN' }, body: '{}' });
  });
  await page.route(/\/odata\/v4\/settings\/reset$/, async (route) => {
    const payload = route.request().postDataJSON();
    posts.push(payload);
    postHeaders.push(await route.request().allHeaders());
    rows = rows.map((setting) => setting.name === payload.name
      ? { ...setting, value: setting.default_value, is_default: true, changed_at: null }
      : setting);
    await route.fulfill({ status: 204, body: '' });
  });

  const panel = await openAdminSettings(page);
  const card = panel.locator('.admin-setting-card[data-setting-name="snapshots.rollback_steps"]');
  const reset = panel.getByRole('button', { name: 'Reset to default — How many earlier versions an admin can go back to', exact: true });
  page.once('dialog', (dialog) => dialog.dismiss());
  await reset.click();
  await expect(card.getByRole('spinbutton', { name: /New value \(versions\) for/ })).toBeVisible();
  expect(posts).toHaveLength(0);

  page.once('dialog', async (dialog) => {
    expect(dialog.message()).toContain('Reset “How many earlier versions an admin can go back to” to its service default?');
    await dialog.accept();
  });
  await reset.click();
  await expect(panel.locator('.admin-settings-action-notice')).toContainText('How many earlier versions an admin can go back to was reset');
  const refreshed = panel.locator('.admin-setting-card[data-setting-name="snapshots.rollback_steps"]');
  await expect(refreshed.locator('.admin-setting-values div').nth(0).locator('dd')).toHaveText('2 versions');
  await expect(refreshed.getByText('Using default', { exact: true })).toBeVisible();
  expect(posts).toEqual([{ name: 'snapshots.rollback_steps' }]);
  expect(postHeaders[0]['x-csrf-token']).toBe('SYNTHETIC-CSRF-TOKEN');
});

test('draft validation keeps the entered number without sending, and a service refusal keeps it too', async ({ page }) => {
  let listCount = 0;
  const posts = [];
  await page.route(/\/odata\/v4\/settings\/list\(\)$/, async (route) => {
    listCount += 1;
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ value: settings }) });
  });
  await page.route(/\/odata\/v4\/settings\/$/, async (route) => {
    await route.fulfill({ status: 200, headers: { 'x-csrf-token': 'SYNTHETIC-CSRF-TOKEN' }, body: '{}' });
  });
  await page.route(/\/odata\/v4\/settings\/set$/, async (route) => {
    posts.push(route.request().postDataJSON());
    await route.fulfill({ status: 400, contentType: 'application/json', body: JSON.stringify({ error: { message: 'The number of versions must be a whole number from 1 to 5' } }) });
  });

  const panel = await openAdminSettings(page);
  const card = panel.locator('.admin-setting-card[data-setting-name="snapshots.rollback_steps"]');
  const editor = card.getByRole('spinbutton', { name: /New value \(versions\) for/ });
  await editor.fill('0');
  await panel.getByRole('button', { name: 'Save change — How many earlier versions an admin can go back to', exact: true }).click();
  await expect(card.getByRole('alert')).toHaveText('The number of versions must be a whole number from 1 to 5');
  await expect(editor).toHaveValue('0');
  await expect(card.locator('.admin-setting-values div').nth(0).locator('dd')).toHaveText('2 versions');
  expect(posts).toHaveLength(0);

  await editor.fill('3');
  await panel.getByRole('button', { name: 'Save change — How many earlier versions an admin can go back to', exact: true }).click();
  await expect(card.getByRole('alert')).toHaveText('Could not update How many earlier versions an admin can go back to: The number of versions must be a whole number from 1 to 5');
  await expect(editor).toHaveValue('3');
  await expect(card.locator('.admin-setting-values div').nth(0).locator('dd')).toHaveText('2 versions');
  expect(posts).toEqual([{ name: 'snapshots.rollback_steps', value: '3' }]);
  expect(listCount).toBe(1);
});

test('does not send an action when the CSRF token is missing', async ({ page }) => {
  const posts = [];
  await mockSettings(page);
  await page.route(/\/odata\/v4\/settings\/$/, async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
  });
  await page.route(/\/odata\/v4\/settings\/set$/, async (route) => {
    posts.push(route.request().postDataJSON());
    await route.fulfill({ status: 204, body: '' });
  });

  const panel = await openAdminSettings(page);
  const card = panel.locator('.admin-setting-card[data-setting-name="snapshots.rollback_steps"]');
  await card.getByRole('spinbutton', { name: /New value \(versions\) for/ }).fill('3');
  await panel.getByRole('button', { name: 'Save change — How many earlier versions an admin can go back to', exact: true }).click();
  await expect(card.getByRole('alert')).toContainText('Could not update How many earlier versions an admin can go back to: The service did not return a CSRF token. No setting change was sent.');
  await expect(card.getByRole('spinbutton', { name: /New value \(versions\) for/ })).toHaveValue('3');
  expect(posts).toHaveLength(0);
});

test('a successful change preserves another setting draft and its delayed validation error', async ({ page }) => {
  const retentionRow = {
    name: 'diagnostics.retention_days', group: 'Diagnostics', label: 'Days to keep run problems and run logs',
    help: 'Run problems and run logs older than this many days are removed by the retention clean-up. 1 to 365.',
    value: '30', default_value: '30', is_default: true, changed_by: null, changed_at: null,
    editable: true, consumer_status: 'verified',
  };
  let rows = [...settings.map((setting) => ({ ...setting })), retentionRow];
  let listCalls = 0;
  let releaseRollback;
  let markRollbackStarted;
  const rollbackStarted = new Promise((resolve) => { markRollbackStarted = resolve; });
  const rollbackWaiting = new Promise((resolve) => { releaseRollback = resolve; });
  const posts = [];
  await page.route(/\/odata\/v4\/settings\/list\(\)$/, async (route) => {
    listCalls += 1;
    if (listCalls === 2) {
      await route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: { message: 'Synthetic refresh unavailable' } }) });
      return;
    }
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ value: rows }) });
  });
  await page.route(/\/odata\/v4\/settings\/$/, async (route) => {
    await route.fulfill({ status: 200, headers: { 'x-csrf-token': 'SYNTHETIC-CSRF-TOKEN' }, body: '{}' });
  });
  await page.route(/\/odata\/v4\/settings\/set$/, async (route) => {
    const payload = route.request().postDataJSON();
    posts.push(payload);
    if (payload.name === 'snapshots.rollback_steps') {
      markRollbackStarted();
      await rollbackWaiting;
      await route.fulfill({ status: 400, contentType: 'application/json', body: JSON.stringify({ error: { message: 'The number of versions must be a whole number from 1 to 5' } }) });
      return;
    }
    rows = rows.map((setting) => setting.name === payload.name
      ? { ...setting, value: payload.value, is_default: false, changed_at: '2026-12-14T17:30:00Z' }
      : setting);
    await route.fulfill({ status: 204, body: '' });
  });

  const panel = await openAdminSettings(page, { catalogueRows: rows });
  const rollbackEditor = panel.getByRole('spinbutton', { name: 'New value (versions) for How many earlier versions an admin can go back to', exact: true });
  const retentionEditor = panel.getByRole('spinbutton', { name: 'New value (days) for Days to keep run problems and run logs', exact: true });
  await rollbackEditor.fill('4');
  await panel.getByRole('button', { name: 'Save change — How many earlier versions an admin can go back to', exact: true }).click();
  await rollbackStarted;

  await retentionEditor.fill('45');
  await panel.getByRole('button', { name: 'Save change — Days to keep run problems and run logs', exact: true }).click();
  await expect(panel.locator('.admin-settings-action-notice')).toContainText('was updated, but settings could not be refreshed');
  await expect(panel.getByRole('alert')).toContainText('Showing the last successfully loaded values');
  await expect(panel.locator('.admin-setting-card')).toHaveCount(5);
  await expect(rollbackEditor).toHaveValue('4');
  const retentionCard = panel.locator('.admin-setting-card[data-setting-name="diagnostics.retention_days"]');
  await expect(retentionCard.locator('.admin-setting-values div').nth(0).locator('dd')).toHaveText('30 days');

  await panel.getByRole('button', { name: 'Retry' }).click();
  await expect(panel.getByRole('alert')).toHaveCount(0);
  await expect(panel.locator('.admin-setting-card')).toHaveCount(5);
  await expect(retentionCard.locator('.admin-setting-values div').nth(0).locator('dd')).toHaveText('45 days');
  await expect(rollbackEditor).toHaveValue('4');

  releaseRollback();
  await expect(panel.getByRole('alert')).toHaveText('Could not update How many earlier versions an admin can go back to: The number of versions must be a whole number from 1 to 5');
  await expect(rollbackEditor).toHaveValue('4');
  await expect(retentionCard.locator('.admin-setting-values div').nth(0).locator('dd')).toHaveText('45 days');
  expect(listCalls).toBe(3);
  expect(posts).toEqual([
    { name: 'snapshots.rollback_steps', value: '4' },
    { name: 'diagnostics.retention_days', value: '45' },
  ]);
});

test('all six registry definitions render purpose-built editors grouped by their service group', async ({ page }) => {
  const six = [
    ...settings,
    {
      name: 'diagnostics.record_detail_roles', group: 'Diagnostics',
      label: 'Roles that may see record-level run problems and download the run log',
      help: 'App roles (viewer, analyst, technical, admin) allowed to see document-level run problems and download the run log.',
      value: '["technical","admin"]', default_value: '["technical","admin"]', is_default: true, changed_at: null,
      editable: true, consumer_status: 'verified',
    },
    {
      name: 'diagnostics.retention_days', group: 'Diagnostics', label: 'Days to keep run problems and run logs',
      help: 'Run problems and run logs older than this many days are removed by the retention clean-up. 1 to 365.',
      value: '30', default_value: '30', is_default: true, changed_at: null,
      editable: true, consumer_status: 'verified',
    },
  ];
  await mockSettings(page, { response: { value: six } });
  const panel = await openAdminSettings(page, { catalogueRows: six });
  await expect(panel.getByRole('heading', { name: 'Diagnostics', exact: true })).toBeVisible();
  await expect(panel.locator('.admin-setting-card')).toHaveCount(6);
  await expect(panel.getByRole('textbox', { name: /JSON text/ })).toHaveCount(0);
  await expect(panel.getByRole('spinbutton')).toHaveCount(2);
  await expect(panel.locator('.admin-setting-card.is-quarantined')).toHaveCount(3);
  await expect(panel.getByText('This setting is not currently applied to reports.', { exact: true })).toHaveCount(3);

  const retention = panel.getByRole('spinbutton', { name: 'New value (days) for Days to keep run problems and run logs', exact: true });
  await expect(retention).toHaveValue('30');
  await expect(retention).toHaveAttribute('min', '1');
  await expect(retention).toHaveAttribute('max', '365');

  const rollback = panel.getByRole('spinbutton', { name: 'New value (versions) for How many earlier versions an admin can go back to', exact: true });
  await expect(rollback).toHaveValue('2');
  await expect(rollback).toHaveAttribute('min', '1');
  await expect(rollback).toHaveAttribute('max', '5');

  const roles = panel.getByRole('group', { name: 'New value for Roles that may see record-level run problems and download the run log', exact: true });
  for (const role of ['Viewer', 'Analyst', 'Technical', 'Admin']) {
    await expect(roles.getByRole('checkbox', { name: role, exact: true })).toHaveCount(1);
  }
  await expect(roles.getByRole('checkbox', { name: 'Technical', exact: true })).toBeChecked();
  await expect(roles.getByRole('checkbox', { name: 'Admin', exact: true })).toBeChecked();
  await expect(roles.getByRole('checkbox', { name: 'Viewer', exact: true })).not.toBeChecked();
  await expect(roles.getByRole('checkbox', { name: 'Analyst', exact: true })).not.toBeChecked();
});

test('empty list validation keeps the draft, Cancel restores it, and a saved result can be cleared', async ({ page }) => {
  const rolesRow = {
    name: 'diagnostics.record_detail_roles', group: 'Diagnostics',
    label: 'Roles that may see record-level run problems and download the run log',
    help: 'App roles (viewer, analyst, technical, admin) allowed to see document-level run problems and download the run log.',
    value: '["technical","admin"]', default_value: '["technical","admin"]', is_default: true, changed_at: null,
    editable: true, consumer_status: 'verified',
  };
  let rows = [...settings.map((setting) => ({ ...setting })), rolesRow];
  const posts = [];
  await page.route(/\/odata\/v4\/settings\/list\(\)$/, async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ value: rows }) });
  });
  await page.route(/\/odata\/v4\/settings\/$/, async (route) => {
    await route.fulfill({ status: 200, headers: { 'x-csrf-token': 'SYNTHETIC-CSRF-TOKEN' }, body: '{}' });
  });
  await page.route(/\/odata\/v4\/settings\/set$/, async (route) => {
    const payload = route.request().postDataJSON();
    posts.push(payload);
    rows = rows.map((setting) => setting.name === payload.name
      ? { ...setting, value: payload.value, is_default: false, changed_at: '2026-12-14T18:00:00Z' }
      : setting);
    await route.fulfill({ status: 204, body: '' });
  });

  const panel = await openAdminSettings(page, { catalogueRows: rows });
  const card = panel.locator('.admin-setting-card[data-setting-name="diagnostics.record_detail_roles"]');
  const technical = card.getByRole('checkbox', { name: 'Technical', exact: true });
  const admin = card.getByRole('checkbox', { name: 'Admin', exact: true });
  const analyst = card.getByRole('checkbox', { name: 'Analyst', exact: true });
  const save = panel.getByRole('button', { name: 'Save change — Roles that may see record-level run problems and download the run log', exact: true });
  const cancel = panel.getByRole('button', { name: 'Cancel changes — Roles that may see record-level run problems and download the run log', exact: true });

  await technical.uncheck();
  await admin.uncheck();
  await save.click();
  await expect(card.getByRole('alert')).toHaveText('Record-detail roles must be a non-empty list of words');
  await expect(technical).not.toBeChecked();
  await expect(cancel).toBeEnabled();
  expect(posts).toHaveLength(0);

  await cancel.click();
  await expect(card.getByRole('alert')).toHaveCount(0);
  await expect(technical).toBeChecked();
  await expect(admin).toBeChecked();
  await expect(cancel).toBeDisabled();

  await analyst.check();
  await save.click();
  await expect(panel.locator('.admin-settings-action-notice')).toContainText('Roles that may see record-level run problems and download the run log was saved');
  expect(posts).toEqual([{ name: 'diagnostics.record_detail_roles', value: '["analyst","technical","admin"]' }]);

  await panel.getByRole('button', { name: 'Clear message', exact: true }).click();
  await expect(panel.locator('.admin-settings-action-notice')).toHaveCount(0);

  const updated = panel.locator('.admin-setting-card[data-setting-name="diagnostics.record_detail_roles"]');
  await updated.getByRole('checkbox', { name: 'Analyst', exact: true }).uncheck();
  await updated.getByRole('checkbox', { name: 'Technical', exact: true }).uncheck();
  await updated.getByRole('checkbox', { name: 'Admin', exact: true }).uncheck();
  await save.click();
  await expect(updated.getByRole('alert')).toHaveText('Record-detail roles must be a non-empty list of words');
  expect(posts).toHaveLength(1);
  await updated.getByRole('button', { name: 'Cancel changes — Roles that may see record-level run problems and download the run log', exact: true }).click();
  await expect(updated.getByRole('checkbox', { name: 'Analyst', exact: true })).toBeChecked();
  await expect(updated.getByRole('checkbox', { name: 'Technical', exact: true })).toBeChecked();
  await expect(updated.getByRole('checkbox', { name: 'Admin', exact: true })).toBeChecked();
  await expect(updated.getByRole('alert')).toHaveCount(0);
});

test('loading and empty responses do not invent setting rows or values', async ({ page }) => {
  let release;
  let markStarted;
  const started = new Promise((resolve) => { markStarted = resolve; });
  const waiting = new Promise((resolve) => { release = resolve; });
  await page.route(/\/odata\/v4\/settings\/list\(\)$/, async (route) => {
    markStarted();
    await waiting;
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ value: [] }) });
  });
  const panel = await openAdminSettings(page);
  await expect(panel.getByRole('status')).toHaveText('Loading settings…');
  await started;
  release();
  await expect(panel.getByRole('status')).toContainText('No settings were returned');
  await expect(panel.getByRole('status')).toContainText('unknown');
  await expect(panel.getByText('$0')).toHaveCount(0);
  await expect(panel.locator('.admin-setting-card')).toHaveCount(0);
});

test('ordinary service errors show retry and recover without write requests', async ({ page }) => {
  const requests = await mockSettings(page, { failOnce: true });
  const settingsRequests = [];
  page.on('request', (request) => {
    if (request.url().includes('/odata/v4/settings/')) settingsRequests.push(request.url());
  });
  const panel = await openAdminSettings(page);
  await expect(panel.getByRole('alert')).toContainText('Synthetic settings service unavailable');
  await panel.getByRole('button', { name: 'Retry' }).click();
  await expect(panel.locator('.admin-setting-card')).toHaveCount(4);
  expect(requests).toHaveLength(2);
  expect(settingsRequests.every((url) => url.includes('/list()'))).toBe(true);
});
