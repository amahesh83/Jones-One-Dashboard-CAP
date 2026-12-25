// AUD-57: a check with no published data is not asked for. AUD-74: an export that fails after the reader has
// left its report is still said. All data is made up.
import { expect, test } from '@playwright/test';

async function chooseCompany(page) {
  await page.getByRole('button', { name: 'Choose scope' }).first().click();
  await page.getByRole('checkbox', { name: 'S001', exact: true }).check();
  await page.getByRole('button', { name: 'Show' }).click();
}

const originReads = (page) => {
  const seen = [];
  page.on('request', (request) => { if (request.url().includes('/odata/v4/incomplete-origin/')) seen.push(request.url()); });
  return seen;
};

test('pages do not ask for the incomplete-origin check while it is not published', async ({ page }) => {
  const seen = originReads(page);
  await page.goto('/#/report/po-counts');
  await chooseCompany(page);
  for (const hash of ['#/home', '#/area/payables', '#/report/people']) {
    await page.evaluate((next) => { globalThis.location.hash = next; }, hash);
    await page.waitForLoadState('networkidle');
  }
  expect(seen).toEqual([]);
});

test('pages ask for the check once it is published', async ({ page }) => {
  await page.route(/\/odata\/v4\/information\/measures\(\)/, (route) => route.fulfill({
    json: { value: [{ measure: 'incomplete-origin', sheet: 'incomplete-origin', live_version: 1, source: 'synthetic' }] },
  }));
  const seen = originReads(page);
  await page.goto('/#/report/po-counts');
  await chooseCompany(page);
  await expect.poll(() => seen.length).toBeGreaterThan(0);
});

// Committed with one made-up row; its export answers only when the test says so, and then refuses.
async function committedWithSlowRefusal(page) {
  let answer;
  const held = new Promise((resolve) => { answer = resolve; });
  let asked;
  const started = new Promise((resolve) => { asked = resolve; });
  await page.route(/\/odata\/v4\/committed\//, async (route) => {
    if (route.request().url().includes('/exportLines(')) {
      asked();
      await held;
      return route.fulfill({ status: 400, json: { error: { code: 'ExportTooLarge', message: 'Narrow the company or date selection.' } } });
    }
    return route.fulfill({ json: { '@odata.count': 1, value: [{
      version: 1, company_code: 'S001', document_key: 'DOC1', line_key: '00010', category: 'PO', document_date: '2026-01-15',
      amount_document: '1.000000', currency_document: 'EUR', amount_local: '1.000000', currency_local: 'EUR',
    }] } });
  });
  return { answer, started };
}

async function exportFromCommitted(page) {
  await page.goto('/#/report/committed');
  await page.getByRole('button', { name: 'Choose scope' }).first().click();
  await page.getByRole('checkbox', { name: 'S001', exact: true }).check();
  await page.getByLabel('Posted from').fill('2026-01-01');
  await page.getByLabel('Posted to').fill('2026-01-31');
  await page.getByRole('button', { name: 'Show' }).click();
  await page.getByRole('tab', { name: 'Exports' }).click();
  await page.getByRole('button', { name: 'Export CSV' }).click();
}

test('an export refused after the reader left is said on the page they are on', async ({ page }) => {
  const slow = await committedWithSlowRefusal(page);
  await exportFromCommitted(page);
  await slow.started;
  await page.evaluate(() => { globalThis.location.hash = '#/home'; });
  await expect(page.getByRole('heading', { name: 'Home', level: 1 })).toBeVisible();
  slow.answer();
  const notice = page.getByRole('alert').filter({ hasText: 'export did not finish' });
  await expect(notice).toContainText('Committed export did not finish Narrow the company or date selection.');
  await notice.getByRole('button', { name: 'Dismiss' }).click();
  await expect(notice).toHaveCount(0);
});

test('an export refused while the reader is still there is said by the report only', async ({ page }) => {
  const slow = await committedWithSlowRefusal(page);
  await exportFromCommitted(page);
  await slow.started;
  slow.answer();
  await expect(page.getByText('Narrow the company or date selection.').first()).toBeVisible();
  await expect(page.getByText('export did not finish')).toHaveCount(0);
});
