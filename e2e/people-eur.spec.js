import { expect, test } from '@playwright/test';
import axe from 'axe-core';

// Made-up figures. The service is stood in: the test server has no EUR rates.
const VERSION = 7;
const coverage = (idsShown) => [{
  version: VERSION, company_code: 'S001', date_from: '2026-01-01', date_to: '2026-01-31', state: 'available',
  documents: 6, unclassified_documents: 0, unvalued_documents: 0, reason: '', ids_shown: idsShown, labels_shown: false,
}];
const group = (classification, amount_eur, eur_status, lines_without_rate = 0) => ({
  version: VERSION, rate_type: 'EURX', company_code: 'S001', document_kind: 'PO', classification,
  amount_eur, documents: 2, lines: 3, lines_without_rate, eur_status,
});
const GROUPS = [
  group('BUSINESS', '1250.50', 'ready'),
  group('TECHNICAL', '80.00', 'incomplete', 1),
  group('UNCLASSIFIED', null, 'none', 3),
];

const fail = (route, status, code) => route.fulfill({ status, contentType: 'application/json',
  body: JSON.stringify({ error: { code, message: code } }) });

async function mockPeople(page, { idsShown = false, eurStatus = null, groups = GROUPS, change = null } = {}) {
  const requests = [];
  let type = 'EURX';
  await page.route(/\/odata\/v4\/people\//, async (route) => {
    const url = new URL(route.request().url());
    const entity = decodeURIComponent(url.pathname).split('/').at(-1);
    const query = url.searchParams;
    requests.push({ entity, query });
    if (entity === 'Coverage') return route.fulfill({ json: { value: coverage(idsShown), '@odata.count': 1 } });
    if (entity === 'Groups') return route.fulfill({ json: { value: [], '@odata.count': 0 } });
    if (entity.endsWith('Eur')) {
      if (eurStatus) return fail(route, eurStatus, 'EurNotAvailable');
      const shown = query.get('expected_rate_type');
      // The type is changed by an administrator just before the reader sorts.
      if (change && shown && query.get('$orderby')?.startsWith('lines')) type = change;
      if (shown && shown !== type) return fail(route, 409, 'RateTypeChanged');
      const rows = entity === 'CreatorsEur' ? [{ ...groups[0], creator_id: 'U-SYNTH-1' }] : groups;
      return route.fulfill({ json: { value: rows.map((row) => ({ ...row, rate_type: type })), '@odata.count': rows.length } });
    }
    return route.continue();
  });
  return requests;
}

async function openPeople(page) {
  await page.goto('/');
  await expect(page.getByText('Unaudited management information')).toBeVisible();
  const bar = page.getByRole('region', { name: 'Report filters' });
  await bar.getByRole('button', { name: /^(Edit filters|Companies:)/ }).click();
  const dialog = page.getByRole('dialog', { name: 'Dashboard filters' });
  await dialog.getByRole('radio', { name: 'All companies' }).check();
  await dialog.getByRole('button', { name: 'Apply filters' }).click();
  await expect(dialog).toHaveCount(0);
  await page.evaluate(() => { globalThis.location.hash = '#/report/people'; });
  const report = page.getByRole('region', { name: 'People report' });
  await expect(report).toBeVisible();
  return report;
}

const choose = (report, name) => report.getByRole('group', { name: 'Currency' }).getByRole('button', { name }).click();

test('People in Group EUR shows the server amounts with their states, and nothing in company currency', async ({ page }) => {
  const requests = await mockPeople(page, { idsShown: true });
  const report = await openPeople(page);
  const currency = report.getByRole('group', { name: 'Currency' });
  await expect(currency.getByRole('button', { name: 'Group EUR' })).toBeEnabled();
  await expect(currency.getByRole('button', { name: 'Company currency' })).toHaveCount(0);
  await choose(report, 'Group EUR');
  await expect(page).toHaveURL(/currency=EUR/);
  await expect(report.getByText('EUR, rate type EURX, order date', { exact: true })).toBeVisible();
  await expect(report.getByText('in group currency EUR; business classification', { exact: false }).first()).toBeVisible();

  await report.getByRole('tab', { name: 'Rows' }).click();
  const table = report.getByRole('table', { name: /People groups/ });
  const row = (classification) => table.getByRole('row').filter({ hasText: classification });
  await expect(row('BUSINESS')).toContainText('1,250.50');
  await expect(row('TECHNICAL')).toContainText('Incomplete');
  await expect(row('TECHNICAL')).toContainText('1 line has no EUR rate');
  // No line converted: no amount, never zero.
  await expect(row('UNCLASSIFIED')).toContainText('Incomplete');
  await expect(row('UNCLASSIFIED')).not.toContainText('0.00');
  await expect(report.getByRole('table', { name: /People creators/ })).toContainText('U-SYNTH-1');

  // Query options of an entity read are not quoted as function parameters are.
  const probe = requests.find((item) => item.entity === 'GroupsEur' && item.query.get('$top') === '1');
  expect([probe.query.get('companies'), probe.query.get('expected_version')]).toEqual(['all', String(VERSION)]);
  const pinned = requests.filter((item) => item.entity === 'CreatorsEur');
  expect(pinned.at(-1).query.get('expected_rate_type')).toBe('EURX');
  expect(pinned.at(-1).query.get('expected_version')).toBe(String(VERSION));
  expect(pinned.at(-1).query.get('$select')).not.toContain('creator_name');

  await page.addScriptTag({ content: axe.source });
  const found = await page.evaluate(async () => (await globalThis.axe.run('.people')).violations.map((item) => item.id));
  expect(found).toEqual([]);

  await choose(report, 'Document currency');
  await expect(page).not.toHaveURL(/currency=EUR/);
  await expect(report.getByRole('heading', { name: 'Groups by document kind, classification and currency' })).toBeVisible();
  await expect(report.getByText('1,250.50')).toHaveCount(0);
});

test('without EUR figures the choice is off, with the reason', async ({ page }) => {
  await mockPeople(page, { eurStatus: 424 });
  const report = await openPeople(page);
  await expect(report.getByText('EUR is available after the next load')).toBeVisible();
  await expect(report.getByRole('group', { name: 'Currency' }).getByRole('button', { name: 'Group EUR' })).toBeDisabled();

  // A link that asks for EUR shows no amount, and has a way back.
  await page.evaluate(() => { globalThis.location.hash = '#/report/people?currency=EUR'; });
  await report.getByRole('tab', { name: 'Rows' }).click();
  await expect(report.getByText('No amount is shown in Group EUR.', { exact: false })).toBeVisible();
  await expect(report.getByRole('table')).toHaveCount(0);
  await report.getByRole('button', { name: 'Show document currency' }).click();
  await expect(report.getByRole('heading', { name: 'Groups by document kind, classification and currency' })).toBeVisible();
});

test('a changed rate type reads the rows again and says so', async ({ page }) => {
  const requests = await mockPeople(page, { change: 'M' });
  const report = await openPeople(page);
  await choose(report, 'Group EUR');
  await report.getByRole('tab', { name: 'Rows' }).click();
  const table = report.getByRole('table', { name: /People groups/ });
  await expect(table).toContainText('1,250.50');
  await table.getByRole('button', { name: /^Lines/ }).click();
  await expect(report.getByText('The EUR rate type was changed to M. Figures were refreshed.')).toBeVisible();
  await expect(report.getByText('EUR, rate type M, order date', { exact: true })).toBeVisible();
  await expect(table).toContainText('1,250.50');
  expect(requests.filter((item) => item.entity === 'GroupsEur').at(-1).query.get('expected_rate_type')).toBe('M');
});

test('a link asking for EUR with nothing published does not check for ever', async ({ page }) => {
  await mockPeople(page);
  await page.route(/\/odata\/v4\/people\/Coverage\?/, (route) => fail(route, 424, 'SourceNotPublished'));
  const report = await openPeople(page);
  await page.evaluate(() => { globalThis.location.hash = '#/report/people?currency=EUR'; });
  await expect(report.getByText('Nothing is published for this selection, so there is no EUR view.')).toBeVisible();
  await expect(report.getByText('Checking whether EUR is available')).toHaveCount(0);
});
