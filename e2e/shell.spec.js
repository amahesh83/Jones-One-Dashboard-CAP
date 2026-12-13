import { expect, test } from '@playwright/test';

test('shell navigation, explicit scope, theme and responsive menu', async ({ page }) => {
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
  const card = page.getByRole('region', { name: 'Invoiced' });
  await expect(card.getByRole('cell', { name: 'S001' }).first()).toBeVisible();
  await card.getByText('How is this calculated?').click();
  await expect(card.getByText(/Data version \d+,/)).toBeVisible();
  await expect(page.getByText('S001', { exact: true }).first()).toBeVisible();

  await page.keyboard.press('Control+k');
  const dialog = page.getByRole('dialog', { name: 'Search pages and actions' });
  await expect(dialog).toBeVisible();
  const searchInput = dialog.getByLabel('Search pages and actions');
  await searchInput.fill('information');
  await searchInput.press('ArrowDown');
  await expect(dialog.getByRole('button', { name: /Information Page/ })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: 'Information', exact: true })).toBeVisible();

  await page.getByRole('navigation', { name: 'Primary' }).getByRole('button', { name: 'Settings' }).click();
  await page.getByRole('combobox', { name: 'Theme' }).selectOption('dark');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await page.getByLabel('Menu position').selectOption('top');
  await expect(page.locator('.app-shell')).toHaveClass(/menu-top/);
  await page.getByLabel('Header size').selectOption('compact');
  await expect(page.locator('.app-shell')).toHaveClass(/compact-header/);

  await page.getByLabel('Menu position').selectOption('left');
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByRole('button', { name: 'Open navigation' })).toBeVisible();
  await page.getByRole('button', { name: 'Open navigation' }).click();
  await expect(page.locator('.sidebar')).toHaveClass(/menu-open/);
  await expect(page.getByRole('navigation', { name: 'Primary' }).getByRole('button', { name: 'Settings' })).toBeVisible();
});
