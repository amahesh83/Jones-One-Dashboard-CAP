import { expect, test } from '@playwright/test';

async function openScope(page) {
  const scopeButton = page.locator('.scope-summary');
  const scopePopover = page.getByRole('dialog', { name: 'Report scope' });
  await scopeButton.click();
  await expect(scopePopover).toBeVisible();
  await expect(scopePopover.locator('.scope-form')).toHaveCount(1);
}

async function openReport(page, name) {
  await page.goto('/');
  await openScope(page);
  await page.getByRole('checkbox', { name: 'S001' }).check();
  await page.getByRole('button', { name: 'Show' }).click();
  const ids = { Invoiced: 'invoiced', 'PO counts': 'po-counts', 'PO Overview': 'po-overview' };
  await page.evaluate((id) => { globalThis.location.hash = `#/report/${id}`; }, ids[name]);
}

for (const [name, endpoint] of [['Invoiced', /\/odata\/v4\/invoiced\/summary/], ['PO counts', /\/odata\/v4\/po-counts\/Companies/]]) {
  test(name + ' distinguishes an explicit unpublished response', async ({ page }) => {
    await page.route(endpoint, (route) => route.fulfill({
      status: 424, contentType: 'application/json',
      body: JSON.stringify({ error: { code: 'SourceNotPublished', message: 'Not published for this selection' } }),
    }));
    await openReport(page, name);
    await expect(page.getByText('Not loaded yet. No published data is available for this selection.')).toBeVisible();
  });
}

test('empty count rows do not establish publication state', async ({ page }) => {
  await page.route(/\/odata\/v4\/po-counts\/(Companies|Vendors)/, (route) => route.fulfill({
    status: 200, contentType: 'application/json', body: JSON.stringify({ value: [] }),
  }));
  await openReport(page, 'PO counts');
  await expect(page.getByText('No count rows were returned. Publication state is unknown.')).toBeVisible();
  await expect(page.getByText('Not loaded yet. No published data is available for this selection.')).toHaveCount(0);
});

test('the no-receipt destination is searchable as Upcoming', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: /Search/ }).click();
  await page.getByRole('textbox', { name: 'Search pages and actions' }).fill('PO lines with no receipt');
  await page.getByRole('dialog').getByRole('button', { name: /PO lines with no receipt.*Upcoming/ }).click();
  await expect(page.getByRole('heading', { name: 'PO lines with no receipt' })).toBeVisible();
  await expect(page.getByText('Upcoming', { exact: true })).toBeVisible();
});
test('PO Overview shows unpublished count coverage as not loaded', async ({ page }) => {
  await page.route(/\/odata\/v4\/po-counts\/Companies/, (route) => route.fulfill({
    status: 424, contentType: 'application/json',
    body: JSON.stringify({ error: { code: 'SourceNotPublished', message: 'Not published for this selection' } }),
  }));
  await openReport(page, 'PO Overview');
  const card = page.getByRole('region', { name: 'PO count coverage' });
  await expect(card.getByRole('status')).toHaveText('Not loaded yet. No published data is available for this selection.');
  await expect(card.getByRole('alert')).toHaveCount(0);
});
test('PO Overview withdraws unavailable exports and offers refresh', async ({ page }) => {
  await page.route(/\/odata\/v4\/po-counts\/(Companies|exportCompanies)/, (route) => {
    if (route.request().url().includes('exportCompanies')) return route.fulfill({
      status: 424, contentType: 'application/json',
      body: JSON.stringify({ error: { code: 'SourceNotPublished', message: 'Not published for this selection' } }),
    });
    return route.fulfill({
      status: 200, contentType: 'application/json',
      body: JSON.stringify({ value: [{ version: 7, company_code: 'S001', date_from: '2025-01-01', date_to: '2025-01-31', po_headers: 3, po_lines: 8 }] }),
    });
  });
  await openReport(page, 'PO Overview');
  const card = page.getByRole('region', { name: 'PO count coverage' });
  await card.getByText('View company counts and service coverage').click();
  await card.getByRole('button', { name: 'Export PO count coverage CSV' }).click();
  await expect(card.getByRole('alert')).toContainText('The publication is no longer available');
  await expect(card.getByRole('button', { name: 'Export PO count coverage CSV' })).toHaveCount(0);
  await card.getByRole('button', { name: 'Refresh report' }).click();
  await expect(card.locator('.po-overview-version')).toHaveText(/Service version 7/);
});
