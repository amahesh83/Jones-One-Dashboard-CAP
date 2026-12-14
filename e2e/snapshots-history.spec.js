import { expect, test } from '@playwright/test';
import axe from 'axe-core';

const overview = [
  { measure: 'invoiced', live_version: 7, live_since: '2026-12-10T08:15:00Z', previous_version: 6, rollback_targets: [6, 5], can_roll_back: true },
  { measure: 'paid', live_version: 2, live_since: null, previous_version: null, rollback_targets: [], can_roll_back: false },
];

const versions = [
  { measure: 'invoiced', version: 7, status: 'checked', problem: null, staged_at: '2026-12-10T08:10:00Z', loaded_at: null, is_live: true, is_previous: false, is_rollback_target: false },
  { measure: 'invoiced', version: 6, status: 'failed', problem: 'Invoiced, Paid', staged_at: '2026-12-09T08:10:00Z', loaded_at: '2026-12-09T07:50:00Z', is_live: false, is_previous: true, is_rollback_target: true },
];

async function openSnapshots(page, dates = false) {
  await page.goto('/');
  await expect(page.getByText('Unaudited management information')).toBeVisible();
  await page.getByRole('checkbox', { name: 'S001', exact: true }).check();
  if (dates) {
    await page.getByLabel('Posted from').fill('2026-01-01');
    await page.getByLabel('Posted to').fill('2026-01-31');
  }
  await page.getByRole('button', { name: 'Show' }).click();
  await page.getByRole('button', { name: 'Snapshots', exact: true }).click();
  return page.getByRole('region', { name: 'Snapshots history' });
}

async function violations(panel) {
  return panel.evaluate(async (element) => {
    const result = await element.ownerDocument.defaultView.axe.run(element);
    return result.violations.map(({ id, impact, help, nodes }) => ({ id, impact, help, targets: nodes.map((node) => node.target) }));
  });
}

test('shows global publication summary and only loads history for the selected measure', async ({ page }) => {
  const requests = [];
  await page.route(/\/odata\/v4\/snapshots\/overview\(\)/, async (route) => {
    requests.push(route.request().url());
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ value: overview }) });
  });
  await page.route(/\/odata\/v4\/snapshots\/versions\(/, async (route) => {
    requests.push(route.request().url());
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ value: versions }) });
  });

  const panel = await openSnapshots(page, true);
  await expect(panel.getByText('Admin-only snapshot history · controlled rollback')).toBeVisible();
  await expect(panel.getByText(/Dashboard company and posting-date selections do not filter/)).toBeVisible();
  await expect(panel.getByText(/not SAP or Finance certification/)).toBeVisible();
  await expect(panel.getByText(/group names, not amounts/)).toBeVisible();
  await expect(panel.getByRole('row', { name: /invoiced 7 2026-12-10T08:15:00Z View versions for invoiced/ })).toBeVisible();
  await expect(panel.getByRole('row', { name: /paid 2 Not available View versions for paid/ })).toBeVisible();
  expect(requests).toHaveLength(1);
  expect(requests[0]).toMatch(/\/odata\/v4\/snapshots\/overview\(\)$/);
  expect(requests[0]).not.toMatch(/[?&](?:companies|date_from|date_to|\$filter)=/);

  const viewInvoiced = panel.getByRole('button', { name: 'View versions for invoiced' });
  await viewInvoiced.focus();
  await page.keyboard.press('Enter');
  const history = panel.getByRole('region', { name: 'invoiced version history table' });
  await expect(history.getByRole('row', { name: /7 checked Not available 2026-12-10T08:10:00Z Not available Yes/ })).toBeVisible();
  await expect(history.getByRole('row', { name: /6 failed Invoiced, Paid 2026-12-09T08:10:00Z 2026-12-09T07:50:00Z No/ })).toBeVisible();
  expect(requests).toHaveLength(2);
  expect(requests[1]).toContain("measure='invoiced'");
  expect(requests[1]).not.toMatch(/[?&](?:companies|date_from|date_to|\$filter)=/);
  await expect(panel.getByRole('button', { name: 'Rollback invoiced to version 6' })).toBeVisible();
  await expect(panel.getByRole('button', { name: /Rollback paid/ })).toHaveCount(0);
  await expect(panel.getByText(/\$\s?\d|\b(?:USD|EUR|GBP)\s?\d/i)).toHaveCount(0);

  await page.addScriptTag({ content: axe.source });
  expect(await violations(panel)).toEqual([]);
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    expect(await panel.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
    const table = history;
    await table.evaluate((element) => { element.scrollLeft = 0; });
    await table.focus();
    await table.press('ArrowRight');
    expect(await table.evaluate((element) => element.scrollLeft)).toBeGreaterThan(0);
    await page.screenshot({ path: `test-results/snapshots-${width}-light.png` });
  }
  expect(await violations(panel)).toEqual([]);
  await page.getByRole('button', { name: 'Switch to dark theme' }).click();
  expect(await violations(panel)).toEqual([]);
  await page.screenshot({ path: 'test-results/snapshots-320-dark.png' });
});

test('cancel and Escape do not post; confirmed rollback sends CSRF action and refreshes overview and history', async ({ page }) => {
  let liveVersion = 7;
  let overviewCalls = 0;
  let versionCalls = 0;
  const tokenCalls = [];
  const actions = [];
  let releaseAction;
  let markActionStarted;
  const actionGate = new Promise((resolve) => { releaseAction = resolve; });
  const actionStarted = new Promise((resolve) => { markActionStarted = resolve; });
  const overviewRows = () => [{
    measure: 'invoiced', live_version: liveVersion, live_since: `2026-12-${String(liveVersion).padStart(2, '0')}T08:15:00Z`,
    previous_version: liveVersion - 1, rollback_targets: [liveVersion - 1], can_roll_back: true,
  }];
  const historyRows = () => [
    { measure: 'invoiced', version: liveVersion, status: 'checked', problem: null, staged_at: '2026-12-10T08:10:00Z', loaded_at: null, is_live: true, is_previous: false, is_rollback_target: false },
    { measure: 'invoiced', version: liveVersion - 1, status: 'failed', problem: 'Invoiced', staged_at: '2026-12-09T08:10:00Z', loaded_at: null, is_live: false, is_previous: true, is_rollback_target: true },
  ];
  await page.route(/\/odata\/v4\/snapshots\/overview\(\)/, async (route) => {
    overviewCalls += 1;
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ value: overviewRows() }) });
  });
  await page.route(/\/odata\/v4\/snapshots\/versions\(/, async (route) => {
    versionCalls += 1;
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ value: historyRows() }) });
  });
  await page.route(/\/odata\/v4\/snapshots\/$/, async (route) => {
    tokenCalls.push({ method: route.request().method(), token: route.request().headers()['x-csrf-token'] });
    await route.fulfill({ status: 200, headers: { 'x-csrf-token': 'SYNTHETIC-SNAPSHOTS-TOKEN' }, body: '{}' });
  });
  await page.route(/\/odata\/v4\/snapshots\/rollbackMeasure$/, async (route) => {
    actions.push({ method: route.request().method(), body: route.request().postDataJSON(), token: route.request().headers()['x-csrf-token'] });
    markActionStarted();
    await actionGate;
    liveVersion = 6;
    await route.fulfill({ status: 204, body: '' });
  });

  const panel = await openSnapshots(page);
  await panel.getByRole('button', { name: 'View versions for invoiced' }).click();
  const rollbackButton = panel.getByRole('button', { name: 'Rollback invoiced to version 6' });
  await rollbackButton.click();
  const dialog = page.getByRole('dialog', { name: 'Confirm rollback for invoiced' });
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText('Current live version: 7');
  await expect(dialog).toContainText('Next rollback target: 6');
  await expect(dialog).toContainText('does not delete versions or their history');
  await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeFocused();
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toBeHidden();
  await expect(rollbackButton).toBeFocused();
  expect(actions).toHaveLength(0);
  expect(tokenCalls).toHaveLength(0);

  await rollbackButton.click();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(rollbackButton).toBeFocused();
  expect(actions).toHaveLength(0);
  expect(tokenCalls).toHaveLength(0);

  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    await rollbackButton.click();
    await expect(dialog).toBeVisible();
    const bounds = await dialog.evaluate((element) => {
      const rect = element.getBoundingClientRect();
      return { left: rect.left, right: rect.right, width: rect.width };
    });
    expect(bounds.left).toBeGreaterThanOrEqual(0);
    expect(bounds.right).toBeLessThanOrEqual(width);
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
  }
  await page.setViewportSize({ width: 1280, height: 844 });
  await rollbackButton.click();
  const confirm = dialog.getByRole('button', { name: 'Confirm rollback' });
  await expect(confirm).toBeVisible();
  await confirm.focus();
  await page.keyboard.press('Enter');
  await actionStarted;
  await expect(dialog.getByRole('button', { name: 'Submitting…' })).toBeDisabled();
  expect(actions).toEqual([{ method: 'POST', body: { measure: 'invoiced' }, token: 'SYNTHETIC-SNAPSHOTS-TOKEN' }]);
  expect(tokenCalls).toEqual([{ method: 'GET', token: 'Fetch' }]);
  expect(overviewCalls).toBe(2);
  expect(versionCalls).toBe(1);
  releaseAction();
  await expect(dialog).toBeHidden();
  await expect(panel.getByRole('status').filter({ hasText: 'Rollback action succeeded for invoiced' }))
    .toContainText('after the displayed target was rechecked');
  await expect(panel.getByRole('row', { name: /invoiced 6 2026-12-06/ })).toBeVisible();
  const history = panel.getByRole('region', { name: 'invoiced version history table' });
  await expect(history.getByRole('row', { name: /6 checked/ })).toContainText('Yes');
  await expect(history.getByRole('row', { name: /5 failed/ })).toContainText('No');
  await expect(panel.getByRole('button', { name: 'Rollback invoiced to version 5' })).toBeVisible();
  expect(overviewCalls).toBe(3);
  expect(versionCalls).toBe(2);
});

test('does not send rollback when the confirmed live and target versions changed', async ({ page }) => {
  let liveVersion = 7;
  let overviewCalls = 0;
  let versionCalls = 0;
  const actions = [];
  const overviewRows = () => [{
    measure: 'invoiced', live_version: liveVersion, live_since: null,
    previous_version: liveVersion - 1, rollback_targets: [liveVersion - 1], can_roll_back: true,
  }];
  const historyRows = () => [{
    measure: 'invoiced', version: liveVersion, status: 'checked', problem: null, staged_at: null,
    loaded_at: null, is_live: true, is_previous: false, is_rollback_target: false,
  }];
  await page.route(/\/odata\/v4\/snapshots\/overview\(\)/, async (route) => {
    overviewCalls += 1;
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ value: overviewRows() }) });
  });
  await page.route(/\/odata\/v4\/snapshots\/versions\(/, async (route) => {
    versionCalls += 1;
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ value: historyRows() }) });
  });
  await page.route(/\/odata\/v4\/snapshots\/rollbackMeasure$/, async (route) => {
    actions.push(route.request().postDataJSON());
    await route.fulfill({ status: 204, body: '' });
  });

  const panel = await openSnapshots(page);
  await panel.getByRole('button', { name: 'View versions for invoiced' }).click();
  await panel.getByRole('button', { name: 'Rollback invoiced to version 6' }).click();
  const dialog = page.getByRole('dialog', { name: 'Confirm rollback for invoiced' });
  await expect(dialog).toContainText('Current live version: 7');
  await expect(dialog).toContainText('Next rollback target: 6');

  // A publication lands after the confirmation opens but before Confirm is pressed.
  liveVersion = 8;
  await dialog.getByRole('button', { name: 'Confirm rollback' }).click();

  await expect(dialog).toBeHidden();
  await expect(panel.getByRole('alert')).toContainText('changed');
  await expect(panel.getByRole('alert')).toContainText('Current service target: 8 → 7');
  await expect(panel.getByRole('alert')).toContainText('No rollback was sent');
  await expect(panel.getByRole('row', { name: /invoiced 8/ })).toBeVisible();
  await expect(panel.getByRole('button', { name: 'Rollback invoiced to version 7' })).toBeVisible();
  expect(actions).toEqual([]);
  expect(overviewCalls).toBe(3); // initial, preflight, refreshed display
  expect(versionCalls).toBe(2); // selected history, refreshed history

  await panel.getByRole('button', { name: 'Rollback invoiced to version 7' }).click();
  await expect(dialog).toContainText('Current live version: 8');
  await expect(dialog).toContainText('Next rollback target: 7');
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  expect(actions).toEqual([]);
});

test('409 refusal refreshes live version/history and removes stale rollback eligibility', async ({ page }) => {
  let liveVersion = 7;
  let eligible = true;
  let overviewCalls = 0;
  let versionCalls = 0;
  const actions = [];
  const overviewRows = () => [{
    measure: 'invoiced', live_version: liveVersion, live_since: null, previous_version: eligible ? 6 : null,
    rollback_targets: eligible ? [6] : [], can_roll_back: eligible,
  }];
  const historyRows = () => [{
    measure: 'invoiced', version: liveVersion, status: 'checked', problem: null, staged_at: null,
    loaded_at: null, is_live: true, is_previous: false, is_rollback_target: false,
  }];
  await page.route(/\/odata\/v4\/snapshots\/overview\(\)/, async (route) => {
    overviewCalls += 1;
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ value: overviewRows() }) });
  });
  await page.route(/\/odata\/v4\/snapshots\/versions\(/, async (route) => {
    versionCalls += 1;
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ value: historyRows() }) });
  });
  await page.route(/\/odata\/v4\/snapshots\/$/, async (route) => {
    await route.fulfill({ status: 200, headers: { 'x-csrf-token': 'SYNTHETIC-SNAPSHOTS-TOKEN' }, body: '{}' });
  });
  await page.route(/\/odata\/v4\/snapshots\/rollbackMeasure$/, async (route) => {
    actions.push(route.request().postDataJSON());
    liveVersion = 8;
    eligible = false;
    await route.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ error: { message: 'Live snapshot changed before rollback.' } }) });
  });
  const panel = await openSnapshots(page);
  await panel.getByRole('button', { name: 'View versions for invoiced' }).click();
  await panel.getByRole('button', { name: 'Rollback invoiced to version 6' }).click();
  const dialog = page.getByRole('dialog', { name: 'Confirm rollback for invoiced' });
  await dialog.getByRole('button', { name: 'Confirm rollback' }).click();
  await expect(panel.getByRole('alert')).toContainText('was refused because the snapshot changed');
  await expect(panel.getByRole('alert')).toContainText('Live snapshot changed before rollback.');
  await expect(panel.getByRole('row', { name: /invoiced 8/ })).toBeVisible();
  await expect(panel.getByRole('button', { name: /Rollback invoiced/ })).toHaveCount(0);
  await expect(panel.getByRole('region', { name: 'invoiced version history table' }).getByRole('row', { name: /8 checked/ })).toContainText('Yes');
  await expect(panel.getByRole('status')).toHaveCount(0);
  expect(actions).toEqual([{ measure: 'invoiced' }]);
  expect(overviewCalls).toBe(3);
  expect(versionCalls).toBe(2);
});

test('loading and empty overview stay distinct from zero or invented unpublished rows', async ({ page }) => {
  let release;
  let markStarted;
  const started = new Promise((resolve) => { markStarted = resolve; });
  const waiting = new Promise((resolve) => { release = resolve; });
  await page.route(/\/odata\/v4\/snapshots\/overview\(\)/, async (route) => {
    markStarted();
    await waiting;
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ value: [] }) });
  });
  const panel = await openSnapshots(page);
  await expect(panel.getByRole('status')).toHaveText('Loading snapshot overview…');
  await started;
  release();
  await expect(panel.getByRole('status')).toContainText('No published measure snapshots are available');
  await expect(panel.getByRole('status')).toContainText('no published-version rows');
  await expect(panel.getByRole('button', { name: /View versions/ })).toHaveCount(0);
  await expect(panel.getByText('$0')).toHaveCount(0);
});

test('overview and version-history errors can be retried without stale rows', async ({ page }) => {
  let overviewCalls = 0;
  let versionCalls = 0;
  await page.route(/\/odata\/v4\/snapshots\/overview\(\)/, async (route) => {
    overviewCalls += 1;
    if (overviewCalls === 1) {
      await route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: { message: 'Synthetic unavailable' } }) });
      return;
    }
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ value: overview }) });
  });
  await page.route(/\/odata\/v4\/snapshots\/versions\(/, async (route) => {
    versionCalls += 1;
    if (versionCalls === 1) {
      await route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: { message: 'Synthetic history unavailable' } }) });
      return;
    }
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ value: versions }) });
  });

  const panel = await openSnapshots(page);
  await expect(panel.getByRole('alert')).toContainText('Synthetic unavailable');
  await panel.getByRole('button', { name: 'Retry' }).click();
  await expect(panel.getByRole('row', { name: /invoiced 7/ })).toBeVisible();
  await panel.getByRole('button', { name: 'View versions for invoiced' }).click();
  await expect(panel.getByRole('alert')).toContainText('Synthetic history unavailable');
  await panel.getByRole('button', { name: 'Retry' }).click();
  await expect(panel.getByRole('region', { name: 'invoiced version history table' }).getByRole('row', { name: /7 checked/ })).toBeVisible();
  expect(overviewCalls).toBe(2);
  expect(versionCalls).toBe(2);
});

test('either refresh action reloads overview and history without conflicting live versions', async ({ page }) => {
  let liveVersion = 7;
  let overviewCalls = 0;
  let versionCalls = 0;
  const historyRows = () => [
    { measure: 'invoiced', version: liveVersion, status: 'checked', problem: null, staged_at: '2026-12-10T08:10:00Z', loaded_at: null, is_live: true },
    { measure: 'invoiced', version: liveVersion - 1, status: 'failed', problem: 'Invoiced', staged_at: '2026-12-09T08:10:00Z', loaded_at: null, is_live: false },
  ];
  await page.route(/\/odata\/v4\/snapshots\/overview\(\)/, async (route) => {
    overviewCalls += 1;
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({
      value: [{ measure: 'invoiced', live_version: liveVersion, live_since: `2026-12-${String(liveVersion).padStart(2, '0')}T08:15:00Z` }],
    }) });
  });
  await page.route(/\/odata\/v4\/snapshots\/versions\(/, async (route) => {
    versionCalls += 1;
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ value: historyRows() }) });
  });

  const panel = await openSnapshots(page);
  await panel.getByRole('button', { name: 'View versions for invoiced' }).click();
  let overviewRow = panel.getByRole('row', { name: /invoiced 7/ });
  let versionTable = panel.getByRole('region', { name: 'invoiced version history table' });
  await expect(versionTable.getByRole('row', { name: /7 checked/ })).toContainText('Yes');

  liveVersion = 8;
  await panel.getByRole('button', { name: 'Refresh overview' }).click();
  await expect(panel.getByRole('row', { name: /invoiced 8/ })).toBeVisible();
  versionTable = panel.getByRole('region', { name: 'invoiced version history table' });
  await expect(versionTable.getByRole('row', { name: /8 checked/ })).toContainText('Yes');
  await expect(versionTable.getByRole('row', { name: /7 failed/ })).toContainText('No');

  liveVersion = 9;
  await panel.getByRole('button', { name: 'Refresh history' }).click();
  await expect(panel.getByRole('row', { name: /invoiced 9/ })).toBeVisible();
  versionTable = panel.getByRole('region', { name: 'invoiced version history table' });
  await expect(versionTable.getByRole('row', { name: /9 checked/ })).toContainText('Yes');
  await expect(versionTable.getByRole('row', { name: /8 failed/ })).toContainText('No');
  expect(overviewCalls).toBe(3);
  expect(versionCalls).toBe(3);
  await expect(overviewRow).toHaveCount(0);
});
