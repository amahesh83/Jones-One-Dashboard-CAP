// AUD-66: Home "Company breakdown" lists companies with figures first, on the rendered table. A column the reader
// sorts still wins. Synthetic route answers only. EU04 is first by name and has no published figure.
import { expect, test } from '@playwright/test';

const companies = [
  { code: 'IE01', name: 'Synthetic Euro Company One', currency: 'EUR' },
  { code: 'EU02', name: 'Synthetic Euro Company Two', currency: 'EUR' },
  { code: 'EU04', name: 'Synthetic Euro Company Four', currency: 'EUR' },
];
const summary = (amounts) => ({
  readiness: 'ready', version: 5, covered_from: '2026-01-01', covered_to: '2026-03-31', not_published: ['EU04'],
  totals: Object.entries(amounts).map(([company_code, total]) => (
    { company_code, basis: 'LOCAL', currency: 'EUR', origin: 'PO', total, lines: 1 })),
});

async function openHome(page) {
  await page.route('**/odata/v4/companies/myCompanies()', (route) => route.fulfill({ json: { value: companies } }));
  for (const service of ['invoiced', 'paid', 'committed', 'open-commitment']) {
    await page.route(`**/odata/v4/${service}/summary**`,
      (route) => route.fulfill({ json: summary({ IE01: '160.00', EU02: '70.00' }) }));
  }
  await page.goto('/#/home-classic');
  await chooseAll(page);
}

async function chooseAll(page) {
  await page.getByRole('region', { name: 'Report filters' }).getByRole('button', { name: 'Edit filters' }).click();
  const dialog = page.getByRole('dialog', { name: 'Dashboard filters' });
  await dialog.getByRole('radio', { name: 'All companies' }).check();
  await dialog.getByRole('button', { name: 'Apply filters' }).click();
  await expect(dialog).toHaveCount(0);
}

const table = (page) => page.getByRole('region', { name: 'Company breakdown', exact: true });
// The codes of the company rows, top to bottom.
const codes = (page) => expect.poll(() => table(page).locator('tbody tr').evaluateAll((rows) => rows
  .map((row) => /\b(IE01|EU02|EU04)\b/.exec(row.textContent)?.[1]).filter(Boolean)));

test('companies with figures are listed first, also after a reload', async ({ page }) => {
  await openHome(page);
  await expect(table(page)).toContainText('160.00');
  await codes(page).toEqual(['IE01', 'EU02', 'EU04']);
  await page.reload();
  await chooseAll(page);
  await expect(table(page)).toContainText('160.00');
  await codes(page).toEqual(['IE01', 'EU02', 'EU04']);
});

test('a column sort orders the whole table and is kept on the way back', async ({ page }) => {
  await openHome(page);
  await expect(table(page)).toContainText('160.00');
  const paid = table(page).getByRole('button', { name: /^Sort by Paid/ });
  await paid.click();
  await codes(page).toEqual(['EU02', 'IE01', 'EU04']);
  await paid.click();
  await codes(page).toEqual(['IE01', 'EU02', 'EU04']);
  await paid.click();
  await codes(page).toEqual(['EU02', 'IE01', 'EU04']);
  await page.evaluate(() => { globalThis.location.hash = '#/reports'; });
  await expect(table(page)).toHaveCount(0);
  await page.goBack();
  await codes(page).toEqual(['EU02', 'IE01', 'EU04']);
});
