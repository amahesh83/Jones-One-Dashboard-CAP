import { expect, test } from '@playwright/test';

async function openHomeWithScope(page) {
  await page.goto('/');
  await expect(page.getByText('Unaudited management information')).toBeVisible();
  await expect(page.getByRole('heading', { level: 1, name: 'Business overview', exact: true })).toBeVisible();
  const filterBar = page.getByRole('region', { name: 'Report filters' });
  const editFilters = filterBar.getByRole('button', { name: 'Edit filters' });
  await editFilters.click();
  const dialog = page.getByRole('dialog', { name: 'Dashboard filters' });
  await expect(dialog).toBeVisible();
  await dialog.getByRole('checkbox', { name: 'S001' }).check();
  await dialog.getByRole('button', { name: 'Apply filters' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(editFilters).toBeFocused();
  await expect(filterBar).toContainText('S001');
}

test('mobile report rail and palette keep keyboard focus on close and navigation', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openHomeWithScope(page);

  const menuButton = page.locator('.mobile-menu-button');
  const reports = page.getByRole('navigation', { name: 'Registered reports' });
  const primary = page.getByRole('navigation', { name: 'Primary' });
  await expect(menuButton).toHaveAccessibleName('Open navigation');
  await menuButton.focus();
  await menuButton.press('Enter');
  await expect(menuButton).toHaveAttribute('aria-expanded', 'true');

  // Opening the menu focuses the first workspace control, Overview. All four
  // workspace destinations are enabled Tab stops; the report tree starts
  // collapsed, so each area offers its label then its Expand toggle.
  const overview = primary.getByRole('button', { name: 'Overview', exact: true });
  const compareNav = primary.getByRole('button', { name: 'Compare companies', exact: true });
  const actionCentre = primary.getByRole('button', { name: /^Action centre/ });
  const favouritesNav = primary.getByRole('button', { name: 'My favourites', exact: true });
  const procurement = reports.getByRole('button', { name: 'Procurement', exact: true });
  const procurementToggle = reports.getByRole('button', { name: /^(?:Expand|Collapse) Procurement reports$/ });
  const poOverview = reports.getByRole('button', { name: 'PO Overview', exact: true });
  await expect(overview).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(compareNav).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(actionCentre).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(favouritesNav).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(procurement).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(procurementToggle).toBeFocused();
  await expect(procurementToggle).toHaveAccessibleName('Expand Procurement reports');

  // Expanding keeps focus on the toggle and exposes the area's report buttons
  // immediately after it in the Tab order.
  await page.keyboard.press('Enter');
  await expect(procurementToggle).toHaveAccessibleName('Collapse Procurement reports');
  await expect(procurementToggle).toHaveAttribute('aria-expanded', 'true');
  await expect(procurementToggle).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(poOverview).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(procurementToggle).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(procurement).toBeFocused();

  // Tabbing forward from the last visible sidebar control closes the menu
  // and returns focus to the menu button.
  const allReports = page.getByRole('link', { name: 'All reports', exact: true });
  await allReports.focus();
  await page.keyboard.press('Tab');
  await expect(menuButton).toHaveAttribute('aria-expanded', 'false');
  await expect(menuButton).toBeFocused();

  // Shift+Tab from the first sidebar control closes the menu and focuses the
  // skip link instead of moving focus outside the page's first landmark.
  await menuButton.press('Enter');
  await expect(overview).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(menuButton).toHaveAttribute('aria-expanded', 'false');
  await expect(page.getByRole('link', { name: 'Skip to content' })).toBeFocused();

  // Enter on a named report closes the menu and focuses the main content.
  // Procurement is still expanded, so Tab reaches PO Overview after the
  // workspace controls, the area label and its Collapse toggle.
  await menuButton.focus();
  await menuButton.press('Enter');
  await expect(overview).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(compareNav).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(actionCentre).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(favouritesNav).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(procurement).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(reports.getByRole('button', { name: 'Collapse Procurement reports' })).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(poOverview).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { level: 1, name: 'PO Overview', exact: true })).toBeVisible();
  await expect(menuButton).toHaveAttribute('aria-expanded', 'false');
  await expect(page.locator('#main-content')).toBeFocused();

  // Escape closes the menu and returns focus to its opener.
  await menuButton.focus();
  await menuButton.press('Enter');
  await expect(overview).toBeFocused();
  await expect(menuButton).toHaveAttribute('aria-expanded', 'true');
  await page.keyboard.press('Escape');
  await expect(menuButton).toHaveAttribute('aria-expanded', 'false');
  await expect(menuButton).toBeFocused();

  // At a wider width there is no menu button to return to, so Escape focuses
  // the main content instead. 825px is the approved mobile drawer boundary.
  await menuButton.press('Enter');
  await expect(overview).toBeFocused();
  await page.setViewportSize({ width: 900, height: 844 });
  await expect(menuButton).toBeHidden();
  await page.keyboard.press('Escape');
  await expect(menuButton).toHaveAttribute('aria-expanded', 'false');
  await expect(page.locator('#main-content')).toBeFocused();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(menuButton).toBeVisible();
  await expect(menuButton).toHaveAttribute('aria-expanded', 'false');

  // Palette accessible names are "<title> <area>", so anchor each locator to
  // the full name: searching "Invoiced" also lists "Invoiced by company".
  for (const [query, paletteName] of [
    ['Invoiced', /^Invoiced Finance & Payables/],
    ['Paid', /^Paid Finance & Payables/],
    ['Invoice Timing', /^Invoice Timing Finance & Payables/],
    ['Down Payment Chains', /^Down Payment Chains\b.*Projects & Margins/],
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

  const searchButton = page.getByRole('button', { name: /Search/ });
  await searchButton.click();
  const palette = page.getByRole('dialog', { name: 'Search pages and actions' });
  await palette.getByLabel('Search pages and actions').press('Escape');
  await expect(searchButton).toBeFocused();

  // Exactly 825px is still the mobile width: the menu button shows, Escape
  // closes the opened menu and returns focus to it.
  await page.setViewportSize({ width: 825, height: 844 });
  const boundaryMenuButton = page.locator('.mobile-menu-button');
  await expect(boundaryMenuButton).toBeVisible();
  await boundaryMenuButton.focus();
  await boundaryMenuButton.press('Enter');
  await expect(boundaryMenuButton).toHaveAttribute('aria-expanded', 'true');
  await page.keyboard.press('Escape');
  await expect(boundaryMenuButton).toHaveAttribute('aria-expanded', 'false');
  await expect(boundaryMenuButton).toBeFocused();
});
