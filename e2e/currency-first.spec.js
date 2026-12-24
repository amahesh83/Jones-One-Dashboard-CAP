// AUD-76: the currency chosen in the filter bar leads the chart and the list, and the company currency is never
// left out of the chart by its limit of six series. Synthetic values only.
import { expect, test } from '@playwright/test';

const group = (company_code, basis, currency) => ({
  version: 8, company_code, category: 'PO', basis, currency, open_commitment: '10.000000', line_count: 1,
});
// The service's order for the company currency: LOCAL first. Three companies, eight document-currency series.
const LOCAL = [group('S001', 'LOCAL', 'DKK'), group('S002', 'LOCAL', 'EUR'), group('S003', 'LOCAL', 'EUR')];
const DOCUMENT = ['S001', 'S002', 'S003'].flatMap((company) => ['DKK', 'EUR', 'GBP'].map((iso) => group(company, 'DOCUMENT', iso))).slice(0, 8);

async function open(page, { document = false } = {}) {
  const orders = [];
  await page.route(/\/odata\/v4\/open-commitment\//, async (route) => {
    const url = new URL(route.request().url());
    if (decodeURIComponent(url.pathname).includes('/summary(')) return route.fulfill({ json: { version: 8, totals: [], not_published: [] } });
    const order = url.searchParams.get('$orderby') ?? '';
    orders.push(order);
    const value = order.startsWith('basis desc') ? [...LOCAL, ...DOCUMENT]
      : [...LOCAL, ...DOCUMENT].sort((a, b) => a.company_code.localeCompare(b.company_code) || a.basis.localeCompare(b.basis));
    return route.fulfill({ json: { '@odata.count': value.length, value } });
  });
  await page.goto('/');
  await expect(page.getByText('Unaudited management information')).toBeVisible();
  await page.evaluate(() => { globalThis.location.hash = '#/report/open-commitment'; });
  await page.locator('.scope-summary').click();
  const scope = page.getByRole('dialog', { name: 'Report scope' });
  await scope.getByRole('checkbox', { name: 'S001', exact: true }).check();
  if (document) await scope.getByRole('radio', { name: 'Document currency' }).check();
  await scope.getByRole('button', { name: 'Show' }).click();
  const chart = page.getByRole('region', { name: 'Open commitment chart' });
  await expect(chart.getByRole('figure').first()).toBeVisible();
  return { orders, names: () => chart.locator('figcaption').allTextContents() };
}

test('with Company chosen, every company-currency series is drawn first and the list asks for it first', async ({ page }) => {
  const { orders, names } = await open(page);
  expect(await names()).toEqual([
    'S001 · LOCAL · DKK', 'S002 · LOCAL · EUR', 'S003 · LOCAL · EUR',
    'S001 · DOCUMENT · DKK', 'S001 · DOCUMENT · EUR', 'S001 · DOCUMENT · GBP',
  ]);
  expect(orders).toContain('basis desc,company_code,currency,category');
  expect(orders).toContain('basis desc,open_commitment desc,company_code,currency,category');
});

test('with Document chosen, document currencies lead and the company currency is still drawn', async ({ page }) => {
  const { orders, names } = await open(page, { document: true });
  const drawn = await names();
  expect(drawn.slice(0, 6).every((name) => name.includes('DOCUMENT'))).toBe(true);
  expect(drawn.slice(6).sort()).toEqual(['S001 · LOCAL · DKK', 'S002 · LOCAL · EUR', 'S003 · LOCAL · EUR']);
  expect(orders).toContain('basis,open_commitment desc,company_code,currency,category');
});
