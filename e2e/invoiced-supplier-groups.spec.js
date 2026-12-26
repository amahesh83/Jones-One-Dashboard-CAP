// AUD-59: the Invoiced report drew a supplier-class block for every company and
// currency at once. It now draws a few, largest first per currency, and the rest
// on request.
import { expect, test } from '@playwright/test';
import axe from 'axe-core';

// These tests exercise explicit Company currency; save that explicit choice ('0') before the app loads.
// The fresh-browser Group EUR default is covered by home-next-default-eur.spec.js.
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => { globalThis.sessionStorage.setItem('jod-group-eur', '0'); });
});

const groups = Array.from({ length: 14 }, (_, index) => ({
  company_code: `C${String(index + 1).padStart(3, '0')}`,
  basis: index < 10 ? 'LOCAL' : 'DOCUMENT',
  currency: index % 2 ? 'JPY' : 'EUR',
  invoiced: String((index + 1) * 1000),
  buckets: [{ bucket: 'external', amount: String((index + 1) * 1000) }],
}));

test('supplier classes open a few at a time and every group stays reachable', async ({ page }) => {
  await page.route(/\/odata\/v4\/invoiced\/supplierSpend\(/, (route) => route.fulfill({
    json: {
      version: Number(/expected_version=(\d+)/.exec(decodeURIComponent(route.request().url()))[1]),
      groups,
      not_published: [],
    },
  }));
  await page.goto('/');
  await page.evaluate(() => { globalThis.location.hash = '#/report/invoiced'; });
  await page.locator('.scope-summary').click();
  await page.getByRole('checkbox', { name: 'S001', exact: true }).check();
  await page.getByRole('button', { name: 'Show' }).click();

  const panel = page.getByRole('region', { name: 'Supplier classes' });
  const headings = panel.locator('.supplier-class-group h3');
  await expect(headings).toHaveCount(6);
  await expect(panel.getByText(/Showing 6 of 14 company and currency groups/)).toBeVisible();
  // Company currency first; EUR's and JPY's largest, then each one's second largest.
  await expect(headings.nth(0)).toContainText('C009');
  await expect(headings.nth(1)).toContainText('C010');
  await expect(headings.nth(2)).toContainText('C007');
  await expect(headings.nth(3)).toContainText('C008');

  await panel.getByRole('button', { name: 'Show 6 more' }).click();
  await expect(headings).toHaveCount(12);
  await expect(panel.locator('.supplier-class-group').nth(6)).toBeFocused();

  await panel.getByRole('button', { name: 'Show all 14' }).click();
  await expect(headings).toHaveCount(14);
  await expect(panel.getByRole('button', { name: /^Show (all|\d+ more)/ })).toHaveCount(0);

  await page.addScriptTag({ content: axe.source });
  const violations = await panel.evaluate(async (element) => (await element.ownerDocument.defaultView.axe.run(element))
    .violations.map(({ id, nodes }) => ({ id, targets: nodes.map((node) => node.target) })));
  expect(violations).toEqual([]);
});
