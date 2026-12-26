// AUD-69 and AUD-64: with the filter on Company currency, two reports and the
// invoice trend charts show company-currency figures first. Synthetic answers.
import { expect, test } from '@playwright/test';

async function open(page, hash) {
  await page.goto('/');
  await page.getByRole('region', { name: 'Report filters' }).getByRole('button', { name: /^(Edit filters|Companies:)/ }).click();
  const dialog = page.getByRole('dialog', { name: 'Dashboard filters' });
  await dialog.getByRole('radio', { name: 'All companies' }).check();
  await dialog.getByRole('button', { name: 'Apply filters' }).click();
  await page.evaluate((value) => { globalThis.location.hash = value; }, hash);
}

// The service lists document-currency groups first.
const groups = ['DOCUMENT', 'LOCAL'].map((basis) => ({
  company_code: 'S001', basis, currency: 'EUR', invoiced: '5.00', buckets: [{ bucket: 'external', amount: '5.00' }],
}));

for (const report of ['invoiced-by-company', 'supplier-classes']) {
  test(`${report} opens on company currency`, async ({ page }) => {
    await page.route(/\/odata\/v4\/invoiced\/supplierSpend\(/, (route) => route.fulfill({
      json: {
        version: Number(/expected_version=(\d+)/.exec(decodeURIComponent(route.request().url()))[1]),
        groups,
        not_published: [],
      },
    }));
    await open(page, `#/report/${report}`);
    const toggle = page.getByRole('group', { name: 'Currency' });
    await expect(toggle.getByRole('button', { name: /^Company/ })).toHaveAttribute('aria-pressed', 'true');
  });
}

// One company, one currency, published on both bases; document rows come first.
const periods = [['DOCUMENT', '11.00'], ['LOCAL', '77.00']].flatMap(([basis, total]) => [1, 2].map((fiscal_period) => ({
  version: 7, company_code: 'S001', fiscal_year: '2026', fiscal_period, basis, currency: 'EUR', origin: 'PO', total, lines: 1,
})));

for (const [area, region] of [['payables', 'PO invoice trend'], ['group-finance', 'Fiscal Trend by fiscal period']]) {
  test(`${region} charts the company-currency periods`, async ({ page }) => {
    await page.route(/\/odata\/v4\/fiscal-periods\/Periods(?:\?|$)/, (route) => route.fulfill({ json: { value: periods } }));
    await open(page, `#/area/${area}`);
    if (area === 'group-finance') await page.getByRole('group', { name: 'Currency' }).getByRole('button', { name: 'EUR' }).click();
    const trend = page.getByRole('region', { name: region, exact: true });
    await expect(trend).toContainText('77.00');
    await expect(trend).not.toContainText('11.00');
  });
}

test('supplier classes: the unchosen group follows the sort among company-currency groups', async ({ page }) => {
  await page.route(/\/odata\/v4\/invoiced\/supplierSpend\(/, (route) => route.fulfill({
    json: {
      version: Number(/expected_version=(\d+)/.exec(decodeURIComponent(route.request().url()))[1]),
      groups: [['DOCUMENT', 'EUR', '1.00'], ['LOCAL', 'EUR', '9.00'], ['LOCAL', 'JPY', '500']].map(([basis, currency, invoiced]) => ({
        company_code: 'S001', basis, currency, invoiced, buckets: [{ bucket: 'external', amount: invoiced }],
      })),
      not_published: [],
    },
  }));
  await open(page, '#/report/supplier-classes');
  const pressed = (name) => page.getByRole('button', { name });
  await expect(pressed('S001 · Local · JPY')).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('combobox', { name: /group/i }).first().selectOption('invoiced:asc');
  await expect(pressed('S001 · Local · EUR')).toHaveAttribute('aria-pressed', 'true');
});
