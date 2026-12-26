// AUD-67 and AUD-35: long lists are drawn in parts, so the page stays usable.
// Every loaded row stays reachable.
import { expect, test } from '@playwright/test';

const chain = (index) => ({
  version: 11, company_code: 'S001', currency: index < 150 ? 'JPY' : 'BHD', chain_id: `C${String(index).padStart(3, '0')}`,
  purchase_order: '4500001', purchase_order_item: '10', vendor_code: 'V001', flags: '[]', contributing_row_keys: '[]',
  certified_period: `${index + 1}.000000`, certified_running_total: '1.000000', awaiting_release: '0.000000',
  released: '0.000000', payable: '0.000000', retention_held: '0.000000', paid: '0.000000', still_to_pay: '5.000000',
});

async function openWithAllCompanies(page, hash) {
  await page.goto('/');
  await page.getByRole('region', { name: 'Report filters' }).getByRole('button', { name: /^(Edit filters|Companies:)/ }).click();
  const dialog = page.getByRole('dialog', { name: 'Dashboard filters' });
  await dialog.getByRole('radio', { name: 'All companies' }).check();
  await dialog.getByRole('button', { name: 'Apply filters' }).click();
  await page.evaluate((value) => { globalThis.location.hash = value; }, hash);
}

test('the chain list draws 50 rows at a time and the 10 largest bars per currency', async ({ page }) => {
  await page.route(/\/odata\/v4\/down-payment-chains\/Chains\?/, (route) => route.fulfill({
    json: { value: Array.from({ length: 200 }, (_, index) => chain(index)) },
  }));
  await openWithAllCompanies(page, '#/report/dpc-chain-list');
  const panel = page.getByRole('region', { name: 'Down Payment Chain List', exact: true });

  const jpy = panel.getByRole('group', { name: 'JPY bars' });
  await expect(jpy.getByRole('button')).toHaveCount(10);
  await expect(jpy.getByRole('button').first()).toHaveAccessibleName(/^S001 · JPY · C149 /);
  await expect(panel.getByRole('group', { name: 'BHD bars' }).getByRole('button')).toHaveCount(10);
  await expect(panel.getByText('JPY: the 10 largest of 150 loaded chains.')).toBeVisible();

  await panel.getByRole('tab', { name: 'Rows' }).click();
  const rows = panel.getByRole('region', { name: 'Down Payment Chain List table' }).locator('tbody tr');
  await expect(rows).toHaveCount(50);
  await expect(panel.getByText('Chains 1 to 50 of 200 loaded')).toBeVisible();
  await expect(panel.getByRole('button', { name: 'Previous 50' })).toBeDisabled();
  for (let part = 0; part < 3; part += 1) await panel.getByRole('button', { name: 'Next 50' }).click();
  await expect(panel.getByText('Chains 151 to 200 of 200 loaded')).toBeVisible();
  await expect(rows).toHaveCount(50);
  await expect(panel.getByRole('button', { name: 'Next 50' })).toBeDisabled();

  // Searching covers every loaded row, not only the part on screen.
  await panel.getByRole('searchbox', { name: 'Search loaded rows' }).fill('C007');
  await expect(rows).toHaveCount(1);
});

test('Payables Ageing draws its chart and tables in parts', async ({ page }) => {
  const scope = (index) => ({ version: 12, company_code: 'S001', basis: 'DOCUMENT', currency: `X${String(index).padStart(2, '0')}` });
  const groups = Array.from({ length: 60 }, (_, index) => ({
    ...scope(Math.floor(index / 5)), bucket: ['0-30', '31-60', '61-90', '91-180', '181+'][index % 5],
    age_basis: 'posting_date', as_of: '2026-06-30', total_text: `${index + 1}.00`, line_count: 1,
  }));
  await page.route(/\/odata\/v4\/payables-ageing\/(Coverage|Groups)/, (route) => route.fulfill({
    json: { value: route.request().url().includes('/Groups') ? groups : [] },
  }));
  await openWithAllCompanies(page, '#/report/payables-ageing');
  const panel = page.getByRole('region', { name: 'Payables Ageing report' });
  const chart = panel.getByRole('region', { name: 'Open amount by age bucket chart' });
  await expect(chart.locator('.payables-ageing-chart-series')).toHaveCount(10);
  await expect(chart.getByText('10 of 12 company, basis and currency groups drawn')).toBeVisible();
  await chart.getByRole('button', { name: 'Show 2 more' }).click();
  await expect(chart.locator('.payables-ageing-chart-series')).toHaveCount(12);

  await panel.getByRole('tab', { name: 'Rows' }).click();
  await expect(panel.getByRole('region', { name: 'Payables Ageing groups table' }).locator('tbody tr')).toHaveCount(50);
  await panel.getByRole('button', { name: 'Next 50' }).click();
  await expect(panel.getByText('Age-bucket groups 51 to 60 of 60 loaded')).toBeVisible();
});
