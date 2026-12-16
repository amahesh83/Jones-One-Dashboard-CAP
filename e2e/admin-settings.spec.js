import { expect, test } from '@playwright/test';
import axe from 'axe-core';

const settings = [
  {
    name: 'timing.overdue_tolerance_days', group: 'Delivery timing',
    label: 'Days a delivery may be late before it counts as overdue',
    help: 'A delivery is overdue only when it is later than this many whole days. Equal is not overdue. 0 to 30.',
    value: '5', default_value: '3', is_default: false, changed_by: 'PRIVATE-SYNTHETIC-CHANGED-BY', changed_at: '2026-12-01T09:00:00Z',
  },
  {
    name: 'committed.categories', group: 'Committed', label: 'Order types that count as committed',
    help: 'Purchase orders always make sense here; scheduling agreements can be added.',
    value: '["PO"]', default_value: '["PO"]', is_default: true, changed_by: 'PRIVATE-SYNTHETIC-CHANGED-BY', changed_at: null,
  },
  {
    name: 'committed.included_states', group: 'Committed', label: 'Order line states that count as committed',
    help: 'Active lines always count. Blocked and not yet released lines can be added.',
    value: '["ACTIVE"]', default_value: '["ACTIVE"]', is_default: true, changed_by: 'PRIVATE-SYNTHETIC-CHANGED-BY', changed_at: null,
  },
  {
    name: 'snapshots.rollback_steps', group: 'Snapshots', label: 'How many earlier versions an admin can go back to',
    help: 'After each new version goes live, an admin can go back this many versions, one at a time. Versions are never deleted.',
    value: '2', default_value: '2', is_default: true, changed_by: 'PRIVATE-SYNTHETIC-CHANGED-BY', changed_at: null,
  },
];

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
async function openAdminSettings(page) {
  await mockMyAccess(page);
  await page.goto('/');
  await expect(page.getByText('Unaudited management information')).toBeVisible();
  await page.getByRole('navigation', { name: 'Primary' }).getByRole('button', { name: 'Admin' }).click();
  await page.getByRole('navigation', { name: 'Admin sections' }).getByRole('button', { name: 'Admin Settings', exact: true }).click();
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

  const changed = panel.locator('.admin-setting-card').filter({ hasText: 'timing.overdue_tolerance_days' });
  await expect(changed.getByRole('heading', { name: 'Days a delivery may be late before it counts as overdue' })).toBeVisible();
  await expect(changed.getByText('A delivery is overdue only when it is later than this many whole days. Equal is not overdue. 0 to 30.')).toBeVisible();
  await expect(changed.locator('.admin-setting-values div').nth(0).locator('dd')).toHaveText('5');
  await expect(changed.locator('.admin-setting-values div').nth(1).locator('dd')).toHaveText('3');
  await expect(changed.getByText('Changed', { exact: true })).toBeVisible();
  await expect(changed.getByText('2026-12-01T09:00:00Z')).toBeVisible();

  const defaulted = panel.locator('.admin-setting-card').filter({ hasText: 'committed.categories' });
  await expect(defaulted.locator('.admin-setting-values div').nth(0).locator('dd')).toHaveText('["PO"]');
  await expect(defaulted.locator('.admin-setting-values div').nth(1).locator('dd')).toHaveText('["PO"]');
  await expect(defaulted.getByText('Using default', { exact: true })).toBeVisible();
  await expect(defaulted.getByText('Not available', { exact: true })).toBeVisible();
  await expect(panel.getByText('PRIVATE-SYNTHETIC-CHANGED-BY')).toHaveCount(0);
  await expect(panel.getByRole('textbox', { name: /New value \(JSON text\) for/ })).toHaveCount(4);
  await expect(panel.getByRole('button', { name: /^Save change — / })).toHaveCount(4);
  await expect(panel.getByRole('button', { name: /^Reset to default — / })).toHaveCount(4);
  for (const setting of settings) {
    await expect(panel.getByRole('button', { name: `Save change — ${setting.label}`, exact: true })).toHaveCount(1);
    await expect(panel.getByRole('button', { name: `Reset to default — ${setting.label}`, exact: true })).toHaveCount(1);
  }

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
  const card = panel.locator('.admin-setting-card').filter({ hasText: 'committed.categories' });
  await card.getByRole('textbox', { name: /New value/ }).fill('["PO","SCHEDULING_AGREEMENT"]');
  const save = panel.getByRole('button', { name: 'Save change — Order types that count as committed', exact: true });
  await save.focus();
  await page.keyboard.press('Enter');
  await refreshStarted;
  await expect(panel.locator('.admin-settings-status')).toHaveText('Loading settings…');
  await expect(panel.getByRole('button', { name: 'Refresh settings' })).toBeFocused();
  releaseRefresh();
  await expect(panel.locator('.admin-settings-action-notice')).toContainText('Order types that count as committed was saved');
  const updated = panel.locator('.admin-setting-card').filter({ hasText: 'committed.categories' });
  await expect(updated.locator('.admin-setting-values div').nth(0).locator('dd')).toHaveText('["PO","SCHEDULING_AGREEMENT"]');
  await expect(updated.getByText('Changed', { exact: true })).toBeVisible();
  await expect(updated.getByRole('textbox', { name: /New value/ })).toBeFocused();

  expect(listCount).toBe(2);
  expect(tokenCount).toBe(1);
  expect(posts).toHaveLength(1);
  expect(posts[0].method).toBe('POST');
  expect(posts[0].headers['x-csrf-token']).toBe('SYNTHETIC-CSRF-TOKEN');
  expect(posts[0].headers.cookie).toContain('settings-session=synthetic-cookie');
  expect(posts[0].headers['content-type']).toContain('application/json');
  expect(posts[0].body).toEqual({ name: 'committed.categories', value: '["PO","SCHEDULING_AGREEMENT"]' });
});

test('reset requires confirmation and refreshes the exact returned default; dismissal sends no action', async ({ page }) => {
  let rows = settings.map((setting) => ({ ...setting }));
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
  const card = panel.locator('.admin-setting-card').filter({ hasText: 'timing.overdue_tolerance_days' });
  const reset = panel.getByRole('button', { name: 'Reset to default — Days a delivery may be late before it counts as overdue', exact: true });
  page.once('dialog', (dialog) => dialog.dismiss());
  await reset.click();
  await expect(card.getByRole('textbox', { name: /New value/ })).toBeVisible();
  expect(posts).toHaveLength(0);

  page.once('dialog', async (dialog) => {
    expect(dialog.message()).toContain('Reset “Days a delivery may be late before it counts as overdue” to its service default?');
    await dialog.accept();
  });
  await reset.click();
  await expect(panel.locator('.admin-settings-action-notice')).toContainText('Days a delivery may be late before it counts as overdue was reset');
  const refreshed = panel.locator('.admin-setting-card').filter({ hasText: 'timing.overdue_tolerance_days' });
  await expect(refreshed.locator('.admin-setting-values div').nth(0).locator('dd')).toHaveText('3');
  await expect(refreshed.getByText('Using default', { exact: true })).toBeVisible();
  expect(posts).toEqual([{ name: 'timing.overdue_tolerance_days' }]);
  expect(postHeaders[0]['x-csrf-token']).toBe('SYNTHETIC-CSRF-TOKEN');
});

test('failed validation keeps the entered JSON text and reports the service error', async ({ page }) => {
  let listCount = 0;
  await page.route(/\/odata\/v4\/settings\/list\(\)$/, async (route) => {
    listCount += 1;
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ value: settings }) });
  });
  await page.route(/\/odata\/v4\/settings\/$/, async (route) => {
    await route.fulfill({ status: 200, headers: { 'x-csrf-token': 'SYNTHETIC-CSRF-TOKEN' }, body: '{}' });
  });
  await page.route(/\/odata\/v4\/settings\/set$/, async (route) => {
    expect(route.request().postDataJSON()).toEqual({ name: 'timing.overdue_tolerance_days', value: '-1' });
    await route.fulfill({ status: 400, contentType: 'application/json', body: JSON.stringify({ error: { message: 'The tolerance must be a whole number of days from 0 to 30' } }) });
  });

  const panel = await openAdminSettings(page);
  const card = panel.locator('.admin-setting-card').filter({ hasText: 'timing.overdue_tolerance_days' });
  const editor = card.getByRole('textbox', { name: /New value/ });
  await editor.fill('-1');
  await panel.getByRole('button', { name: 'Save change — Days a delivery may be late before it counts as overdue', exact: true }).click();
  await expect(card.getByRole('alert')).toHaveText('Could not update Days a delivery may be late before it counts as overdue: The tolerance must be a whole number of days from 0 to 30');
  await expect(editor).toHaveValue('-1');
  await expect(card.getByText('5', { exact: true })).toBeVisible();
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
  const card = panel.locator('.admin-setting-card').filter({ hasText: 'timing.overdue_tolerance_days' });
  await card.getByRole('textbox', { name: /New value/ }).fill('6');
  await panel.getByRole('button', { name: 'Save change — Days a delivery may be late before it counts as overdue', exact: true }).click();
  await expect(card.getByRole('alert')).toContainText('Could not update Days a delivery may be late before it counts as overdue: The service did not return a CSRF token. No setting change was sent.');
  await expect(card.getByRole('textbox', { name: /New value/ })).toHaveValue('6');
  expect(posts).toHaveLength(0);
});

test('a successful change preserves another setting draft and its delayed validation error', async ({ page }) => {
  let rows = settings.map((setting) => ({ ...setting }));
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

  const panel = await openAdminSettings(page);
  const rollbackEditor = panel.getByRole('textbox', { name: 'New value (JSON text) for How many earlier versions an admin can go back to', exact: true });
  const deliveryEditor = panel.getByRole('textbox', { name: 'New value (JSON text) for Days a delivery may be late before it counts as overdue', exact: true });
  await rollbackEditor.fill('-1');
  await panel.getByRole('button', { name: 'Save change — How many earlier versions an admin can go back to', exact: true }).click();
  await rollbackStarted;

  await deliveryEditor.fill('6');
  await panel.getByRole('button', { name: 'Save change — Days a delivery may be late before it counts as overdue', exact: true }).click();
  await expect(panel.locator('.admin-settings-action-notice')).toContainText('was updated, but settings could not be refreshed');
  await expect(panel.getByRole('alert')).toContainText('Showing the last successfully loaded values');
  await expect(panel.locator('.admin-setting-card')).toHaveCount(4);
  await expect(rollbackEditor).toHaveValue('-1');
  const deliveryCard = panel.locator('.admin-setting-card').filter({ hasText: 'timing.overdue_tolerance_days' });
  await expect(deliveryCard.locator('.admin-setting-values div').nth(0).locator('dd')).toHaveText('5');

  await panel.getByRole('button', { name: 'Retry' }).click();
  await expect(panel.getByRole('alert')).toHaveCount(0);
  await expect(panel.locator('.admin-setting-card')).toHaveCount(4);
  await expect(deliveryCard.locator('.admin-setting-values div').nth(0).locator('dd')).toHaveText('6');
  await expect(rollbackEditor).toHaveValue('-1');

  releaseRollback();
  await expect(panel.getByRole('alert')).toHaveText('Could not update How many earlier versions an admin can go back to: The number of versions must be a whole number from 1 to 5');
  await expect(rollbackEditor).toHaveValue('-1');
  await expect(deliveryCard.locator('.admin-setting-values div').nth(0).locator('dd')).toHaveText('6');
  expect(listCalls).toBe(3);
  expect(posts).toEqual([
    { name: 'snapshots.rollback_steps', value: '-1' },
    { name: 'timing.overdue_tolerance_days', value: '6' },
  ]);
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
