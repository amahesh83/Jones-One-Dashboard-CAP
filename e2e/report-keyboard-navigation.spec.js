import { expect, test } from '@playwright/test';

test('mobile report rail and palette keep keyboard focus on close and navigation', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await expect(page.getByText('Unaudited management information')).toBeVisible();
  await page.getByRole('checkbox', { name: 'S001' }).check();
  await page.getByRole('button', { name: 'Show' }).click();

  const menuButton = page.locator('.mobile-menu-button');
  await expect(menuButton).toHaveAccessibleName('Open navigation');
  await menuButton.focus();
  await menuButton.press('Enter');
  await expect(menuButton).toHaveAttribute('aria-expanded', 'true');
  const reports = page.getByRole('navigation', { name: 'Registered reports' });
  const reportLinks = reports.getByRole('button');
  await expect(reportLinks.first()).toBeFocused();
  await expect(reportLinks.first()).toHaveAccessibleName('Invoiced');
  await page.keyboard.press('Enter');
  await expect(page.locator('.report-page-heading h1', { hasText: 'Invoiced' })).toBeVisible();
  await expect(menuButton).toHaveAttribute('aria-expanded', 'false');
  await expect(page.locator('#main-content')).toBeFocused();

  await menuButton.focus();
  await menuButton.press('Enter');
  await expect(menuButton).toHaveAttribute('aria-expanded', 'true');
  await expect(reportLinks.first()).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(menuButton).toHaveAttribute('aria-expanded', 'false');
  await expect(menuButton).toBeFocused();

  await menuButton.press('Enter');
  await expect(reportLinks.first()).toBeFocused();
  await page.setViewportSize({ width: 800, height: 844 });
  await page.keyboard.press('Escape');
  await expect(menuButton).toHaveAttribute('aria-expanded', 'false');
  await expect(page.locator('#main-content')).toBeFocused();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(menuButton).toHaveAttribute('aria-expanded', 'false');

  for (const title of ['Invoiced', 'Paid', 'Invoice Timing', 'Down Payment Chains']) {
    await page.keyboard.press('Control+k');
    const palette = page.getByRole('dialog', { name: 'Search pages and actions' });
    const search = palette.getByLabel('Search pages and actions');
    await search.fill(title);
    await search.press('ArrowDown');
    const result = palette.getByRole('button', { name: new RegExp(title) });
    await expect(result).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.locator('.report-page-heading h1', { hasText: title })).toBeVisible();
    await expect(page.locator('#main-content')).toBeFocused();
  }

  await page.getByRole('button', { name: /Search/ }).click();
  const palette = page.getByRole('dialog', { name: 'Search pages and actions' });
  await palette.getByLabel('Search pages and actions').press('Escape');
  await expect(page.getByRole('button', { name: /Search/ })).toBeFocused();
});
