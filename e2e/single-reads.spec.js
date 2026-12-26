// AUD-31: one screen asks the server for one dataset once.
import { test, expect } from '@playwright/test';

const SCREENS = [
  'home', 'compare', 'report/invoiced', 'report/invoiced-by-company', 'report/supplier-classes', 'report/paid',
  'report/supplier-po-counts', 'report/po-overview', 'report/down-payment-summary', 'report/dpc-chain-list',
  'report/fiscal-trend', 'report/invoice-timing', 'report/payables-ageing',
];

test('no screen reads the company list or the measures twice on a direct load', async ({ page }) => {
  const seen = [];
  page.on('request', (request) => {
    const match = /odata\/v4\/(companies\/myCompanies|information\/measures)\(\)/.exec(request.url());
    if (match) seen.push(match[1]);
  });
  await page.goto('/');
  await page.getByRole('region', { name: 'Report filters' }).getByRole('button', { name: /^(Edit filters|Companies:)/ }).click();
  const dialog = page.getByRole('dialog', { name: 'Dashboard filters' });
  await dialog.getByRole('radio', { name: 'All companies' }).check();
  await dialog.getByRole('button', { name: 'Apply filters' }).click();

  for (const screen of SCREENS) {
    await page.goto('about:blank');
    seen.length = 0;
    await page.goto(`/#/${screen}`);
    await expect.poll(() => seen.filter((name) => name === 'companies/myCompanies').length).toBeGreaterThan(0);
    await page.waitForLoadState('networkidle');
    expect(seen.filter((name) => name === 'companies/myCompanies'), screen).toHaveLength(1);
    expect(seen.filter((name) => name === 'information/measures').length, screen).toBeLessThanOrEqual(1);
  }
});
