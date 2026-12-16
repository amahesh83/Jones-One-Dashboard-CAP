import { expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';

test('shell navigation, explicit scope, theme and responsive menu', async ({ page }) => {
  let summaryRequests = 0;
  page.on('request', (request) => {
    if (request.url().includes('/odata/v4/invoiced/summary(')) summaryRequests += 1;
  });
  await page.goto('/');
  await expect(page.getByText('Unaudited management information')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Good work starts with a clear view.' })).toBeVisible();

  // The scope lives in the top-bar popover, closed until opened.
  const scopeButton = page.locator('.scope-summary');
  const scopePopover = page.getByRole('dialog', { name: 'Report scope' });
  await expect(scopeButton).toContainText('No scope selected');
  await expect(scopePopover).toHaveCount(0);
  await scopeButton.click();
  await expect(scopePopover).toBeVisible();
  await expect(scopePopover.locator('.scope-form')).toHaveCount(1);
  await expect(scopeButton).toHaveAttribute('aria-expanded', 'true');
  await expect(scopeButton).toHaveAttribute('aria-controls', 'scope-popover');

  // No company or date is assumed, and "all" remains an explicit opt-in.
  const allCompanies = page.getByRole('checkbox', { name: 'All companies I can access' });
  await expect(allCompanies).not.toBeChecked();
  await expect(page.getByLabel('Posted from')).toHaveValue('');
  await expect(page.getByLabel('Posted to')).toHaveValue('');
  await expect(page.getByRole('button', { name: 'Show' })).toBeDisabled();

  // Esc closes the popover and returns focus to the scope button.
  await page.keyboard.press('Escape');
  await expect(scopePopover).toHaveCount(0);
  await expect(scopeButton).toHaveAttribute('aria-expanded', 'false');
  await expect(scopeButton).toBeFocused();

  // Clicking outside also closes it, leaving focus with the clicked content.
  await scopeButton.click();
  await expect(scopePopover).toBeVisible();
  await page.getByText('Unaudited management information').click();
  await expect(scopePopover).toHaveCount(0);

  await scopeButton.click();
  await expect(scopePopover.locator('.scope-form')).toHaveCount(1);
  await expect(allCompanies).not.toBeChecked();
  await page.getByRole('checkbox', { name: 'S001' }).check();
  await expect(page.getByRole('button', { name: 'Show' })).toBeEnabled();
  await page.getByLabel('Posted from').fill('2025-01-01');
  await expect(page.getByLabel('Posted to')).toHaveJSProperty('required', true);
  await page.getByLabel('Posted to').fill('2025-12-31');
  // Keep the journey independent of the fixture's coverage dates after checking the paired controls.
  await page.getByLabel('Posted from').fill('');
  await page.getByLabel('Posted to').fill('');

  await page.getByRole('button', { name: 'Show' }).click();
  // Apply closes the popover and returns focus to the scope button.
  await expect(scopePopover).toHaveCount(0);
  await expect(scopeButton).toBeFocused();
  await page.getByRole('button', { name: 'Expand Payables reports' }).click();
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
  let download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export CSV' }).click();
  let csv = await readFile(await (await download).path(), 'utf8');
  expect(csv).toContain('S002');
  expect(csv).not.toContain('S001');

  // Reapplying the same scope also starts a fresh report request.
  await page.getByRole('button', { name: 'S002' }).first().click();
  await expect(scopePopover).toBeVisible();
  await expect(page.getByRole('checkbox', { name: 'S002' })).toBeChecked();
  await page.getByRole('button', { name: 'Show' }).click();
  await expect(scopePopover).toHaveCount(0);
  await expect(scopeButton).toBeFocused();
  await expect.poll(() => summaryRequests).toBe(4);
  await expect(card.getByRole('cell', { name: 'S002', exact: true }).first()).toBeVisible();
  await expect(card.getByRole('cell', { name: 'S001', exact: true })).toHaveCount(0);
  rows = page.getByRole('region', { name: 'Rows' });
  await expect(rows.getByRole('cell', { name: 'S002', exact: true }).first()).toBeVisible();
  await expect(rows.getByRole('cell', { name: 'S001', exact: true })).toHaveCount(0);
  await page.getByRole('tab', { name: 'Exports' }).click();
  download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export CSV' }).click();
  csv = await readFile(await (await download).path(), 'utf8');
  expect(csv).toContain('S002');
  expect(csv).not.toContain('S001');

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

  // The palette's Choose-scope action opens the same popover, first control focused.
  await searchButton.click();
  const scopeDialog = page.getByRole('dialog', { name: 'Search pages and actions' });
  await scopeDialog.getByLabel('Search pages and actions').fill('Choose report scope');
  await scopeDialog.getByRole('button', { name: /Choose report scope/ }).click();
  await expect(scopePopover).toBeVisible();
  await expect(scopePopover.locator('.scope-form')).toHaveCount(1);
  await expect(page.getByRole('checkbox', { name: 'All companies I can access' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(scopePopover).toHaveCount(0);
  await expect(scopeButton).toBeFocused();

  await page.getByRole('navigation', { name: 'Primary' }).getByRole('button', { name: 'Settings' }).click();
  await page.getByRole('combobox', { name: 'Theme' }).selectOption('dark');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await page.getByLabel('Menu position').selectOption('top');
  await expect(page.locator('.app-shell')).toHaveClass(/menu-top/);
  await expect(page.getByRole('navigation', { name: 'Primary' }).getByRole('button', { name: 'Reports' })).toBeVisible();
  await page.getByLabel('Header size').selectOption('compact');
  await expect(page.locator('.app-shell')).toHaveClass(/compact-header/);

  await page.getByLabel('Menu position').selectOption('left');
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByRole('button', { name: 'Open navigation' })).toBeVisible();
  await page.getByRole('button', { name: 'Open navigation' }).click();
  await expect(page.locator('.sidebar')).toHaveClass(/menu-open/);
  await expect(page.getByRole('navigation', { name: 'Primary' }).getByRole('button', { name: 'Reports' })).toBeVisible();
});

test('hash routes support Back, the area toggle, recent reports and not-found', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Good work starts with a clear view.' })).toBeVisible();
  expect(page.url()).not.toContain('#/');

  const reportsNav = page.getByRole('navigation', { name: 'Registered reports' });
  for (const area of ['Procurement', 'Payables', 'Projects & subcontracts', 'Suppliers', 'Group finance']) {
    await expect(reportsNav.getByRole('button', { name: area, exact: true })).toBeVisible();
  }
  // The rail total is the sum of the per-area counts, computed here rather
  // than hard-coded so adding a report cannot stale this assertion.
  const perAreaCounts = await reportsNav.locator('.area-count').evaluateAll(
    (elements) => elements.map((element) => Number(element.textContent.trim())),
  );
  const expectedReportCount = perAreaCounts.reduce((total, count) => total + count, 0);
  expect(expectedReportCount).toBeGreaterThan(0);
  await expect(page.locator('.reports-count')).toHaveText(String(expectedReportCount));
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

  const payablesToggle = page.getByRole('button', { name: 'Expand Payables reports' });
  await payablesToggle.click();
  await expect(page.getByRole('button', { name: 'Collapse Payables reports' }))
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
  await expect(page.getByRole('link', { name: 'Payables' })).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Pinned and recent reports' })
    .getByRole('button', { name: 'Invoiced', exact: true })).toBeVisible();

  await page.getByRole('link', { name: 'Payables' }).click();
  await expect(page.getByRole('heading', { name: 'Payables', exact: true })).toBeVisible();
  await expect(page).toHaveURL(/#\/area\/payables$/);
  // The interim area stub is scope-free by design (it reads no scoped data);
  // UI-14's area overview is where a scope control will be added.
  await expect(page.locator('.scope-form, .scope-prompt, .scope-summary')).toHaveCount(0);

  await page.goBack();
  await expect(page.getByRole('heading', { name: 'Invoiced', exact: true })).toBeVisible();
  await page.goForward();
  await expect(page.getByRole('heading', { name: 'Payables', exact: true })).toBeVisible();

  await page.evaluate(() => { globalThis.location.hash = '#/no-such-page'; });
  await expect(page.getByRole('heading', { name: 'Page not found' })).toBeVisible();
  await expect(page.locator('.scope-form, .scope-prompt, .scope-summary')).toHaveCount(0);
  await page.locator('.not-found-panel').getByRole('button', { name: 'Home' }).click();
  await expect(page.getByRole('heading', { name: 'Good work starts with a clear view.' })).toBeVisible();
  await expect(page).toHaveURL(/#\/home$/);

  // Bare #/admin opens the first admin page by order (Data Feeds, order 90).
  // The page renders its own h1 too, so assert the shell page heading.
  await page.evaluate(() => { globalThis.location.hash = '#/admin'; });
  await expect(page.locator('.report-page-heading h1', { hasText: 'Data Feeds' })).toBeVisible();

  // Route ids are kind-checked: a report id under #/admin and an admin id
  // under #/report are both not found.
  await page.evaluate(() => { globalThis.location.hash = '#/admin/invoiced'; });
  await expect(page.getByRole('heading', { name: 'Page not found' })).toBeVisible();
  await page.evaluate(() => { globalThis.location.hash = '#/report/data-feeds'; });
  await expect(page.getByRole('heading', { name: 'Page not found' })).toBeVisible();
});
