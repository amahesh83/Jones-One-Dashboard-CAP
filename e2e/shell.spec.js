import { expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import axe from 'axe-core';
import { switchTheme } from './theme-readiness.js';

async function violations(panel) {
  return panel.evaluate(async (element) => {
    const result = await element.ownerDocument.defaultView.axe.run(element);
    return result.violations.map(({ id, impact, help, nodes }) => ({
      id, impact, help, targets: nodes.map((node) => node.target),
    }));
  });
}

const ADMIN_ROLES = ['DASH_Viewer', 'DASH_Analyst', 'DASH_Technical', 'DASH_Admin'];

async function mockMyAccess(page, roles = ADMIN_ROLES, { status = 200, payload } = {}) {
  await page.route(/\/odata\/v4\/companies\/myAccess\(\)/, (route) => route.fulfill({
    status, contentType: 'application/json',
    body: JSON.stringify(payload ?? (status === 200 ? { roles } : { error: { message: 'Synthetic access service unavailable' } })),
  }));
}

test('shell navigation, explicit scope, theme and responsive menu', async ({ page }) => {
  let summaryRequests = 0;
  page.on('request', (request) => {
    if (request.url().includes('/odata/v4/invoiced/summary(')) summaryRequests += 1;
  });
  await page.goto('/');
  await expect(page.getByText('Unaudited management information')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Home' })).toBeVisible();

  // Enabled workspace destinations navigate to their routes and show the
  // current-page state; with no name returned the avatar is a person icon, never
  // placeholder letters (AUD-44).
  const primaryNav = page.getByRole('navigation', { name: 'Primary' });
  const compareNav = primaryNav.getByRole('button', { name: 'Compare companies', exact: true });
  const favouritesNav = primaryNav.getByRole('button', { name: 'My favourites', exact: true });
  const overviewNav = primaryNav.getByRole('button', { name: 'Home', exact: true });
  for (const destination of [compareNav, favouritesNav]) {
    await expect(destination).toBeEnabled();
    await expect(destination).not.toHaveAttribute('aria-disabled', 'true');
    await expect(destination).not.toHaveAttribute('aria-describedby');
  }
  await expect(page.locator('#unavailable-nav-note')).toHaveCount(0);
  await expect(page.locator('.avatar svg')).toBeVisible();
  await expect(page.locator('.avatar > span:first-child')).toHaveText('');
  await compareNav.click();
  await expect(page).toHaveURL(/#\/compare$/);
  await expect(compareNav).toHaveAttribute('aria-current', 'page');
  await expect(page.getByRole('heading', { name: 'Compare companies', exact: true, level: 1 })).toBeVisible();
  await favouritesNav.click();
  await expect(page).toHaveURL(/#\/favourites$/);
  await expect(favouritesNav).toHaveAttribute('aria-current', 'page');
  await expect(page.getByRole('heading', { name: 'My favourites', exact: true, level: 1 })).toBeVisible();
  await overviewNav.click();
  await expect(page).toHaveURL(/#\/home$/);
  await expect(overviewNav).toHaveAttribute('aria-current', 'page');
  await expect(page.getByRole('heading', { name: 'Home' })).toBeVisible();

  // Home has one filter entry: the compact filter bar, not a top-bar trigger.
  const filterBar = page.getByRole('region', { name: 'Report filters' });
  const editFilters = filterBar.getByRole('button', { name: /^(Edit filters|Companies:)/ });
  const filterDialog = page.getByRole('dialog', { name: 'Dashboard filters' });
  await expect(page.locator('.scope-summary')).toHaveCount(0);
  await expect(filterBar).toContainText('Not selected');
  await expect(filterDialog).toHaveCount(0);
  await editFilters.click();
  await expect(filterDialog).toBeVisible();
  await expect(editFilters).toHaveAttribute('aria-expanded', 'true');

  // No company or date is assumed, and All companies stays an explicit opt-in.
  const allMode = filterDialog.getByRole('radio', { name: 'All companies' });
  await expect(allMode).not.toBeChecked();
  await expect(filterDialog.getByRole('radio', { name: 'Selected companies' })).toBeChecked();
  await expect(filterDialog.getByRole('checkbox', { name: 'S001' })).not.toBeChecked();
  await expect(filterDialog.getByLabel('Period')).toHaveValue('All dates');
  await expect(filterDialog.getByLabel('Posted from')).toHaveCount(0);
  const applyFilters = filterDialog.getByRole('button', { name: 'Apply filters' });
  await expect(applyFilters).toBeDisabled();
  await expect(applyFilters).toHaveAttribute('aria-disabled', 'true');
  expect(summaryRequests).toBe(0);

  // Esc closes the dialog, discards it and returns focus to the bar's opener.
  await page.keyboard.press('Escape');
  await expect(filterDialog).toHaveCount(0);
  await expect(editFilters).toHaveAttribute('aria-expanded', 'false');
  await expect(editFilters).toBeFocused();
  await expect(filterBar).toContainText('Not selected');

  // Cancel also closes without applying.
  await editFilters.click();
  await expect(filterDialog).toBeVisible();
  await filterDialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(filterDialog).toHaveCount(0);
  await expect(editFilters).toBeFocused();

  await editFilters.click();
  await expect(filterDialog).toBeVisible();
  await expect(allMode).not.toBeChecked();
  await filterDialog.getByRole('checkbox', { name: 'S001' }).check();
  await filterDialog.getByLabel('Period').selectOption('Custom');
  await filterDialog.getByLabel('Posted from').fill('2025-01-01');
  await expect(filterDialog.getByRole('alert')).toContainText('Enter both From and To dates');
  await filterDialog.getByLabel('Posted to').fill('2025-12-31');
  await expect(filterDialog.getByRole('alert')).toHaveCount(0);
  // Keep the journey independent of the fixture's coverage dates after checking the paired controls.
  await filterDialog.getByLabel('Posted from').fill('');
  await filterDialog.getByLabel('Posted to').fill('');

  // Apply stays in place on Home (Home renders the scoped view itself), so
  // Home's summary read is request 1 and the Invoiced report's is request 2.
  await filterDialog.getByRole('button', { name: 'Apply filters' }).click();
  await expect(filterDialog).toHaveCount(0);
  await expect(editFilters).toBeFocused();
  await expect(filterBar).toContainText('S001');
  await expect(filterBar.getByRole('button', { name: 'Period: All dates', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Expand Finance & Payables reports' }).click();
  const scopeButton = page.locator('.scope-summary');
  const scopePopover = page.getByRole('dialog', { name: 'Report scope' });
  await page.getByRole('navigation', { name: 'Registered reports' }).getByRole('button', { name: 'Invoiced', exact: true }).click();
  const card = page.getByRole('region', { name: 'Invoiced' });
  await expect(card.getByRole('cell', { name: 'S001' }).first()).toBeVisible();
  await card.getByText('How is this calculated?').click();
  await expect(card.getByText(/Data version \d+,/)).toBeVisible();
  await expect(page.getByText('S001', { exact: true }).first()).toBeVisible();
  await expect.poll(() => summaryRequests).toBe(2);

  // Changing scope remounts the report; neither its card, rows nor export may keep S001.
  await page.getByRole('button', { name: 'S001' }).first().click();
  await expect(scopePopover).toBeVisible();
  await expect(scopePopover.locator('.scope-form')).toHaveCount(1);
  await page.getByRole('checkbox', { name: 'S001' }).uncheck();
  await page.getByRole('checkbox', { name: 'S002' }).check();
  await page.getByRole('button', { name: 'Show' }).click();
  await expect(scopePopover).toHaveCount(0);
  await expect(scopeButton).toBeFocused();
  await expect.poll(() => summaryRequests).toBe(3);
  await expect(card.getByRole('cell', { name: 'S002', exact: true }).first()).toBeVisible();
  await expect(card.getByRole('cell', { name: 'S001', exact: true })).toHaveCount(0);
  let rows = page.getByRole('region', { name: 'Rows' });
  await expect(rows.getByRole('cell', { name: 'S002', exact: true }).first()).toBeVisible();
  await expect(rows.getByRole('cell', { name: 'S001', exact: true })).toHaveCount(0);
  await page.getByRole('tab', { name: 'Exports' }).click();
  await page.getByRole('button', { name: 'Export CSV' }).click();
  const exportDialog = page.getByRole('dialog', { name: 'Export Invoiced' });
  await expect(exportDialog).toBeVisible();
  let download = page.waitForEvent('download');
  await exportDialog.getByRole('button', { name: 'Download CSV' }).click();
  let csv = await readFile(await (await download).path(), 'utf8');
  expect(csv).toContain('S002');
  expect(csv).not.toContain('S001');
  await expect(exportDialog).toHaveCount(0);

  // Reapplying the same scope also starts a fresh report request.
  await page.getByRole('button', { name: 'S002' }).first().click();
  await expect(scopePopover).toBeVisible();
  await expect(page.getByRole('checkbox', { name: 'S002' })).toBeChecked();
  await page.getByRole('button', { name: 'Show' }).click();
  await expect(scopePopover).toHaveCount(0);
  await expect(scopeButton).toBeFocused();
  await expect.poll(() => summaryRequests).toBe(4);
  // The report tab is bound to the hash (UI-7): return to Overview to check
  // the remounted report's summary card and rows still hold only S002.
  await page.getByRole('tab', { name: 'Overview' }).click();
  await expect(card.getByRole('cell', { name: 'S002', exact: true }).first()).toBeVisible();
  await expect(card.getByRole('cell', { name: 'S001', exact: true })).toHaveCount(0);
  rows = page.getByRole('region', { name: 'Rows' });
  await expect(rows.getByRole('cell', { name: 'S002', exact: true }).first()).toBeVisible();
  await expect(rows.getByRole('cell', { name: 'S001', exact: true })).toHaveCount(0);
  await page.getByRole('tab', { name: 'Exports' }).click();
  await page.getByRole('button', { name: 'Export CSV' }).click();
  await expect(exportDialog).toBeVisible();
  download = page.waitForEvent('download');
  await exportDialog.getByRole('button', { name: 'Download CSV' }).click();
  csv = await readFile(await (await download).path(), 'utf8');
  expect(csv).toContain('S002');
  expect(csv).not.toContain('S001');
  await expect(exportDialog).toHaveCount(0);

  await page.keyboard.press('Control+k');
  const dialog = page.getByRole('dialog', { name: 'Search pages and actions' });
  await expect(dialog).toBeVisible();
  const searchInput = dialog.getByLabel('Search pages and actions');
  await searchInput.fill('information');
  await searchInput.press('ArrowDown');
  await expect(dialog.getByRole('button', { name: /Information Page/ })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: 'Information', exact: true })).toBeVisible();
  await expect(page.locator('.scope-form, .scope-prompt, .scope-summary')).toHaveCount(0);
  await page.getByRole('navigation', { name: 'Primary' }).getByRole('button', { name: 'Home' }).click();

  const searchButton = page.getByRole('button', { name: /Search/ });
  await searchButton.click();
  const closeDialog = page.getByRole('dialog', { name: 'Search pages and actions' });
  const searchField = closeDialog.getByLabel('Search pages and actions');
  await searchField.press('Shift+Tab');
  await expect(closeDialog.getByRole('button', { name: /Choose report scope/ })).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(searchField).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(searchButton).toBeFocused();

  // The palette's Choose-scope action opens Home's one filter dialog, first control focused.
  await searchButton.click();
  const scopeDialog = page.getByRole('dialog', { name: 'Search pages and actions' });
  await scopeDialog.getByLabel('Search pages and actions').fill('Choose report scope');
  await scopeDialog.getByRole('button', { name: /Choose report scope/ }).click();
  await expect(filterDialog).toBeVisible();
  await expect(filterDialog.getByLabel('Search companies')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(filterDialog).toHaveCount(0);
  await expect(editFilters).toBeFocused();

  await page.getByRole('button', { name: /Profile and preferences/ }).click();
  const profileDialog = page.getByRole('dialog', { name: 'My workspace' });
  await expect(profileDialog).toBeVisible();
  await profileDialog.getByRole('button', { name: /Settings/ }).click();
  // Bare #/settings defaults to the Appearance section at #/settings/appearance.
  await expect(page).toHaveURL(/#\/settings\/appearance$/);
  await expect(page.getByRole('heading', { name: 'Settings', exact: true })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Appearance' })).toHaveAttribute('aria-current', 'page');
  await expect(page.getByRole('heading', { name: 'Appearance', exact: true })).toBeVisible();
  await page.getByRole('combobox', { name: 'Theme' }).selectOption('dark');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await page.getByLabel('Menu position').selectOption('top');
  await expect(page.locator('.app-shell')).toHaveClass(/menu-top/);
  await expect(page.getByRole('navigation', { name: 'Primary' }).getByRole('link', { name: 'Reports' })).toBeVisible();
  await page.getByLabel('Header size').selectOption('compact');
  await expect(page.locator('.app-shell')).toHaveClass(/compact-header/);

  await page.getByLabel('Menu position').selectOption('left');
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByRole('button', { name: 'Open navigation' })).toBeVisible();
  await page.getByRole('button', { name: 'Open navigation' }).click();
  await expect(page.locator('.sidebar')).toHaveClass(/menu-open/);
  await expect(page.getByRole('navigation', { name: 'Primary' }).getByRole('link', { name: 'Reports' })).toBeVisible();
});

test('downloads modal opens from the toolbar and profile, returns focus on Escape, lists and clears downloads', async ({ page }) => {
  await mockMyAccess(page, ['DASH_Viewer'], {
    payload: { roles: ['DASH_Viewer'], displayName: 'Dana Okafor' },
  });
  await page.goto('/');
  await expect(page.getByText('Unaudited management information')).toBeVisible();
  // Avatar initials derive from the signed-in name when the access response supplies one.
  await expect(page.locator('.avatar > span:first-child')).toHaveText('DO');

  // Apply a company scope so the Invoiced export is available, then request CSV.
  const filterBar = page.getByRole('region', { name: 'Report filters' });
  await filterBar.getByRole('button', { name: /^(Edit filters|Companies:)/ }).click();
  const filterDialog = page.getByRole('dialog', { name: 'Dashboard filters' });
  await filterDialog.getByRole('checkbox', { name: 'S001' }).check();
  await filterDialog.getByRole('button', { name: 'Apply filters' }).click();
  await expect(filterDialog).toHaveCount(0);
  await page.evaluate(() => { globalThis.location.hash = '#/report/invoiced'; });
  await expect(page.getByRole('heading', { name: 'Invoiced', exact: true })).toBeVisible();
  await page.getByRole('tab', { name: 'Exports' }).click();
  await page.getByRole('button', { name: 'Export CSV' }).click();
  const exportDialog = page.getByRole('dialog', { name: 'Export Invoiced' });
  await expect(exportDialog).toBeVisible();
  const downloadPromise = page.waitForEvent('download');
  await exportDialog.getByRole('button', { name: 'Download CSV' }).click();
  const download = await downloadPromise;
  const filename = download.suggestedFilename();
  expect(filename).toMatch(/^jod_invoiced_v\d+\.csv$/);
  await expect(exportDialog).toHaveCount(0);

  // Toolbar path: the modal lists the requested filename and Escape returns focus to its trigger.
  const downloadsButton = page.getByRole('button', { name: 'Downloads', exact: true });
  await downloadsButton.click();
  const downloadsDialog = page.getByRole('dialog', { name: 'Downloads' });
  await expect(downloadsDialog).toBeVisible();
  await expect(downloadsDialog.locator('.downloads-list')).toContainText(filename);
  await expect(downloadsDialog.locator('.downloads-list')).toContainText('Requested');
  await page.keyboard.press('Escape');
  await expect(downloadsDialog).toHaveCount(0);
  await expect(downloadsButton).toBeFocused();

  // Profile handoff opens the same modal; Escape returns focus to the profile trigger.
  const profileButton = page.getByRole('button', { name: /Profile and preferences/ });
  await profileButton.click();
  const profileDialog = page.getByRole('dialog', { name: 'My workspace' });
  await expect(profileDialog).toBeVisible();
  await profileDialog.getByRole('button', { name: /^Downloads/ }).click();
  await expect(profileDialog).toHaveCount(0);
  const handoffDialog = page.getByRole('dialog', { name: 'Downloads' });
  await expect(handoffDialog).toBeVisible();
  await expect(handoffDialog.locator('.downloads-list')).toContainText(filename);
  await page.keyboard.press('Escape');
  await expect(handoffDialog).toHaveCount(0);
  await expect(profileButton).toBeFocused();

  // The session entry can be cleared, leaving the empty-session status.
  await downloadsButton.click();
  const clearDialog = page.getByRole('dialog', { name: 'Downloads' });
  await clearDialog.getByRole('button', { name: 'Clear session history' }).click();
  await expect(clearDialog.locator('.downloads-list')).toHaveCount(0);
  await expect(clearDialog.getByRole('status')).toContainText('No downloads requested in this session.');
  await expect(clearDialog).not.toContainText(filename);
  await page.keyboard.press('Escape');
  await expect(downloadsButton).toBeFocused();
});

test('hash routes support Back, the area toggle, recent reports and not-found', async ({ page }) => {
  await mockMyAccess(page);
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Home' })).toBeVisible();
  expect(page.url()).not.toContain('#/');

  const reportsNav = page.getByRole('navigation', { name: 'Registered reports' });
  for (const area of ['Procurement', 'Finance & Payables', 'Projects & Margins', 'Suppliers', 'Group finance']) {
    await expect(reportsNav.getByRole('button', { name: area, exact: true })).toBeVisible();
  }
  await expect(reportsNav.getByRole('button', { name: 'Data Feeds', exact: true })).toHaveCount(0);
  await expect(reportsNav.getByRole('button', { name: 'Snapshots', exact: true })).toHaveCount(0);

  // Expanding an area flips the accessible name from Expand… to Collapse…,
  // so assert via the new name / expanded state rather than the stale
  // Expand locator. Suppliers now publishes its two reports.
  const suppliersToggle = page.getByRole('button', { name: 'Expand Suppliers reports' });
  await suppliersToggle.click();
  await expect(page.getByRole('button', { name: 'Collapse Suppliers reports' }))
    .toHaveAttribute('aria-expanded', 'true');
  await expect(page.locator('#area-reports-suppliers')
    .getByRole('button', { name: 'Spend by supplier class', exact: true })).toBeVisible();
  await expect(page.locator('#area-reports-suppliers')
    .getByRole('button', { name: 'Suppliers by PO count', exact: true })).toBeVisible();

  const payablesToggle = page.getByRole('button', { name: 'Expand Finance & Payables reports' });
  await payablesToggle.click();
  await expect(page.getByRole('button', { name: 'Collapse Finance & Payables reports' }))
    .toHaveAttribute('aria-expanded', 'true');
  await reportsNav.getByRole('button', { name: 'Invoiced', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Invoiced', exact: true })).toBeVisible();
  await expect(page).toHaveURL(/#\/report\/invoiced$/);
  expect(page.url()).not.toContain('companies');

  // Without a scope, the report empty state opens the popover itself.
  const emptyScopeButton = page.getByRole('button', { name: 'Choose scope', exact: true });
  await expect(emptyScopeButton).toBeVisible();
  await emptyScopeButton.click();
  const emptyStatePopover = page.getByRole('dialog', { name: 'Report scope' });
  await expect(emptyStatePopover).toBeVisible();
  await expect(emptyStatePopover.locator('.scope-form')).toHaveCount(1);
  await expect(page.getByRole('checkbox', { name: 'All companies I can access' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(emptyStatePopover).toHaveCount(0);
  await expect(page.locator('.scope-summary')).toBeFocused();

  // The breadcrumb names the area and links to its overview.
  await expect(page.getByRole('link', { name: 'Finance & Payables' })).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Pinned and recent reports' })
    .getByRole('button', { name: 'Invoiced', exact: true })).toBeVisible();

  await page.getByRole('link', { name: 'Finance & Payables' }).click();
  await expect(page.getByRole('heading', { name: 'Finance & Payables', exact: true })).toBeVisible();
  await expect(page).toHaveURL(/#\/area\/payables$/);
  // The area overview fetches scoped data, so the scope controls are present
  // on the area route; the popover starts closed, so open it to reach the form.
  await expect(page.locator('.scope-summary')).toBeVisible();
  await page.locator('.scope-summary').click();
  await expect(page.getByRole('dialog', { name: 'Report scope' }).locator('.scope-form')).toBeVisible();
  await page.keyboard.press('Escape');

  await page.goBack();
  await expect(page.getByRole('heading', { name: 'Invoiced', exact: true })).toBeVisible();
  await page.goForward();
  await expect(page.getByRole('heading', { name: 'Finance & Payables', exact: true })).toBeVisible();

  // The rail's explicit All reports link opens the grouped Reports library.
  await expect(page.getByRole('link', { name: 'Reports' })).toHaveAttribute('href', '#/reports');
  await page.getByRole('link', { name: 'Reports' }).click();
  await expect(page).toHaveURL(/#\/reports$/);
  await expect(page.getByRole('heading', { name: 'Reports', exact: true, level: 1 })).toBeVisible();

  await page.evaluate(() => { globalThis.location.hash = '#/no-such-page'; });
  await expect(page.getByRole('heading', { name: 'Page not found' })).toBeVisible();
  await expect(page.locator('.scope-form, .scope-prompt, .scope-summary')).toHaveCount(0);
  await page.locator('.not-found-panel').getByRole('button', { name: 'Home' }).click();
  await expect(page.getByRole('heading', { name: 'Home' })).toBeVisible();
  await expect(page).toHaveURL(/#\/home$/);

  // The Reports route is the grouped library (UI-6): one heading, the five
  // area cards computed from the registry, each report listed once there.
  await page.evaluate(() => { globalThis.location.hash = '#/reports'; });
  const library = page.getByRole('region', { name: 'Reports library' });
  await expect(page.getByRole('heading', { name: 'Reports', exact: true, level: 1 })).toBeVisible();
  await expect(library.locator('.library-area-card')).toHaveCount(5);
  // Library buttons have no aria-label (UI-20D axe fix): the accessible name
  // is the visible title + definition, so anchor on the title. The lookahead
  // keeps "Invoiced" distinct from "Invoiced by company" in the count below.
  await expect(library.getByRole('article', { name: 'Finance & Payables', exact: true })
    .getByRole('button', { name: /^Invoiced(?=$|\s)/ })).toBeVisible();
  await expect(library.getByRole('button', { name: /^Invoiced(?!\sby company\s|$)(?=$|\s)/ })).toHaveCount(1);
  await expect(library.getByRole('button', { name: 'Fiscal Trend' })).toBeVisible();
  await expect(page).toHaveURL(/#\/reports$/);

  // The retired Business areas page is no longer registered: its old route is
  // a clean not-found, not a crash and not a duplicate directory.
  await page.evaluate(() => { globalThis.location.hash = '#/report/areas'; });
  await expect(page.getByRole('heading', { name: 'Page not found' })).toBeVisible();
  await expect(page.locator('.scope-form, .scope-prompt, .scope-summary')).toHaveCount(0);

  // Bare #/admin opens the Admin home landing inside the admin shell. The
  // landing owns the only h1, and the breadcrumb is Administration / Admin home.
  await page.evaluate(() => { globalThis.location.hash = '#/admin'; });
  await expect(page.getByRole('heading', { name: 'Admin home', exact: true, level: 1 })).toBeVisible();
  await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1);
  await expect(page.getByRole('link', { name: 'Administration', exact: true })).toBeVisible();

  // Route ids are kind-checked: a report id under #/admin and an admin id
  // under #/report are both not found.
  await page.evaluate(() => { globalThis.location.hash = '#/admin/invoiced'; });
  await expect(page.getByRole('heading', { name: 'Page not found' })).toBeVisible();
  await page.evaluate(() => { globalThis.location.hash = '#/report/data-feeds'; });
  await expect(page.getByRole('heading', { name: 'Page not found' })).toBeVisible();
});

test('admin gate: a viewer sees no Admin entry, no palette admin pages and no admin content', async ({ page }) => {
  await mockMyAccess(page, ['DASH_Viewer']);
  await page.goto('/');
  await expect(page.getByText('Unaudited management information')).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Primary' }).getByRole('button', { name: 'Admin' })).toHaveCount(0);

  await page.getByRole('button', { name: /Search/ }).click();
  const dialog = page.getByRole('dialog', { name: 'Search pages and actions' });
  await dialog.getByLabel('Search pages and actions').fill('Data Feeds');
  await expect(dialog.getByRole('button', { name: /Data Feeds/ })).toHaveCount(0);
  await page.keyboard.press('Escape');

  await page.evaluate(() => { globalThis.location.hash = '#/admin/data-feeds'; });
  await expect(page.getByRole('heading', { name: 'Page not found' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Data Feeds catalogue' })).toHaveCount(0);
  await expect(page.getByRole('navigation', { name: 'Admin sections' })).toHaveCount(0);

  // The legacy Admin Settings link also stays behind the gate.
  await page.evaluate(() => { globalThis.location.hash = '#/admin/settings-admin'; });
  await expect(page.getByRole('heading', { name: 'Page not found' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Admin Settings catalogue' })).toHaveCount(0);
});

test('admin gate: technical sees Admin with Data Feeds only', async ({ page }) => {
  await mockMyAccess(page, ['DASH_Viewer', 'DASH_Analyst', 'DASH_Technical']);
  await page.goto('/');
  await expect(page.getByText('Unaudited management information')).toBeVisible();
  await page.getByRole('navigation', { name: 'Primary' }).getByRole('button', { name: 'Admin' }).click();
  await expect(page).toHaveURL(/#\/admin$/);
  await expect(page.getByRole('heading', { name: 'Admin home', exact: true, level: 1 })).toBeVisible();
  await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1);
  await expect(page.locator('[data-admin-card]')).toHaveCount(1);
  await expect(page.locator('[data-admin-card="data-coverage"]')).toBeVisible();
  for (const title of ['Report rules', 'People & access', 'Changes to review', 'History & recovery', 'Display & defaults']) {
    await expect(page.getByRole('heading', { name: title, exact: true })).toHaveCount(0);
  }
  await expect(page.getByRole('heading', { name: 'Coming later' })).toHaveCount(0);

  await page.getByRole('link', { name: /Data & coverage/ }).click();
  await expect(page).toHaveURL(/#\/admin\/data-feeds$/);
  await expect(page.getByRole('heading', { name: 'Data Feeds', exact: true, level: 1 })).toBeVisible();
  await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1);

  const sections = page.getByRole('navigation', { name: 'Admin sections' });
  await expect(sections.getByRole('button', { name: 'Data Feeds', exact: true })).toBeVisible();
  for (const title of ['Snapshots', 'Admin Settings', 'Users & Access']) {
    await expect(sections.getByRole('button', { name: title, exact: true })).toHaveCount(0);
  }
  await expect(page.getByRole('heading', { name: 'Coming later' })).toHaveCount(0);

  await page.evaluate(() => { globalThis.location.hash = '#/admin/snapshots'; });
  await expect(page.getByRole('heading', { name: 'Page not found' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Snapshots history' })).toHaveCount(0);
});

test('admin gate: admin sees all four sections and the Coming later list', async ({ page }) => {
  await mockMyAccess(page);
  await page.goto('/');
  await expect(page.getByText('Unaudited management information')).toBeVisible();
  await page.getByRole('navigation', { name: 'Primary' }).getByRole('button', { name: 'Admin' }).click();
  await expect(page).toHaveURL(/#\/admin$/);
  await expect(page.getByRole('heading', { name: 'Admin home', exact: true, level: 1 })).toBeVisible();
  await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1);

  // The landing shows all six cards and the Coming later list for admins.
  for (const title of ['Report rules', 'Data & coverage', 'People & access', 'Changes to review', 'History & recovery', 'Display & defaults']) {
    await expect(page.getByRole('heading', { name: title, exact: true, level: 3 })).toBeVisible();
  }
  await expect(page.getByRole('heading', { name: 'Coming later' })).toBeVisible();
  await page.getByRole('button', { name: 'Alerts and runbook', exact: true }).click();
  await expect(page).toHaveURL(/#\/upcoming\/upcoming-alerts$/);
  await expect(page.getByRole('heading', { name: 'Alerts and runbook', exact: true })).toBeVisible();
  await expect(page.getByText('Upcoming', { exact: true })).toBeVisible();

  await page.goBack();
  await expect(page.getByRole('heading', { name: 'Admin home', exact: true, level: 1 })).toBeVisible();
  // Existing admin pages keep the horizontal Admin sections navigation.
  await page.getByRole('link', { name: /History & recovery/ }).click();
  await expect(page).toHaveURL(/#\/admin\/snapshots$/);
  await expect(page.getByRole('heading', { name: 'Snapshots', exact: true, level: 1 })).toBeVisible();
  await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1);
  const sections = page.getByRole('navigation', { name: 'Admin sections' });
  for (const title of ['Data Feeds', 'Snapshots', 'Admin Settings', 'Users & Access']) {
    await expect(sections.getByRole('button', { name: title, exact: true })).toBeVisible();
  }
  // AUD-60: the "Coming later" list stays, below the page it used to sit above.
  const later = page.getByRole('region', { name: 'Additional tools' });
  await expect(later.getByRole('heading', { name: 'Coming later' })).toBeVisible();
  const title = await page.getByRole('heading', { name: 'Snapshots', exact: true, level: 1 }).boundingBox();
  expect((await later.boundingBox()).y).toBeGreaterThan(title.y);
  await sections.getByRole('button', { name: 'Snapshots', exact: true }).click();

  // The legacy admin settings link resolves to the canonical route.
  await page.route(/\/odata\/v4\/settings\/list\(\)$/, (route) => route.fulfill({
    status: 200, contentType: 'application/json', body: JSON.stringify({ value: [] }),
  }));
  await page.evaluate(() => { globalThis.location.hash = '#/admin/settings-admin'; });
  await expect(page).toHaveURL(/#\/admin\/admin-settings$/);
  await expect(page.getByRole('heading', { name: 'Admin Settings', exact: true, level: 1 })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Admin Settings catalogue' })).toBeVisible();
  await expect(page.getByText('No settings were returned. Available settings and values are unknown.')).toBeVisible();
});

test('admin gate: a non-403 access failure shows Admin with an error state and no usable pages', async ({ page }) => {
  await mockMyAccess(page, [], { status: 500 });
  await page.goto('/');
  await expect(page.getByText('Unaudited management information')).toBeVisible();
  const sections = page.getByRole('navigation', { name: 'Admin sections' });
  await page.getByRole('navigation', { name: 'Primary' }).getByRole('button', { name: 'Admin' }).click();
  await expect(sections).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Admin', exact: true, level: 1 })).toBeVisible();
  await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1);
  await expect(page.getByRole('alert')).toContainText('Admin access could not be checked');
  await expect(page.getByRole('alert')).toContainText('The service is temporarily unavailable. Try again.');
  await expect(page.getByRole('alert')).toContainText('Admin pages are not shown until access can be checked');
  await expect(page.locator('#main-content')).not.toContainText('Synthetic access service unavailable');
  // A 5xx access check is not a confirmed sign-in failure: no session-expired prompt.
  await expect(page.locator('[data-session-expired="true"]')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Reload and sign in' })).toHaveCount(0);
  await expect(sections.getByRole('button', { name: 'Data Feeds' })).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Data Feeds catalogue' })).toHaveCount(0);
});

for (const status of [401, 403]) {
  test(`admin gate: myAccess ${status} shows no Admin entry, no palette admin pages and no admin content`, async ({ page }) => {
    await mockMyAccess(page, [], { status });
    await page.goto('/');
    await expect(page.getByText('Unaudited management information')).toBeVisible();
    await expect(page.getByRole('navigation', { name: 'Primary' }).getByRole('button', { name: 'Admin' })).toHaveCount(0);

    await page.getByRole('button', { name: /Search/ }).click();
    const dialog = page.getByRole('dialog', { name: 'Search pages and actions' });
    await dialog.getByLabel('Search pages and actions').fill('Data Feeds');
    await expect(dialog.getByRole('button', { name: /Data Feeds/ })).toHaveCount(0);
    await page.keyboard.press('Escape');

    await page.evaluate(() => { globalThis.location.hash = '#/admin/data-feeds'; });
    await expect(page.getByRole('heading', { name: 'Page not found' })).toBeVisible();
    await expect(page.getByRole('region', { name: 'Data Feeds catalogue' })).toHaveCount(0);
    await expect(page.getByRole('navigation', { name: 'Admin sections' })).toHaveCount(0);
    await page.evaluate(() => { globalThis.location.hash = '#/admin'; });
    await expect(page.getByRole('heading', { name: 'Page not found' })).toBeVisible();
    await expect(page.getByRole('navigation', { name: 'Admin sections' })).toHaveCount(0);
    await expect(page.getByText('Checking admin access…')).toHaveCount(0);
  });
}

for (const [label, payload] of [
  ['string roles', { roles: 'DASH_Admin' }],
  ['object roles', { roles: { role: 'DASH_Admin' } }],
  ['null roles', { roles: null }],
  ['missing roles', {}],
]) {
  test(`admin gate: malformed myAccess payload (${label}) shows Admin with an error state and no usable pages`, async ({ page }) => {
    await mockMyAccess(page, [], { payload });
    await page.goto('/');
    await expect(page.getByText('Unaudited management information')).toBeVisible();
    const sections = page.getByRole('navigation', { name: 'Admin sections' });
    await page.getByRole('navigation', { name: 'Primary' }).getByRole('button', { name: 'Admin' }).click();
    await expect(page).toHaveURL(/#\/admin$/);
    await expect(sections).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Admin', exact: true, level: 1 })).toBeVisible();
    await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1);
    await expect(page.getByRole('alert')).toContainText('Admin access could not be checked');
    await expect(page.getByRole('alert')).toContainText('The service returned invalid access roles. Admin pages are not shown');
    await expect(sections.getByRole('button')).toHaveCount(0);
    await expect(page.getByRole('region', { name: 'Data Feeds catalogue' })).toHaveCount(0);

    // The deep link keeps the hub error state; no admin page mounts.
    await page.evaluate(() => { globalThis.location.hash = '#/admin/data-feeds'; });
    await expect(page.getByRole('heading', { name: 'Admin', exact: true, level: 1 })).toBeVisible();
    await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1);
    await expect(page.getByRole('alert')).toContainText('The service returned invalid access roles. Admin pages are not shown');
    await expect(sections.getByRole('button')).toHaveCount(0);
    await expect(page.getByRole('region', { name: 'Data Feeds catalogue' })).toHaveCount(0);
  });
}

test('admin gate: a companies failure settles the gate denied instead of checking forever', async ({ page }) => {
  let companiesAvailable = false;
  await page.route(/\/odata\/v4\/companies\/myCompanies\(\)/, (route) => route.fulfill({
    status: companiesAvailable ? 200 : 500,
    contentType: 'application/json',
    body: JSON.stringify(companiesAvailable
      ? { value: [{ code: 'S001', name: 'Synthetic Company 01', currency: 'EUR' }] }
      : { error: { message: 'Synthetic companies service unavailable' } }),
  }));
  // Even an Admin myAccess response must not surface: the gate is chained
  // after myCompanies() succeeds, so a companies failure settles it denied.
  await mockMyAccess(page);
  await page.goto('/');
  await expect(page.getByText('Unaudited management information')).toBeVisible();
  // The companies error stays in the scope controls, now inside Home's
  // compact filter dialog, opened from the bar's Edit filters button.
  await page.getByRole('region', { name: 'Report filters' }).getByRole('button', { name: /^(Edit filters|Companies:)/ }).click();
  const filterDialog = page.getByRole('dialog', { name: 'Dashboard filters' });
  await expect(filterDialog).toBeVisible();
  const filterAlert = filterDialog.getByRole('alert');
  await expect(filterAlert).toContainText('The service is temporarily unavailable. Try again.');
  await expect(filterAlert).not.toContainText('Synthetic companies service unavailable');
  // Non-auth 5xx offers a retry and never prompts sign-in.
  await expect(page.locator('[data-session-expired="true"]')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Reload and sign in' })).toHaveCount(0);
  const retry = filterAlert.getByRole('button', { name: 'Retry' });
  await expect(retry).toBeVisible();
  const primaryNav = page.getByRole('navigation', { name: 'Primary' });
  await expect(primaryNav.getByRole('button', { name: 'Admin' })).toHaveCount(0);

  await page.evaluate(() => { globalThis.location.hash = '#/admin'; });
  await expect(page.getByRole('heading', { name: 'Page not found' })).toBeVisible();
  await expect(page.getByText('Checking admin access…')).toHaveCount(0);
  await expect(page.getByRole('navigation', { name: 'Admin sections' })).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Data Feeds catalogue' })).toHaveCount(0);

  // Retry after the service recovers reloads the companies and access gate.
  await page.evaluate(() => { globalThis.location.hash = '#/home'; });
  await expect(page.getByRole('region', { name: 'Report filters' })).toBeVisible();
  await page.getByRole('region', { name: 'Report filters' }).getByRole('button', { name: /^(Edit filters|Companies:)/ }).click();
  await expect(filterDialog).toBeVisible();
  await expect(filterDialog.getByRole('alert')).toContainText('The service is temporarily unavailable. Try again.');
  companiesAvailable = true;
  await filterDialog.getByRole('alert').getByRole('button', { name: 'Retry' }).click();
  await expect(filterDialog.getByRole('alert')).toHaveCount(0);
  await expect(primaryNav.getByRole('button', { name: 'Admin' })).toBeVisible();
  await expect(filterDialog.getByRole('checkbox', { name: 'S001' })).toBeVisible();
});

test('shell chrome, open palette and upcoming page pass axe in both themes and fit 680px and 320px', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByText('Unaudited management information')).toBeVisible();
  await page.addScriptTag({ content: axe.source });
  const shell = page.locator('.app-shell');
  expect(await violations(shell)).toEqual([]);

  const searchButton = page.getByRole('button', { name: /Search/ });
  await searchButton.click();
  const palette = page.getByRole('dialog', { name: 'Search pages and actions' });
  await expect(palette).toBeVisible();
  expect(await violations(palette)).toEqual([]);
  await page.keyboard.press('Escape');
  await expect(searchButton).toBeFocused();

  // 680px is the mobile breakpoint and 320px the narrowest supported width:
  // the shell fits without page-level horizontal scrolling at both, and the
  // rail opens as a drawer whose navigation keeps its names and passes axe.
  for (const width of [680, 320]) {
    await page.setViewportSize({ width, height: 844 });
    expect(await page.evaluate(() => globalThis.document.documentElement.scrollWidth <= globalThis.window.innerWidth), `shell at ${width}px`).toBe(true);
    const menuButton = page.getByRole('button', { name: 'Open navigation' });
    await expect(menuButton).toBeVisible();
    await menuButton.click();
    await expect(page.locator('.sidebar')).toHaveClass(/menu-open/);
    const primaryNav = page.getByRole('navigation', { name: 'Primary' });
    for (const name of ['Home', 'Action centre']) {
      await expect(primaryNav.getByRole('button', { name, exact: true })).toBeVisible();
    }
    await expect(primaryNav.getByRole('link', { name: 'Reports' })).toBeVisible();
    expect(await violations(primaryNav), `primary nav at ${width}px`).toEqual([]);
    await page.keyboard.press('Escape');
    await expect(page.locator('.sidebar')).not.toHaveClass(/menu-open/);
    await expect(menuButton).toBeFocused();
  }
  await page.setViewportSize({ width: 1280, height: 720 });

  // The upcoming page passes axe in the light theme.
  await searchButton.click();
  const upcomingPalette = page.getByRole('dialog', { name: 'Search pages and actions' });
  await upcomingPalette.getByLabel('Search pages and actions').fill('Suppliers 360');
  await upcomingPalette.getByRole('button', { name: /Suppliers 360.*Upcoming/ }).click();
  await expect(page.getByRole('heading', { name: 'Suppliers 360' })).toBeVisible();
  const upcoming = page.locator('.upcoming-page');
  expect(await violations(upcoming)).toEqual([]);

  // Dark theme: shell chrome, upcoming page and open palette all pass axe.
  // Issue #346: wait for the theme swap's CSS transitions to settle first, or
  // axe samples the mid-transition blend as a contrast failure.
  await switchTheme(page, 'dark');
  await expect(page.locator('.rail-nav .nav-link .nav-label').first()).toHaveCSS('color', 'rgb(214, 226, 246)');
  await expect(page.locator('.search-button')).toHaveCSS('background-color', 'rgb(27, 43, 70)');
  expect(await violations(shell)).toEqual([]);
  expect(await violations(upcoming)).toEqual([]);
  await searchButton.click();
  const darkPalette = page.getByRole('dialog', { name: 'Search pages and actions' });
  await expect(darkPalette).toBeVisible();
  expect(await violations(darkPalette)).toEqual([]);
  await page.keyboard.press('Escape');
  await expect(searchButton).toBeFocused();
});

test('area rail tree persists opened groups, expands the active area and fits small screens', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  await expect(page.getByText('Unaudited management information')).toBeVisible();

  const rail = page.locator('.sidebar');
  const reportsNav = page.getByRole('navigation', { name: 'Registered reports' });
  // Five groups in the fixed area order under the approved area labels.
  await expect(reportsNav.locator('.navset .navlabel > span')).toHaveText([
    'Procurement', 'Finance & Payables', 'Projects & Margins', 'Suppliers', 'Group finance',
  ]);
  // Desktop rail is exactly the approved 248px rail, dropping to 223px below 1220px.
  const railBox = await rail.boundingBox();
  expect(railBox.width).toBe(248);
  await page.setViewportSize({ width: 1200, height: 900 });
  await expect.poll(async () => (await rail.boundingBox()).width).toBe(223);
  await page.setViewportSize({ width: 1440, height: 900 });
  expect(await page.evaluate(() => globalThis.document.documentElement.scrollWidth <= globalThis.window.innerWidth)).toBe(true);

  // The chevron only toggles; long report names keep their full title.
  await page.getByRole('button', { name: 'Expand Suppliers reports' }).click();
  await expect(page.getByRole('button', { name: 'Collapse Suppliers reports' })).toHaveAttribute('aria-expanded', 'true');
  const spendLink = page.locator('#area-reports-suppliers').getByRole('button', { name: 'Spend by supplier class', exact: true });
  await expect(spendLink).toHaveAttribute('title', 'Spend by supplier class');

  // The area label opens its overview and marks it current.
  await reportsNav.getByRole('button', { name: 'Suppliers', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Suppliers', exact: true })).toBeVisible();
  await expect(page).toHaveURL(/#\/area\/suppliers$/);
  await expect(reportsNav.getByRole('button', { name: 'Suppliers', exact: true })).toHaveAttribute('aria-current', 'page');

  // A report route auto-expands its parent, collapses every other group and
  // marks the exact report current.
  await page.evaluate(() => { globalThis.location.hash = '#/report/invoiced'; });
  await expect(page.getByRole('heading', { name: 'Invoiced', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Collapse Suppliers reports' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Expand Suppliers reports' })).toHaveAttribute('aria-expanded', 'false');
  await expect(page.getByRole('button', { name: 'Collapse Finance & Payables reports' })).toHaveAttribute('aria-expanded', 'true');
  await expect(reportsNav.getByRole('button', { name: 'Invoiced', exact: true })).toHaveAttribute('aria-current', 'page');

  // The active group stays open across a reload; the others stay collapsed.
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Invoiced', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Expand Suppliers reports' })).toHaveAttribute('aria-expanded', 'false');
  await expect(page.getByRole('button', { name: 'Collapse Finance & Payables reports' })).toHaveAttribute('aria-expanded', 'true');

  // The rail always shows the active parent and page, with the active area highlighted.
  await expect(reportsNav.locator('#area-reports-payables')).toBeVisible();
  await expect(reportsNav.getByRole('button', { name: 'Invoiced', exact: true })).toHaveAttribute('aria-current', 'page');
  await expect(reportsNav.locator('.navset').filter({ has: page.locator('#area-reports-payables') }).locator('.navpair'))
    .toHaveClass(/selectedNav/);

  // Only one group is open at a time: opening another collapses the rest.
  await page.getByRole('button', { name: 'Expand Procurement reports' }).click();
  await expect(page.getByRole('button', { name: 'Collapse Procurement reports' })).toHaveAttribute('aria-expanded', 'true');
  await expect(page.getByRole('button', { name: 'Expand Finance & Payables reports' })).toHaveAttribute('aria-expanded', 'false');
  await expect(page.locator('#area-reports-payables')).toHaveCount(0);

  // The approved rail is a fixed navy pane with its own scroll; the report
  // tree inside it does not add a second nested scrollbar.
  const scrollState = await reportsNav.evaluate((node) => {
    const style = globalThis.getComputedStyle(node);
    const sidebar = node.closest('.sidebar');
    const sidebarStyle = sidebar ? globalThis.getComputedStyle(sidebar) : null;
    return {
      navOverflowY: style.overflowY,
      sidebarOverflowY: sidebarStyle ? sidebarStyle.overflowY : null,
      sidebarPosition: sidebarStyle ? sidebarStyle.position : null,
    };
  });
  expect(['auto', 'scroll']).not.toContain(scrollState.navOverflowY);
  expect(scrollState.sidebarPosition).toBe('fixed');
  expect(scrollState.sidebarOverflowY).toBe('auto');
  expect(await page.evaluate(() => globalThis.document.documentElement.scrollWidth <= globalThis.window.innerWidth)).toBe(true);

  // Corrupt storage falls back safely instead of breaking the rail.
  await page.evaluate(() => globalThis.localStorage.setItem('jod-report-tree', '{not-json'));
  await page.reload();
  await expect(page.getByRole('navigation', { name: 'Registered reports' }).locator('.navset')).toHaveCount(5);

  // Below the drawer breakpoint at 800px the hidden rail keeps the page within the viewport.
  await page.setViewportSize({ width: 800, height: 844 });
  await expect(reportsNav).toBeHidden();
  expect(await page.evaluate(() => globalThis.document.documentElement.scrollWidth <= globalThis.window.innerWidth)).toBe(true);

  // Phone width: the closed drawer hides the rail; opened, it focuses the
  // first workspace control and the area tree stays reachable by keyboard,
  // with no page-wide overflow.
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(reportsNav).toBeHidden();
  expect(await page.evaluate(() => globalThis.document.documentElement.scrollWidth <= globalThis.window.innerWidth)).toBe(true);
  await page.getByRole('button', { name: 'Open navigation' }).click();
  const primaryNav = page.getByRole('navigation', { name: 'Primary' });
  await expect(primaryNav.getByRole('button', { name: 'Home', exact: true })).toBeFocused();
  await expect(reportsNav).toBeVisible();
  await primaryNav.getByRole('button', { name: /^Action centre/ }).focus();
  await page.keyboard.press('Tab');
  await expect(primaryNav.getByRole('button', { name: 'My favourites', exact: true })).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(reportsNav.getByRole('button', { name: 'Procurement', exact: true })).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(page.getByRole('button', { name: 'Expand Procurement reports' })).toBeFocused();
  expect(await page.evaluate(() => globalThis.document.documentElement.scrollWidth <= globalThis.window.innerWidth)).toBe(true);
});

test('rail report dots distinguish available, held and upcoming with accessible names and a legend', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByText('Unaudited management information')).toBeVisible();

  // A short legend sits with the rail tree where the dots appear. A ready route is
  // "Screen ready" (screen exists); data availability is shown in each report.
  const legend = page.getByRole('group', { name: 'Report status legend' });
  await expect(legend).toBeVisible();
  for (const label of ['Screen ready', 'Held report', 'Upcoming report', 'Not published yet']) {
    await expect(legend.getByText(label, { exact: true })).toBeVisible();
  }
  await expect(legend.getByText('Data status is shown in the report.', { exact: true })).toBeVisible();
  await expect(legend.getByText('Published', { exact: true })).toHaveCount(0);
  const dotStyles = await legend.locator('.availability-dot').evaluateAll((dots) => dots.map((dot) => {
    const style = globalThis.getComputedStyle(dot);
    return {
      key: [...dot.classList].find((name) => name.startsWith('dot-'))?.slice(4) ?? '',
      background: style.backgroundColor,
      radius: style.borderRadius,
      borderStyle: style.borderTopStyle,
    };
  }));
  const byKey = Object.fromEntries(dotStyles.map((style) => [style.key, style]));
  expect(Object.keys(byKey).sort()).toEqual(['available', 'held', 'unpublished', 'upcoming']);
  // Available is a filled blue circle, Held a filled square in a different colour, and
  // Upcoming a hollow dashed ring: distinguishable without relying on colour alone.
  expect(byKey.available.background).not.toBe(byKey.held.background);
  expect(byKey.available.radius).not.toBe(byKey.held.radius);
  expect(byKey.available.borderStyle).toBe('none');
  expect(byKey.held.borderStyle).toBe('none');
  expect(byKey.upcoming.background).toBe('rgba(0, 0, 0, 0)');
  expect(byKey.upcoming.borderStyle).toBe('dashed');
  // AUD-72: Not published yet is a hollow solid ring, unlike the filled and the dashed marks.
  expect(byKey.unpublished.background).toBe('rgba(0, 0, 0, 0)');
  expect(byKey.unpublished.borderStyle).toBe('solid');

  // Each report dot has an accessible name; the report button keeps its exact title name.
  await page.getByRole('button', { name: 'Expand Finance & Payables reports' }).click();
  const reportsNav = page.getByRole('navigation', { name: 'Registered reports' });
  const invoiced = reportsNav.getByRole('button', { name: 'Invoiced', exact: true });
  await expect(invoiced).toBeVisible();
  const invoicedDot = reportsNav.getByRole('img', { name: 'Screen ready: Invoiced', exact: true });
  await expect(invoicedDot).toBeVisible();
  await expect(invoicedDot).toHaveClass(/dot-available/);
  await expect(invoicedDot).toHaveAttribute('data-readiness', 'ready');

  // The pinned and recent rail uses the same dot and accessible name.
  await invoiced.click();
  await expect(page.getByRole('heading', { name: 'Invoiced', exact: true })).toBeVisible();
  const pinned = page.getByRole('navigation', { name: 'Pinned and recent reports' });
  await expect(pinned.getByRole('button', { name: 'Invoiced', exact: true })).toBeVisible();
  await expect(pinned.getByRole('img', { name: 'Screen ready: Invoiced', exact: true })).toBeVisible();
});

test('scope picker and company list add no nested scroll and keep opaque surfaces in both themes', async ({ page }) => {
  // The shared top-bar scope popover stays on report routes (Home uses the
  // compact filter dialog instead), so exercise its picker here.
  await page.goto('/#/report/invoiced');
  await expect(page.getByText('Unaudited management information')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Invoiced', exact: true })).toBeVisible();
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.addScriptTag({ content: axe.source });

  // The approved desktop rail is the fixed navy pane; its report tree does
  // not add a second nested scrollbar of its own.
  const rail = page.locator('.sidebar');
  expect(await rail.evaluate((node) => globalThis.getComputedStyle(node).position)).toBe('fixed');
  const reportsNav = page.getByRole('navigation', { name: 'Registered reports' });
  expect(['auto', 'scroll']).not.toContain(
    await reportsNav.evaluate((node) => globalThis.getComputedStyle(node).overflowY),
  );

  const scopeButton = page.locator('.scope-summary');
  const scopePopover = page.getByRole('dialog', { name: 'Report scope' });
  await scopeButton.click();
  await expect(scopePopover).toBeVisible();
  await expect(scopePopover.locator('.company-list')).toBeVisible();

  // The scope picker is an opaque surface, not glass over report text.
  const popoverSurface = await scopePopover.evaluate((node) => {
    const style = globalThis.getComputedStyle(node);
    return {
      backgroundColor: style.backgroundColor,
      backgroundImage: style.backgroundImage,
      backdropFilter: style.backdropFilter || style.webkitBackdropFilter || 'none',
    };
  });
  expect(popoverSurface.backgroundColor).toMatch(/^rgb\(/);
  expect(popoverSurface.backgroundImage).toBe('none');
  expect(popoverSurface.backdropFilter).toBe('none');

  // The company list grows inside the popover's single scroll context; it
  // has no separate scrollbar or clipped max height of its own.
  const listBox = await scopePopover.locator('.company-list').evaluate((node) => {
    const style = globalThis.getComputedStyle(node);
    return {
      overflowX: style.overflowX,
      overflowY: style.overflowY,
      maxHeight: style.maxHeight,
      scrollHeight: node.scrollHeight,
      clientHeight: node.clientHeight,
    };
  });
  expect(['auto', 'scroll']).not.toContain(listBox.overflowX);
  expect(['auto', 'scroll']).not.toContain(listBox.overflowY);
  expect(listBox.maxHeight).toBe('none');
  expect(listBox.scrollHeight).toBeLessThanOrEqual(listBox.clientHeight + 1);
  const inputSurface = await scopePopover.getByLabel('Search companies')
    .evaluate((node) => globalThis.getComputedStyle(node).backgroundColor);
  expect(inputSurface).toMatch(/^rgb\(/);

  expect(await violations(scopePopover)).toEqual([]);

  await page.keyboard.press('Escape');
  await switchTheme(page, 'dark');
  await scopeButton.click();
  await expect(scopePopover).toBeVisible();
  await expect(scopePopover).toHaveCSS('background-color', 'rgb(18, 31, 53)');
  expect(await violations(scopePopover)).toEqual([]);
  await page.keyboard.press('Escape');
});

test('a report of loaded data shows its load time beside the title and marks unsupported period and currency not applied', async ({ page }) => {
  await page.route(/\/odata\/v4\/invoice-timing\//, async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname.endsWith('/Coverage')) {
      await route.fulfill({ json: { value: [{ version: 11, company_code: 'S001', loaded_at: '2026-12-12T15:45:00.000Z', source_invoice_count: 8, pair_rows: 5, ambiguous_invoices: 3 }] } });
      return;
    }
    if (url.pathname.endsWith('/Groups')) {
      await route.fulfill({ json: { value: [{ version: 11, company_code: 'S001', metric_revision: 'invoice-timing-v1', definition: 'Invoice posting date minus receipt posting date in whole calendar days.', status: 'available', measured: 3, unknown: 2, ambiguous_invoices: 3, median_days: '0.0', exception_count: 2, earliest_exception_days: -5, latest_exception_days: -1 }] } });
      return;
    }
    await route.continue();
  });
  await page.goto('/');
  await expect(page.getByText('Unaudited management information')).toBeVisible();
  await page.evaluate(() => { globalThis.location.hash = '#/report/invoice-timing'; });
  await expect(page.getByRole('heading', { name: 'Invoice Timing', exact: true })).toBeVisible();
  const bar = page.getByRole('region', { name: 'Report filters' });
  await bar.getByRole('button', { name: /^(Edit filters|Companies:)/ }).click();
  const dialog = page.getByRole('dialog', { name: 'Dashboard filters' });
  await dialog.getByRole('checkbox', { name: 'S001' }).check();
  await dialog.getByLabel('Period').selectOption('Custom');
  await dialog.getByLabel('Posted from').fill('2026-01-01');
  await dialog.getByLabel('Posted to').fill('2026-03-31');
  await dialog.getByRole('button', { name: 'Apply filters' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Invoice Timing report' })).toBeVisible();
  await expect(page.locator('.report-title-line')).toContainText('Data loaded 12 Dec 2026, 15:45');
  await expect(page.locator('.report-title-line')).not.toContainText('As of');
  await expect(bar).toContainText('Not applied — data as loaded');
  await expect(bar).toContainText('Not applied — this report has no currency amounts');
  await expect(bar.locator('.filter-segment-button').nth(2)).toHaveAttribute('title', 'No amounts in this report');
  await expect(bar.getByText(/no approved server-side conversion contract/)).toHaveCount(0);
  // Invoice Timing counts lines and days only: it keeps the Group EUR choice on
  // its applied scope and says there are no amounts when that choice is on.
  const scope = page.getByRole('region', { name: 'Applied scope' });
  await expect(scope.getByRole('button', { name: 'Group EUR' })).toBeEnabled();
  await expect(scope.getByRole('button', { name: 'Company currency' })).toHaveAttribute('aria-pressed', 'true');
  await expect(scope.getByText('No amounts in this report', { exact: true })).toHaveCount(0);
  await scope.getByRole('button', { name: 'Group EUR' }).click();
  await expect(scope.getByRole('button', { name: 'Group EUR' })).toHaveAttribute('aria-pressed', 'true');
  await expect(scope.getByText('No amounts in this report', { exact: true })).toBeVisible();
});

test('the load time label says per company when the returned times differ', async ({ page }) => {
  await page.route(/\/odata\/v4\/invoice-timing\//, async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname.endsWith('/Coverage')) {
      await route.fulfill({
        json: {
          value: [
            { version: 11, company_code: 'S001', loaded_at: '2026-12-12T15:45:00.000Z', source_invoice_count: 8, pair_rows: 5, ambiguous_invoices: 3 },
            { version: 11, company_code: 'S002', loaded_at: '2026-12-13T09:30:00.000Z', source_invoice_count: 4, pair_rows: 3, ambiguous_invoices: 1 },
          ],
        },
      });
      return;
    }
    if (url.pathname.endsWith('/Groups')) {
      await route.fulfill({
        json: {
          value: [
            { version: 11, company_code: 'S001', metric_revision: 'invoice-timing-v1', definition: 'Invoice posting date minus receipt posting date in whole calendar days.', status: 'available', measured: 3, unknown: 2, ambiguous_invoices: 3, median_days: '0.0', exception_count: 2, earliest_exception_days: -5, latest_exception_days: -1 },
            { version: 11, company_code: 'S002', metric_revision: 'invoice-timing-v1', definition: 'Invoice posting date minus receipt posting date in whole calendar days.', status: 'available', measured: 1, unknown: 2, ambiguous_invoices: 1, median_days: '1.0', exception_count: 1, earliest_exception_days: 1, latest_exception_days: 1 },
          ],
        },
      });
      return;
    }
    await route.continue();
  });
  await page.goto('/');
  await expect(page.getByText('Unaudited management information')).toBeVisible();
  await page.evaluate(() => { globalThis.location.hash = '#/report/invoice-timing'; });
  await expect(page.getByRole('heading', { name: 'Invoice Timing', exact: true })).toBeVisible();
  const bar = page.getByRole('region', { name: 'Report filters' });
  await bar.getByRole('button', { name: /^(Edit filters|Companies:)/ }).click();
  const dialog = page.getByRole('dialog', { name: 'Dashboard filters' });
  await dialog.getByRole('checkbox', { name: 'S001' }).check();
  await dialog.getByRole('checkbox', { name: 'S002' }).check();
  await dialog.getByLabel('Period').selectOption('Custom');
  await dialog.getByLabel('Posted from').fill('2026-01-01');
  await dialog.getByLabel('Posted to').fill('2026-03-31');
  await dialog.getByRole('button', { name: 'Apply filters' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Invoice Timing report' })).toBeVisible();
  const titleLine = page.locator('.report-title-line');
  await expect(titleLine).toContainText('Data load time per company');
  await expect(titleLine).not.toContainText('12 Dec 2026');
  await expect(titleLine).not.toContainText('13 Dec 2026');
});
