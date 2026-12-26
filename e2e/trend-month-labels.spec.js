// AUD-38: month labels under the Home invoice trend never overlap.
import { expect, test } from '@playwright/test';

test.describe.configure({ timeout: 180_000 });

const ROWS = Array.from({ length: 12 }, (_, index) => ({
  version: 7, company_code: 'S001', fiscal_year: '2026', fiscal_period: index + 1,
  basis: 'LOCAL', currency: 'EUR', origin: 'PO', total: `${(index + 3) * 10}.00`, lines: index + 3,
}));

for (const width of [320, 390, 480, 600, 768, 1100, 1280, 1440, 1920]) {
  test(`twelve month labels stay apart at ${width} px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.route(/\/odata\/v4\/fiscal-periods\/Periods(?:\?|$)/, (route) => route.fulfill({ json: { value: ROWS } }));
    await page.goto('/#/home-classic');
    await page.getByRole('region', { name: 'Report filters' }).getByRole('button', { name: 'Edit filters' }).click();
    const dialog = page.getByRole('dialog', { name: 'Dashboard filters' });
    await dialog.getByRole('radio', { name: 'Selected companies' }).check();
    await dialog.getByRole('checkbox', { name: /\bS001\b/ }).check();
    await dialog.getByRole('button', { name: 'Apply filters' }).click();
    const labels = page.getByRole('region', { name: 'Invoice trend', exact: true }).locator('.cf-xlabel');
    await expect(labels.first()).toBeVisible();
    await expect.poll(() => labels.evaluateAll((nodes) => {
      const boxes = nodes.map((node) => node.getBoundingClientRect()).sort((a, b) => a.left - b.left);
      return boxes.slice(1).map((box, index) => Math.round(box.left - boxes[index].right)).filter((gap) => gap < 0);
    })).toEqual([]);
    expect(await labels.count()).toBeGreaterThanOrEqual(2);
  });
}
