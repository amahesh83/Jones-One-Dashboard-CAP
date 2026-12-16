import { expect, test } from '@playwright/test';

async function openScope(page) {
  const scopeButton = page.locator('.scope-summary');
  const scopePopover = page.getByRole('dialog', { name: 'Report scope' });
  await scopeButton.click();
  await expect(scopePopover).toBeVisible();
  await expect(scopePopover.locator('.scope-form')).toHaveCount(1);
}

test('mobile report rail and palette keep keyboard focus on close and navigation', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await expect(page.getByText('Unaudited management information')).toBeVisible();
  await openScope(page);
  await page.getByRole('checkbox', { name: 'S001' }).check();
  await page.getByRole('button', { name: 'Show' }).click();

  const menuButton = page.locator('.mobile-menu-button');
  const reports = page.getByRole('navigation', { name: 'Registered reports' });
  const primary = page.getByRole('navigation', { name: 'Primary' });
  await expect(menuButton).toHaveAccessibleName('Open navigation');
  await menuButton.focus();
  await menuButton.press('Enter');
  await expect(menuButton).toHaveAttribute('aria-expanded', 'true');

  // Opening the menu focuses the first visible tree control: the first
  // area toggle. Expand Procurement first (Show stays on Home, which is
  // neither a report nor an area route, so no area auto-expands, Procurement
  // starts collapsed and renders no report buttons); only then does Tab
  // reach PO Overview after the area name.
  const firstTreeControl = page.getByRole('button', { name: /Procurement reports/ });
  await expect(firstTreeControl).toBeFocused();
  await expect(firstTreeControl).toHaveAccessibleName('Expand Procurement reports');
  await page.keyboard.press('Enter');
  await expect(firstTreeControl).toHaveAccessibleName('Collapse Procurement reports');
  await expect(firstTreeControl).toHaveAttribute('aria-expanded', 'true');
  await expect(firstTreeControl).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(reports.getByRole('button', { name: 'Procurement', exact: true })).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(reports.getByRole('button', { name: 'PO Overview', exact: true })).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(reports.getByRole('button', { name: 'Procurement', exact: true })).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(firstTreeControl).toBeFocused();

  // Tabbing forward from the last visible sidebar control closes the menu
  // and returns focus to the menu button.
  await reports.getByRole('button', { name: 'Group finance', exact: true }).focus();
  await page.keyboard.press('Tab');
  await expect(menuButton).toHaveAttribute('aria-expanded', 'false');
  await expect(menuButton).toBeFocused();

  // Shift+Tab walks back through the named primary controls; leaving the
  // first one backwards closes the menu and focuses the skip link.
  await menuButton.press('Enter');
  await expect(firstTreeControl).toBeFocused();
  for (const label of ['Settings', 'Information', 'Reports', 'Needs you', 'Home']) {
    await page.keyboard.press('Shift+Tab');
    await expect(primary.getByRole('button', { name: label })).toBeFocused();
  }
  await page.keyboard.press('Shift+Tab');
  await expect(menuButton).toHaveAttribute('aria-expanded', 'false');
  await expect(page.getByRole('link', { name: 'Skip to content' })).toBeFocused();

  // Enter on a named report closes the menu and focuses the main content.
  // Procurement is still expanded from above, so Tab reaches PO Overview.
  await menuButton.focus();
  await menuButton.press('Enter');
  await expect(firstTreeControl).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(reports.getByRole('button', { name: 'Procurement', exact: true })).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(reports.getByRole('button', { name: 'PO Overview', exact: true })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.locator('.report-page-heading h1', { hasText: 'PO Overview' })).toBeVisible();
  await expect(menuButton).toHaveAttribute('aria-expanded', 'false');
  await expect(page.locator('#main-content')).toBeFocused();

  // Escape closes the menu and returns focus to its opener.
  await menuButton.focus();
  await menuButton.press('Enter');
  await expect(menuButton).toHaveAttribute('aria-expanded', 'true');
  await expect(firstTreeControl).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(menuButton).toHaveAttribute('aria-expanded', 'false');
  await expect(menuButton).toBeFocused();

  // At the wider width there is no menu button to return to, so Escape
  // focuses the main content instead.
  await menuButton.press('Enter');
  await expect(firstTreeControl).toBeFocused();
  await page.setViewportSize({ width: 800, height: 844 });
  await page.keyboard.press('Escape');
  await expect(menuButton).toHaveAttribute('aria-expanded', 'false');
  await expect(page.locator('#main-content')).toBeFocused();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(menuButton).toHaveAttribute('aria-expanded', 'false');

  // Palette accessible names are "<title> <area>", so anchor each locator to
  // the full name: searching "Invoiced" also lists "Invoiced by company".
  for (const [query, paletteName] of [
    ['Invoiced', /^Invoiced Payables/],
    ['Paid', /^Paid Payables/],
    ['Invoice Timing', /^Invoice Timing Payables/],
    ['Down Payment Chains', /^Down Payment Chains/],
  ]) {
    await page.keyboard.press('Control+k');
    const palette = page.getByRole('dialog', { name: 'Search pages and actions' });
    const search = palette.getByLabel('Search pages and actions');
    await search.fill(query);
    await search.press('ArrowDown');
    const result = palette.getByRole('button', { name: paletteName });
    await expect(result).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.locator('.report-page-heading h1', { hasText: query })).toBeVisible();
    await expect(page.locator('#main-content')).toBeFocused();
  }

  await page.getByRole('button', { name: /Search/ }).click();
  const palette = page.getByRole('dialog', { name: 'Search pages and actions' });
  await palette.getByLabel('Search pages and actions').press('Escape');
  await expect(page.getByRole('button', { name: /Search/ })).toBeFocused();

  // Exactly 680px is still the mobile width: the menu button shows, Escape
  // closes the opened menu and returns focus to it.
  await page.setViewportSize({ width: 680, height: 844 });
  const boundaryMenuButton = page.locator('.mobile-menu-button');
  await expect(boundaryMenuButton).toBeVisible();
  await boundaryMenuButton.focus();
  await boundaryMenuButton.press('Enter');
  await expect(boundaryMenuButton).toHaveAttribute('aria-expanded', 'true');
  await page.keyboard.press('Escape');
  await expect(boundaryMenuButton).toHaveAttribute('aria-expanded', 'false');
  await expect(boundaryMenuButton).toBeFocused();
});
