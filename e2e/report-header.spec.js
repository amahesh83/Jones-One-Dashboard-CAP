// AUD-51, AUD-55, AUD-56: the header of a report page, the words of its panels, the tab's name and the side menu.
import { expect, test } from '@playwright/test';

const PROCUREMENT = [['po-counts', 'PO counts'], ['committed', 'Committed'], ['received', 'Received'], ['people', 'People'], ['open-commitment', 'Open Commitment']];

// A report reads nothing until a company scope is chosen.
async function openReport(page, id) {
  await page.goto(`/#/report/${id}`);
  await page.getByRole('button', { name: 'Choose scope' }).click();
  await page.getByRole('checkbox', { name: 'S001', exact: true }).check();
  await page.getByRole('button', { name: 'Show' }).click();
}

for (const [id, title] of PROCUREMENT) {
  test(`${title} has the favourite star and the back link`, async ({ page }) => {
    await openReport(page, id);
    await expect(page.locator('a.report-frame-back')).toHaveAttribute('href', '#/area/procurement');
    await page.getByRole('button', { name: `Pin ${title}`, exact: true }).click();
    await expect(page.getByRole('button', { name: `Unpin ${title}`, exact: true })).toHaveAttribute('aria-pressed', 'true');
    await page.goto('/#/favourites');
    await expect(page.getByRole('main').getByText(title, { exact: true }).first()).toBeVisible();
  });
}

test('Allocation has the favourite star', async ({ page }) => {
  await openReport(page, 'allocation');
  await page.getByRole('button', { name: 'Pin Allocation', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Unpin Allocation', exact: true })).toHaveAttribute('aria-pressed', 'true');
});

test('each browser tab is named after its page', async ({ page }) => {
  await page.goto('/');
  await expect(page).toHaveTitle('Home · Jones One Dashboard');
  await page.goto('/#/report/po-counts');
  await expect(page).toHaveTitle('PO counts · Jones One Dashboard');
});

test('the side menu shows long report names in full', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/#/report/dpc-chain-list');
  const names = page.getByRole('complementary').first().locator('.report-link > span:first-child');
  await expect(names.filter({ hasText: 'Down Payment Chain List' }).first()).toBeVisible();
  const cut = await names.evaluateAll((spans) => spans.filter((span) => span.scrollWidth > span.clientWidth).map((span) => span.textContent));
  expect(cut).toEqual([]);
});

test('a panel heading and its text are read as two sentences', async ({ page }) => {
  await openReport(page, 'down-payment-summary');
  await expect(page.locator('.report-state-panel[data-state="unpublished"]').first())
    .toContainText('Not published for this selection Missing publication');
});
