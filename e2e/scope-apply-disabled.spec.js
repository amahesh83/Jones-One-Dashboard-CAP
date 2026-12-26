import { expect, test } from '@playwright/test';

// Focused regression for the V3 scope dialog: Apply is disabled at zero
// companies and while a custom date range is invalid, is announced as disabled
// with a reason, and cannot be bypassed by Enter or a programmatic submit.
// Draft edits stay isolated until a coherent Apply publishes them.
const COMPANIES = [
  { code: 'IE01', name: 'Synthetic Company 01', currency: 'EUR' },
  { code: 'IE02', name: 'Synthetic Company 02', currency: 'EUR' },
  { code: 'AE01', name: 'Synthetic Dirham Company One', currency: 'AED' },
];

const summary = {
  readiness: 'ready',
  version: 1,
  covered_from: '2025-01-01',
  covered_to: '2025-12-31',
  not_published: [],
  totals: [],
};

async function mockServices(page) {
  const summaryRequests = [];
  await page.route(/\/odata\/v4\/companies\/myCompanies\(\)/, (route) => route.fulfill({
    json: { value: COMPANIES },
  }));
  await page.route(/\/odata\/v4\/companies\/myAccess\(\)/, (route) => route.fulfill({
    json: { roles: [] },
  }));
  await page.route(/\/odata\/v4\/incomplete-origin\//, (route) => route.fulfill({
    status: 424,
    contentType: 'application/json',
    body: JSON.stringify({
      error: { code: 'SourceNotPublished', message: 'Incomplete-origin is not published for this selection' },
    }),
  }));
  await page.route(/\/odata\/v4\/invoiced\/summary\(/, async (route) => {
    summaryRequests.push(route.request().url());
    await route.fulfill({ json: summary });
  });
  await page.route(/\/odata\/v4\/invoiced\/supplierSpend\(/, (route) => route.fulfill({
    json: { version: 1, not_published: [], groups: [] },
  }));
  await page.route(/\/odata\/v4\/paid\/summary\(/, (route) => route.fulfill({ json: summary }));
  await page.route(/\/odata\/v4\/committed\/summary\(/, (route) => route.fulfill({ json: summary }));
  await page.route(/\/odata\/v4\/open-commitment\/summary\(/, (route) => route.fulfill({ json: summary }));
  await page.route(/\/odata\/v4\/fiscal-periods\/Periods(?:\?|$)/, (route) => route.fulfill({
    json: { value: [] },
  }));
  return summaryRequests;
}

test('scope dialog Apply is disabled without a company or valid dates and cannot bypass the submit guard', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const summaryRequests = await mockServices(page);
  await page.goto('/#/home-classic');
  await expect(page.getByRole('heading', { name: 'Home', exact: true })).toBeVisible();
  const bar = page.getByRole('region', { name: 'Report filters' });
  await bar.getByRole('button', { name: 'Edit filters' }).click();
  const dialog = page.getByRole('dialog', { name: 'Dashboard filters' });
  await expect(dialog).toBeVisible();

  const apply = dialog.getByRole('button', { name: 'Apply filters' });
  await expect(apply).toBeDisabled();
  await expect(apply).toHaveAttribute('aria-disabled', 'true');
  const reasonId = await apply.getAttribute('aria-describedby');
  expect(reasonId, 'disabled Apply is described by its reason').toBeTruthy();
  await expect(dialog.locator(`[id="${reasonId}"]`)).toContainText(/at least one company/i);
  await expect.poll(async () => Number(await apply.evaluate((node) => globalThis.getComputedStyle(node).opacity)))
    .toBeLessThan(1);
  await expect(apply).toHaveCSS('cursor', 'not-allowed');

  const before = summaryRequests.length;
  const search = dialog.getByLabel('Search companies');
  await search.focus();
  await page.keyboard.press('Enter');
  await dialog.locator('form').evaluate((form) => form.requestSubmit());
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('alert')).toContainText('Choose at least one company');
  await expect.poll(() => summaryRequests.length).toBe(before);

  // Explicit All companies enables Apply; switching back to zero selected disables it again.
  await dialog.getByRole('radio', { name: 'All companies' }).check();
  await expect(apply).toBeEnabled();
  await expect(apply).not.toHaveAttribute('aria-disabled', 'true');
  await dialog.getByRole('radio', { name: 'Selected companies' }).check();
  await expect(apply).toBeDisabled();

  // Search still matches by name/currency, ISO preview updates, and Clear empties the selection.
  await search.fill('Dirham');
  await expect(dialog.getByRole('checkbox', { name: /AE01/ })).toBeVisible();
  await expect(dialog.getByRole('checkbox', { name: /IE01/ })).toHaveCount(0);
  await dialog.getByRole('checkbox', { name: /AE01/ }).check();
  await expect(dialog.getByText(/Selected by ISO currency: AED 1/)).toBeVisible();
  await expect(apply).toBeEnabled();
  await dialog.getByRole('button', { name: 'Clear' }).click();
  await expect(apply).toBeDisabled();
  await search.fill('IE01');
  await dialog.getByRole('checkbox', { name: /IE01/ }).check();
  await expect(apply).toBeEnabled();

  // A custom range that is incomplete or reversed disables Apply; a valid pair enables it.
  await dialog.getByLabel('Period').selectOption('Custom');
  await dialog.getByLabel('Posted from').fill('2025-02-01');
  await expect(apply).toBeDisabled();
  await dialog.getByLabel('Posted to').fill('2025-01-31');
  await expect(apply).toBeDisabled();
  await expect(dialog.getByRole('alert')).toContainText('From date must be on or before');
  await dialog.getByLabel('Posted to').fill('2025-02-28');
  await expect(apply).toBeEnabled();
  await expect(dialog.getByRole('alert')).toHaveCount(0);

  // Cancel discards the draft without fetching data.
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(bar).toContainText('Not selected');
  expect(summaryRequests.length).toBe(before);

  // Reopen: zero selection is disabled; a valid scope applies as one coherent change.
  await bar.getByRole('button', { name: 'Edit filters' }).click();
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Apply filters' })).toBeDisabled();
  await dialog.getByLabel('Search companies').fill('IE01');
  await dialog.getByRole('checkbox', { name: /IE01/ }).check();
  await dialog.getByLabel('Period').selectOption('FY2025');
  await dialog.getByRole('button', { name: 'Apply filters' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(bar).toContainText('IE01');
  await expect.poll(() => summaryRequests.length).toBeGreaterThan(before);
  const appliedUrl = decodeURIComponent(summaryRequests.at(-1));
  expect(appliedUrl).toContain('companies=');
  expect(appliedUrl).toContain('IE01');
  expect(appliedUrl).toContain('date_from=2025-01-01');
  expect(appliedUrl).toContain('date_to=2025-12-31');
});
