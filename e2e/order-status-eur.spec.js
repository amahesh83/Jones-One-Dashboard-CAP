import { expect, test } from '@playwright/test';
import axe from 'axe-core';

// Made-up figures. The services are stood in: the test server has no EUR rates.
const status = (group_kind, name, currency, document_net) => ({
  version: 17, company_code: 'S001', group_kind, category: 'PO', dimension: group_kind === 'PAYMENT' ? 'PAYMENT' : 'DELIVERY',
  status: name, currency, line_count: 2, document_net,
});
const STATUSES = [status('PO_LINE', 'PARTIALLY_DELIVERED', 'GBP', '900.000000000'), status('PAYMENT', 'REVERSED', 'GBP', '5.000000000')];
const eurStatus = (name, amount_eur, eur_status, lines_without_rate = 0) => ({
  version: 17, rate_type: 'EURX', company_code: 'S001', category: 'PO', dimension: 'DELIVERY', status: name, amount_eur,
  line_count: 2, lines_without_rate, eur_status,
});
const EUR_ROWS = [eurStatus('PARTIALLY_DELIVERED', '1055.20', 'ready'), eurStatus('NOT_DELIVERED', null, 'none', 2)];

async function mockServices(page, { refused = false } = {}) {
  const reads = [];
  await page.route(/\/odata\/v4\/(po-counts|open-commitment|commitment-ageing|lifecycle)\//, async (route) => {
    const url = new URL(route.request().url());
    const entity = decodeURIComponent(url.pathname).split('/').at(-1);
    const query = url.searchParams;
    reads.push({ entity, query });
    if (entity.startsWith('exportStatusesEur')) return route.fulfill({ status: 200, contentType: 'text/csv', body: 'synthetic' });
    if (entity === 'StatusesEur') {
      return refused
        ? route.fulfill({ status: 424, json: { error: { code: 'EurNotAvailable', message: 'EUR is available after the next load' } } })
        : route.fulfill({ json: { value: EUR_ROWS, '@odata.count': EUR_ROWS.length } });
    }
    const rows = entity !== 'Statuses' ? []
      : (query.get('$filter') ?? '').includes("group_kind eq 'PAYMENT'") ? STATUSES.filter((row) => row.group_kind === 'PAYMENT') : STATUSES;
    return route.fulfill({ json: { value: rows, '@odata.count': rows.length } });
  });
  return reads;
}

async function openOverview(page, hash = '#/report/po-overview') {
  await page.goto('/');
  await expect(page.getByText('Unaudited management information')).toBeVisible();
  const bar = page.getByRole('region', { name: 'Report filters' });
  await bar.getByRole('button', { name: /^(Edit filters|Companies:)/ }).click();
  const dialog = page.getByRole('dialog', { name: 'Dashboard filters' });
  await dialog.getByRole('radio', { name: 'All companies' }).check();
  await dialog.getByRole('button', { name: 'Apply filters' }).click();
  await expect(dialog).toHaveCount(0);
  await page.evaluate((next) => { globalThis.location.hash = next; }, hash);
  const panel = page.getByRole('region', { name: 'PO Overview', exact: true });
  await expect(panel).toBeVisible();
  return panel;
}

test('order statuses can be read in Group EUR, with payment statuses and the other cards in their own currencies', async ({ page }) => {
  const reads = await mockServices(page);
  const panel = await openOverview(page);
  const currency = panel.getByRole('region', { name: 'Applied scope' }).getByRole('group', { name: 'Currency' });
  await expect(currency.getByRole('button', { name: 'Group EUR' })).toBeEnabled();
  const probe = reads.find((read) => read.entity === 'StatusesEur');
  expect([probe.query.get('companies'), probe.query.get('expected_version')]).toEqual(['all', '17']);

  await currency.getByRole('button', { name: 'Group EUR' }).click();
  await expect(page).toHaveURL(/currency=EUR/);
  const card = panel.getByRole('region', { name: 'Lifecycle statuses' });
  await expect(card.getByText('EUR, rate type EURX, order date', { exact: true })).toBeVisible();
  const eur = card.getByRole('table', { name: /Order statuses in EUR/ });
  await expect(eur.getByRole('row').filter({ hasText: 'PARTIALLY_DELIVERED' })).toContainText('1,055.20');
  const unrated = eur.getByRole('row').filter({ hasText: 'NOT_DELIVERED' });
  await expect(unrated).toContainText('2 lines have no EUR rate');
  await expect(unrated).not.toContainText('0.00');
  const payments = card.getByRole('table', { name: /Independent Lifecycle status groups/ });
  await expect(payments).toContainText('REVERSED');
  await expect(payments).not.toContainText('PARTIALLY_DELIVERED');
  await expect(panel.getByRole('region', { name: 'Open Commitment', exact: true })).toContainText('not in EUR on this page yet');

  await panel.locator('.po-overview-export-menu > summary').click();
  const download = page.waitForEvent('download');
  await panel.locator('.po-overview-export-menu').getByRole('button', { name: 'Export order statuses in EUR CSV' }).click();
  expect((await download).suggestedFilename()).toBe('jod_po-overview-order-statuses-eur_v17.csv');
  expect(reads.find((read) => read.entity.startsWith('exportStatusesEur')).entity)
    .toContain("companies='all',format='csv',expected_version=17,expected_rate_type='EURX'");

  await page.addScriptTag({ content: axe.source });
  const found = await page.evaluate(async () => (await globalThis.axe.run('section[aria-label="Lifecycle statuses"]')).violations.map((item) => item.id));
  expect(found).toEqual([]);
});

test('a link asking for EUR where there is none shows no EUR amount and has a way back', async ({ page }) => {
  await mockServices(page, { refused: true });
  const panel = await openOverview(page, '#/report/po-overview?currency=EUR');
  const card = panel.getByRole('region', { name: 'Lifecycle statuses' });
  await expect(card.getByText('No order status amount is shown in Group EUR.', { exact: false })).toBeVisible();
  await expect(card.getByRole('table', { name: /Order statuses in EUR/ })).toHaveCount(0);
  await panel.getByRole('button', { name: 'Show document currency' }).click();
  await expect(card.getByRole('table', { name: /Independent Lifecycle status groups/ })).toContainText('PARTIALLY_DELIVERED');
  await expect(panel.getByText(/Group EUR is unavailable/).first()).toBeVisible();
});

test('a second large export is told to wait, in the words every export uses', async ({ page }) => {
  await mockServices(page);
  await page.route(/\/odata\/v4\/lifecycle\/exportStatusesEur/, (route) => route.fulfill({ status: 429,
    json: { error: { code: 'ExportBusy', message: 'Synthetic raw refusal' } } }));
  const panel = await openOverview(page, '#/report/po-overview?currency=EUR');
  await panel.locator('.po-overview-export-menu > summary').click();
  const menu = panel.locator('.po-overview-export-menu');
  await menu.getByRole('button', { name: 'Export order statuses in EUR CSV' }).click();
  await expect(menu.getByText('Another large export is running', { exact: false })).toBeVisible();
  await expect(menu).not.toContainText('Synthetic raw refusal');
  await expect(menu).not.toContainText('The file could not be created');
});

test('with no published order statuses the EUR choice says so instead of checking for ever', async ({ page }) => {
  await mockServices(page);
  await page.route(/\/odata\/v4\/lifecycle\/Statuses\?/, (route) => route.fulfill({ json: { value: [], '@odata.count': 0 } }));
  const panel = await openOverview(page, '#/report/po-overview?currency=EUR');
  const scope = panel.getByRole('region', { name: 'Applied scope' });
  await expect(scope.getByText('Nothing is published for this selection, so there is no EUR view.')).toBeVisible();
  await expect(panel.getByText('Checking whether EUR is available')).toHaveCount(0);
  const card = panel.getByRole('region', { name: 'Lifecycle statuses' });
  await expect(card.locator('.skeleton, [data-state="loading"]')).toHaveCount(0);
  await scope.getByRole('button', { name: 'Show document currency' }).click();
  await expect(page).not.toHaveURL(/currency=EUR/);
});

test('a refused order statuses EUR export with version changed withholds the figures and refreshes', async ({ page }) => {
  await mockServices(page);
  let refuse = true;
  await page.route(/\/odata\/v4\/lifecycle\/exportStatusesEur/, (route) => (refuse
    ? route.fulfill({ status: 409, json: { error: { code: 'VersionChanged', message: 'The data version changed' } } })
    : route.fulfill({ status: 200, contentType: 'text/csv', body: 'synthetic' })));
  const panel = await openOverview(page, '#/report/po-overview?currency=EUR');
  const card = panel.getByRole('region', { name: 'Lifecycle statuses' });
  await expect(card.getByRole('table', { name: /Order statuses in EUR/ })).toContainText('1,055.20');
  await panel.locator('.po-overview-export-menu > summary').click();
  const menu = panel.locator('.po-overview-export-menu');
  await menu.getByRole('button', { name: 'Export order statuses in EUR CSV' }).click();
  await expect(card.getByRole('alert')).toContainText('Previous figures are withheld');
  await expect(card.getByRole('table', { name: /Order statuses in EUR/ })).toHaveCount(0);
  await expect(card).not.toContainText('1,055.20');
  await expect(menu.getByRole('button', { name: 'Export order statuses in EUR CSV' })).toHaveCount(0);
  refuse = false;
  await card.getByRole('button', { name: 'Refresh report' }).click();
  await expect(card.getByRole('table', { name: /Order statuses in EUR/ })).toContainText('1,055.20');
  await expect(card.getByRole('button', { name: 'Refresh report' })).toHaveCount(0);
});
