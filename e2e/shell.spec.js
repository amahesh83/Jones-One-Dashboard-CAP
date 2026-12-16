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

  // No company or date is assumed, and "all" remains an explicit opt-in.
  const allCompanies = page.getByRole('checkbox', { name: 'All companies I can access' });
  await expect(allCompanies).not.toBeChecked();
  await expect(page.getByLabel('Posted from')).toHaveValue('');
  await expect(page.getByLabel('Posted to')).toHaveValue('');
  await expect(page.getByRole('button', { name: 'Show' })).toBeDisabled();

  await page.getByRole('checkbox', { name: 'S001' }).check();
  await expect(page.getByRole('button', { name: 'Show' })).toBeEnabled();
  await page.getByLabel('Posted from').fill('2025-01-01');
  await expect(page.getByLabel('Posted to')).toHaveJSProperty('required', true);
  await page.getByLabel('Posted to').fill('2025-12-31');
  // Keep the journey independent of the fixture's coverage dates after checking the paired controls.
  await page.getByLabel('Posted from').fill('');
  await page.getByLabel('Posted to').fill('');

  await page.getByRole('button', { name: 'Show' }).click();
  await page.getByRole('navigation', { name: 'Registered reports' }).getByRole('button', { name: 'Invoiced', exact: true }).click();
  const card = page.getByRole('region', { name: 'Invoiced' });
  await expect(card.getByRole('cell', { name: 'S001' }).first()).toBeVisible();
  await card.getByText('How is this calculated?').click();
  await expect(card.getByText(/Data version \d+,/)).toBeVisible();
  await expect(page.getByText('S001', { exact: true }).first()).toBeVisible();
  await expect.poll(() => summaryRequests).toBe(2);

  // Changing scope remounts the report; neither its card, rows nor export may keep S001.
  await page.getByRole('button', { name: 'S001' }).first().click();
  await page.getByRole('checkbox', { name: 'S001' }).uncheck();
  await page.getByRole('checkbox', { name: 'S002' }).check();
  await page.getByRole('button', { name: 'Show' }).click();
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
  await expect(page.getByRole('checkbox', { name: 'S002' })).toBeChecked();
  await page.getByRole('button', { name: 'Show' }).click();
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
