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

test('Action centre and Finance & Payables ask nothing of incomplete-origin while it is not published', async ({ page }) => {
  const seen = originReads(page);
  await page.goto('/#/report/po-counts');
  await chooseCompany(page);

  await page.evaluate(() => { globalThis.location.hash = '#/needs'; });
  const needs = page.getByRole('region', { name: 'Action centre' });
  await expect(needs).toBeVisible();
  await expect(needs.getByText('No published exception check is available yet')).toBeVisible();
  await expect(needs.getByText(/has not been published for this company scope/)).toBeVisible();
  await expect(needs.getByRole('group', { name: 'Currency', exact: true })
    .getByRole('button', { name: 'Group EUR', exact: true })).toBeDisabled();
  await expect(needs.getByRole('table')).toHaveCount(0);

  await page.evaluate(() => { globalThis.location.hash = '#/area/payables'; });
  const origin = page.getByRole('region', { name: 'Invoice origin' });
  await expect(origin).toBeVisible();
  await expect(origin.getByText('— Not published yet.').first()).toBeVisible();
  await expect(origin.getByRole('group', { name: 'Currency', exact: true })
    .getByRole('button', { name: 'Group EUR', exact: true })).toBeDisabled();
  await expect(origin.getByRole('table')).toHaveCount(0);

  await page.waitForLoadState('networkidle');
  expect(seen).toEqual([]);
});

test('Action centre and Finance & Payables probe Group EUR once incomplete-origin is published', async ({ page }) => {
  await page.route(/\/odata\/v4\/information\/measures\(\)/, (route) => route.fulfill({
    json: { value: [{ measure: 'incomplete-origin', sheet: 'incomplete-origin', live_version: 1, source: 'synthetic' }] },
  }));
  const probes = [];
  page.on('request', (request) => {
    const url = request.url();
    if (/\/odata\/v4\/incomplete-origin\/GroupsEur\?/.test(url) && /\$select=version,rate_type&\$top=1$/.test(url)) {
      probes.push(url);
    }
  });
  await page.goto('/#/report/po-counts');
  await chooseCompany(page);

  await page.evaluate(() => { globalThis.location.hash = '#/needs'; });
  await expect(page.getByRole('region', { name: 'Action centre' })).toBeVisible();
  await expect.poll(() => probes.some((url) => url.includes('companies=S001'))).toBe(true);

  probes.length = 0;
  await page.evaluate(() => { globalThis.location.hash = '#/area/payables'; });
  await expect(page.getByRole('region', { name: 'Invoice origin' })).toBeVisible();
  await expect.poll(() => probes.some((url) => url.includes('companies=S001'))).toBe(true);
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
  await expect(page.getByRole('region', { name: 'Home', exact: true })).toBeVisible();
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
