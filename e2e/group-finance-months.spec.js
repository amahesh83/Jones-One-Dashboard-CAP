// AUD-70: Invoiced by month on Group finance. One company, basis and currency to a row, and a row opens the lines of
// its own company, month, basis and currency: with two currencies in a month the dates alone would mix them.
import { expect, test } from '@playwright/test';
import { acceptanceInvoiceLines, chooseScope, installAcceptanceRoutes } from './v3-fixtures.js';

const usd = {
  ...acceptanceInvoiceLines()[2], document_key: 'DD-AE01-2026-0009', net_document: '55.000000', currency_document: 'USD',
  net_local: '202.000000',
};
const lastMonth = { ...acceptanceInvoiceLines()[2], document_key: 'DD-AE01-2026-0010', posting_date: '2026-03-05', net_document: '40.000000', net_local: '40.000000' };

async function openGroupFinance(page) {
  const state = await installAcceptanceRoutes(page, { lines: [...acceptanceInvoiceLines(), usd, lastMonth], coveredTo: '2026-03-31' });
  await page.goto('/');
  await chooseScope(page, { companies: ['IE01', 'AE01'] });
  await page.evaluate(() => { globalThis.location.hash = '#/area/group-finance'; });
  return { state, panel: page.getByRole('region', { name: 'Invoiced by month' }) };
}

test('a month lists one currency at a time and leaves out months without invoices', async ({ page }) => {
  const { panel } = await openGroupFinance(page);
  await page.getByRole('button', { name: /^AED$/ }).click();
  // Local basis, the company currency, is open first (AUD-69). It holds both invoices of January in AED.
  await expect(panel.locator('summary').first()).toContainText('AE01 · Local basis · AED');
  await expect(panel.getByRole('link', { name: /January 2026.*AE01, Local basis/ })).toContainText('AED 402.00');
  await expect(panel.getByRole('link', { name: /AE01, Document basis/ })).toHaveCount(0);
  await panel.getByText(/AE01 · Document basis/).click();
  await expect(panel.getByRole('link', { name: /January 2026.*AE01, Document basis/ })).toContainText('AED 200.00');
  await expect(panel.getByRole('link', { name: /March 2026.*AE01, Document basis/ })).toContainText('AED 40.00');
  await expect(panel).not.toContainText('February 2026');
  await expect(panel).not.toContainText('USD');
});

test('opening a month asks for its company, dates and currency', async ({ page }) => {
  const { state, panel } = await openGroupFinance(page);
  await page.getByRole('button', { name: /^USD$/ }).click();
  await panel.getByRole('link', { name: /January 2026.*AE01, Document basis/ }).click();
  await expect(page.getByRole('heading', { name: 'Invoiced', exact: true, level: 1 })).toBeVisible();
  await expect.poll(() => state.requests.some((request) => {
    const url = new URL(request.url);
    const filter = url.searchParams.get('$filter') ?? '';
    return url.pathname.endsWith('/invoiced/Lines') && filter.includes("company_code eq 'AE01'")
      && filter.includes('posting_date ge 2026-01-01') && filter.includes('posting_date le 2026-01-31')
      && filter.includes("currency_document eq 'USD'");
  })).toBe(true);
});
