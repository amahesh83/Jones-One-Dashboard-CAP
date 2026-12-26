import { expect, test } from '@playwright/test';

// Company First scope: delayed myAccess/myCompanies restore never replaces an
// open draft, revoked saved scope fails closed (never All), the dialog
// validates/cancels/discards and stays reachable at phone widths. Synthetic
// fixtures only; controlled promise gates replace real auth expiry.
test.describe.configure({ timeout: 180_000 });

const COMPANIES = [
  { code: 'S001', name: 'Synthetic Company 01', currency: 'JPY' },
  { code: 'S002', name: 'Synthetic Company 02', currency: 'BHD' },
];

async function mockCompaniesAccess(page, { companies = COMPANIES, roles = ['DASH_Viewer'] } = {}) {
  await page.route(/\/odata\/v4\/companies\/myCompanies\(\)/, (route) => route.fulfill({
    json: { value: companies },
  }));
  await page.route(/\/odata\/v4\/companies\/myAccess\(\)/, (route) => route.fulfill({
    json: { roles },
  }));
}

function savedScope(page, companies = 'S002') {
  return page.evaluate((value) => {
    globalThis.sessionStorage.setItem('jod-scope-v1', JSON.stringify({
      companies: value, from: '', to: '', currency: 'company',
    }));
  }, companies);
}

function segmentValue(bar, index) {
  return bar.locator('.filter-segment-button').nth(index).locator('.filter-segment-value');
}

async function openFilters(page) {
  const bar = page.getByRole('region', { name: 'Report filters' });
  const edit = bar.getByRole('button', { name: 'Edit filters' });
  await expect(edit).toBeVisible();
  await edit.click();
  const dialog = page.getByRole('dialog', { name: 'Dashboard filters' });
  await expect(dialog).toBeVisible();
  return { bar, edit, dialog };
}

test('opening filters while saved-scope restore resolves never replaces or closes the user draft', async ({ page }) => {
  await page.route(/\/odata\/v4\/companies\/myCompanies\(\)/, (route) => route.fulfill({
    json: { value: COMPANIES },
  }));
  await page.goto('/#/home-classic');
  await expect(page.getByRole('heading', { name: 'Home', exact: true, level: 1 })).toBeVisible();
  await savedScope(page, 'S002');

  let releaseAccess;
  const gate = new Promise((resolve) => { releaseAccess = resolve; });
  let seenAccess;
  const accessSeen = new Promise((resolve) => { seenAccess = resolve; });
  await page.route(/\/odata\/v4\/companies\/myAccess\(\)/, async (route) => {
    seenAccess();
    await gate;
    await route.fulfill({ json: { roles: ['DASH_Viewer'] } });
  });

  await page.reload({ waitUntil: 'domcontentloaded' });
  await accessSeen;
  // Companies have loaded; the saved-scope restore is still waiting on myAccess.
  const { bar, edit, dialog } = await openFilters(page);
  const s001 = dialog.getByRole('checkbox', { name: /S001/ });
  await expect(s001).toBeVisible();
  await s001.check();
  await expect(dialog).toHaveAttribute('data-draft-touched', 'true');
  await expect(dialog.getByRole('checkbox', { name: /S002/ })).not.toBeChecked();

  releaseAccess();
  // The restore applies S002 to the shell, but the open draft stays S001 and
  // the dialog stays open.
  await expect.poll(() => segmentValue(bar, 0).innerText()).toBe('S002');
  await expect(dialog).toBeVisible();
  await expect(s001).toBeChecked();
  await expect(dialog.getByRole('checkbox', { name: /S002/ })).not.toBeChecked();

  // Cancel discards only the draft and restores the trigger; the applied
  // scope remains the restored S002. Reopening copies applied state again.
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(edit).toBeFocused();
  await expect(segmentValue(bar, 0)).toHaveText('S002');
  await edit.click();
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('checkbox', { name: /S002/ })).toBeChecked();
  await expect(dialog.getByRole('checkbox', { name: /S001/ })).not.toBeChecked();
});

test('revoked saved scope during delayed myCompanies fails closed and keeps an open draft', async ({ page }) => {
  await page.route(/\/odata\/v4\/companies\/myAccess\(\)/, (route) => route.fulfill({
    json: { roles: ['DASH_Viewer'] },
  }));
  await page.goto('/#/home-classic');
  await expect(page.getByRole('heading', { name: 'Home', exact: true, level: 1 })).toBeVisible();
  await savedScope(page, 'S002');

  let releaseCompanies;
  const gate = new Promise((resolve) => { releaseCompanies = resolve; });
  let seenCompanies;
  const companiesSeen = new Promise((resolve) => { seenCompanies = resolve; });
  await page.route(/\/odata\/v4\/companies\/myCompanies\(\)/, async (route) => {
    seenCompanies();
    await gate;
    await route.fulfill({ json: { value: [COMPANIES[0]] } });
  });
  const dataRequests = [];
  page.on('request', (request) => {
    if (request.url().includes('/odata/v4/')) dataRequests.push(decodeURIComponent(request.url()));
  });

  await page.reload({ waitUntil: 'domcontentloaded' });
  await companiesSeen;
  const { bar, edit, dialog } = await openFilters(page);
  await expect(dialog.getByText('Loading company codes…')).toBeVisible();

  releaseCompanies();
  const notice = page.locator('[data-scope-restore-error="true"]');
  await expect(notice).toBeVisible();
  await expect(notice).toContainText('no longer have access');
  expect(await page.evaluate(() => globalThis.sessionStorage.getItem('jod-scope-v1'))).toBeNull();

  // The open draft is not closed or rewritten by the failed restore; the
  // authorised list shows only S001 and empty is never All.
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('checkbox', { name: /S001/ })).toBeVisible();
  await expect(dialog.getByRole('checkbox', { name: /S002/ })).toHaveCount(0);
  await expect(dialog.getByRole('radio', { name: 'All companies' })).not.toBeChecked();
  await expect(dialog.getByRole('button', { name: 'Apply filters' })).toBeDisabled();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(edit).toBeFocused();
  await expect(segmentValue(bar, 0)).toHaveText('Not selected');
  await expect(page.locator('#main-content')).not.toContainText('All companies I can access');
  expect(dataRequests.filter((url) => /companies=all\b|companies['=,]S002|companies=S002\b/.test(url))).toEqual([]);
});

test('revoking companies refresh fails closed without replacing an open edited popover draft', async ({ page }) => {
  let companiesCalls = 0;
  let revoke = false;
  await page.route(/\/odata\/v4\/companies\/myCompanies\(\)/, async (route) => {
    companiesCalls += 1;
    await route.fulfill({ json: { value: revoke ? [COMPANIES[0]] : COMPANIES } });
  });
  await page.route(/\/odata\/v4\/companies\/myAccess\(\)/, (route) => route.fulfill({
    json: { roles: ['DASH_Viewer'] },
  }));
  await page.goto('/#/home-classic');
  await expect(page.getByRole('heading', { name: 'Home', exact: true, level: 1 })).toBeVisible();

  // Apply S002, then move to a route with the top-bar scope popover.
  const { bar, dialog } = await openFilters(page);
  await dialog.getByRole('checkbox', { name: /S002/ }).check();
  await dialog.getByRole('button', { name: 'Apply filters' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(segmentValue(bar, 0)).toHaveText('S002');
  await page.evaluate(() => { globalThis.location.hash = '#/report/invoiced'; });
  await expect(page.getByRole('heading', { name: 'Invoiced', exact: true, level: 1 })).toBeVisible();

  const scopeButton = page.locator('.scope-summary');
  await expect(scopeButton).toContainText('S002');
  await scopeButton.click();
  const popover = page.getByRole('dialog', { name: 'Report scope' });
  await expect(popover).toBeVisible();
  const s002 = popover.getByRole('checkbox', { name: /S002/ });
  const s001 = popover.getByRole('checkbox', { name: /S001/ });
  await expect(s002).toBeChecked();
  await s002.uncheck();
  await s001.check();
  await s001.focus();

  // Announce an access change; the refreshed company list no longer contains
  // S002. The applied view fails closed, but the open edited draft and focus
  // survive (the popover is not closed or overwritten).
  const callsBeforeRefresh = companiesCalls;
  revoke = true;
  await page.evaluate(() => globalThis.dispatchEvent(new globalThis.Event('jod:access-changed')));
  await expect.poll(() => companiesCalls).toBeGreaterThan(callsBeforeRefresh);
  const notice = page.locator('[data-scope-restore-error="true"]');
  await expect(notice).toBeVisible();
  await expect(notice).toContainText('no longer have access');
  expect(await page.evaluate(() => globalThis.sessionStorage.getItem('jod-scope-v1'))).toBeNull();
  await expect(popover).toBeVisible();
  await expect(popover.getByRole('checkbox', { name: /S001/ })).toBeChecked();
  await expect(popover.getByRole('checkbox', { name: /S002/ })).toHaveCount(0);
  await expect(popover.getByRole('checkbox', { name: /S001/ })).toBeFocused();

  // Closing the surviving draft shows the fail-closed applied view.
  await page.keyboard.press('Escape');
  await expect(popover).toHaveCount(0);
  await expect(scopeButton).toBeFocused();
  await expect(scopeButton).toContainText('No scope selected');
  await expect(page.getByText('Choose a scope to continue', { exact: true })).toBeVisible();
});

test('filter dialog blocks empty and invalid dates, discards on Escape and Cancel, and applies inclusive presets', async ({ page }) => {
  await mockCompaniesAccess(page);
  await page.goto('/#/home-classic');
  await expect(page.getByRole('heading', { name: 'Home', exact: true, level: 1 })).toBeVisible();
  await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1);

  const { bar, edit, dialog } = await openFilters(page);
  await expect(bar.getByRole('button', { name: /Company/ })).toHaveAttribute('aria-expanded', 'true');
  await expect(bar.getByRole('button', { name: /Period/ })).toHaveAttribute('aria-expanded', 'true');
  await expect(bar.getByRole('button', { name: /Currency/ })).toHaveAttribute('aria-expanded', 'true');

  const apply = dialog.getByRole('button', { name: 'Apply filters' });
  await expect(apply).toBeDisabled();
  await expect(apply).toHaveAttribute('aria-disabled', 'true');
  const reasonId = await apply.getAttribute('aria-describedby');
  expect(reasonId).toBeTruthy();
  await expect(dialog.locator(`[id="${reasonId}"]`)).toContainText(/at least one company/i);
  await expect(dialog.getByRole('radio', { name: 'All companies' })).not.toBeChecked();
  await expect(dialog.getByRole('radio', { name: 'Selected companies' })).toBeChecked();

  await dialog.getByRole('checkbox', { name: /S001/ }).check();
  await expect(dialog).toHaveAttribute('data-draft-touched', 'true');
  await expect(apply).toBeEnabled();

  // Half range, reversed dates and invalid calendar dates keep Apply blocked
  // with clear messages; equal inclusive boundaries are valid.
  await dialog.getByLabel('Period').selectOption('Custom');
  const from = dialog.getByLabel('Posted from');
  const to = dialog.getByLabel('Posted to');
  await from.fill('2025-03-01');
  await expect(dialog.getByRole('alert')).toContainText('Enter both From and To dates');
  await expect(apply).toBeDisabled();
  await to.fill('2025-02-28');
  await expect(dialog.getByRole('alert')).toContainText('From date must be on or before');
  await expect(apply).toBeDisabled();
  await from.fill('2025-03-01');
  await to.fill('2025-03-01');
  await expect(dialog.getByRole('alert')).toHaveCount(0);
  await expect(apply).toBeEnabled();
  await expect(from).toHaveValue('2025-03-01');
  await expect(to).toHaveValue('2025-03-01');

  // Escape discards the draft and restores the Edit filters trigger.
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(edit).toBeFocused();
  await expect(edit).toHaveAttribute('aria-expanded', 'false');
  await expect(segmentValue(bar, 0)).toHaveText('Not selected');

  // Reopening copies applied state (empty), not the discarded draft.
  await edit.click();
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('checkbox', { name: /S001/ })).not.toBeChecked();
  await expect(dialog.getByLabel('Period')).toHaveValue('All dates');
  await expect(dialog.getByLabel('Posted from')).toHaveCount(0);
  await expect(dialog).not.toHaveAttribute('data-draft-touched', 'true');

  // Cancel also discards; then apply S001 + FY2025 inclusive boundaries.
  await dialog.getByRole('checkbox', { name: /S001/ }).check();
  await dialog.getByLabel('Period').selectOption('FY2025');
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(edit).toBeFocused();
  await expect(segmentValue(bar, 0)).toHaveText('Not selected');

  await edit.click();
  await expect(dialog).toBeVisible();
  await dialog.getByRole('checkbox', { name: /S001/ }).check();
  await dialog.getByLabel('Period').selectOption('FY2025');
  await expect(dialog.getByText('1 Jan 2025 to 31 Dec 2025 (inclusive)')).toBeVisible();
  await dialog.getByRole('button', { name: 'Apply filters' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(edit).toBeFocused();
  await expect(segmentValue(bar, 0)).toHaveText('S001');
  await expect(segmentValue(bar, 1)).toHaveText('1 Jan 2025 to 31 Dec 2025 (inclusive)');
  await expect(segmentValue(bar, 2)).toHaveText('Company currency');
  await expect(bar).not.toContainText('Not applied');
  await expect(bar).not.toContainText('no approved server-side conversion contract');
  await expect.poll(() => page.evaluate(() => globalThis.sessionStorage.getItem('jod-scope-v1')))
    .toContain('"companies":"S001"');
});

test('applied summary keeps working company currencies separate and the currency selector explains Group EUR once', async ({ page }) => {
  await mockCompaniesAccess(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/#/home-classic');
  await expect(page.getByRole('heading', { name: 'Home', exact: true, level: 1 })).toBeVisible();

  let { bar, dialog } = await openFilters(page);
  await dialog.getByRole('checkbox', { name: /S001/ }).check();
  await dialog.getByRole('checkbox', { name: /S002/ }).check();
  await dialog.getByLabel('Period').selectOption('FY2025');
  await dialog.getByRole('button', { name: 'Apply filters' }).click();
  await expect(dialog).toHaveCount(0);

  await expect(segmentValue(bar, 0)).toHaveText('S001, S002');
  await expect(segmentValue(bar, 1)).toHaveText('1 Jan 2025 to 31 Dec 2025 (inclusive)');
  await expect(segmentValue(bar, 2)).toHaveText('Company currencies · 2 currencies kept separate');
  await expect(bar).not.toContainText('Not applied');
  await expect(bar.locator('.filter-segment-button').nth(2))
    .toHaveAttribute('title', 'Company currencies stay separate; Group EUR is unavailable.');
  await expect(page.getByRole('region', { name: 'Report filters' })).toHaveCount(1);

  ({ bar, dialog } = await openFilters(page));
  const groupEur = dialog.getByRole('radio', { name: 'Group EUR' });
  await expect(groupEur).toBeDisabled();
  await expect(dialog.getByRole('radio', { name: 'Company currency' })).toBeChecked();
  await expect(dialog.getByRole('radio', { name: 'Company currency' })).toBeEnabled();
  await expect(dialog.getByRole('radio', { name: 'Document currency' })).toHaveCount(0);
  expect((await dialog.innerText()).match(/Group EUR unavailable/gi) ?? []).toHaveLength(1);
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);

  // The same selector is reachable on an applicable report route, with one h1.
  await page.evaluate(() => { globalThis.location.hash = '#/report/invoiced'; });
  await expect(page.getByRole('heading', { name: 'Invoiced', exact: true, level: 1 })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Report filters' })).toHaveCount(1);
  await expect(page.locator('.scope-summary')).toBeVisible();
  await page.locator('.scope-summary').click();
  const popover = page.getByRole('dialog', { name: 'Report scope' });
  await expect(popover).toBeVisible();
  await expect(popover.getByRole('checkbox', { name: /S001/ })).toBeChecked();
  await expect(popover.getByRole('checkbox', { name: /S002/ })).toBeChecked();
  await page.keyboard.press('Escape');
  await expect(popover).toHaveCount(0);
  await expect(page.locator('.scope-summary')).toBeFocused();
});

test('filter dialog stays inside phone viewports without page overflow', async ({ page }) => {
  await mockCompaniesAccess(page);
  for (const viewport of [{ width: 390, height: 844 }, { width: 320, height: 844 }]) {
    await page.setViewportSize(viewport);
    await page.goto('/#/home-classic');
    await expect(page.getByRole('heading', { name: 'Home', exact: true, level: 1 })).toBeVisible();
    const overflow = () => page.evaluate(() => {
      const doc = globalThis.document;
      return Math.max(
        doc.documentElement.scrollWidth - doc.documentElement.clientWidth,
        doc.body.scrollWidth - doc.body.clientWidth,
        doc.documentElement.scrollWidth - globalThis.window.innerWidth,
      );
    });
    expect(await overflow()).toBeLessThanOrEqual(1);
    const { edit, dialog } = await openFilters(page);
    const box = await dialog.boundingBox();
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(viewport.width);
    await expect(dialog.getByRole('button', { name: 'Apply filters' })).toBeInViewport();
    await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeInViewport();
    expect(await overflow()).toBeLessThanOrEqual(1);
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(edit).toBeFocused();
    expect(await overflow()).toBeLessThanOrEqual(1);
  }
});
