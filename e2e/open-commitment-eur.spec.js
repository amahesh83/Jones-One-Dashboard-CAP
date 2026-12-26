// Open Commitment in group currency EUR (decision 37). The EUR answers are made up and shaped as
// srv/open-commitment-service.cds gives them: the server alone converts and adds.
import { expect, test } from '@playwright/test';
import axe from 'axe-core';

const cell = (state, total, lines, missing = 0) => ({ state, total, lines, lines_without_rate: missing });

function summary(rateType = 'EURX') {
  return {
    readiness: 'ready', version: 5, ledger_year: '2025', key_date: '2025-12-31', not_published: [], totals: [], currency_totals: [],
    eur: {
      rate_type: rateType, date_rule: 'rate at key date', ...cell('incomplete', '1234.50', 4, 1), used_types: [], from_eur: [],
      companies: [
        { company_code: 'S001', ...cell('ready', '1234.50', 3) },
        { company_code: 'S002', ...cell('none', null, 1, 1) },
      ],
      not_converted: [
        { company_code: 'S002', currency: 'NOK', amount: '900.00', lines: 1, reason: 'no_rate' },
        { company_code: '', currency: 'NOK', amount: '900.00', lines: 1, reason: 'no_rate' },
      ],
    },
  };
}

const GROUPS = [
  { version: 5, company_code: 'S001', category: 'PO', rate_type: 'EURX', amount_eur: '1234.500000', currency: 'EUR', lines: 3, lines_without_rate: 0, eur_status: 'ready' },
  { version: 5, company_code: 'S002', category: 'PO', rate_type: 'EURX', amount_eur: null, currency: 'EUR', lines: 1, lines_without_rate: 1, eur_status: 'none' },
];

const LOCAL = [{ version: 5, company_code: 'S001', category: 'PO', basis: 'LOCAL', currency: 'DKK', open_commitment: '9200.000000', line_count: 3 }];

async function serve(page, { rateType = () => 'EURX', exported, refused, seen = [], refuseGroups } = {}) {
  await page.route('**/odata/v4/open-commitment/**', (route) => {
    const url = decodeURIComponent(route.request().url());
    if (url.includes('/GroupsEur?')) {
      seen.push(url);
      if (refuseGroups?.()) {
        return route.fulfill({ status: 409, json: { error: { code: 'VersionChanged', message: 'The data version changed' } } });
      }
      return route.fulfill({ json: { value: GROUPS, '@odata.count': '2' } });
    }
    if (url.includes('/exportGroupsEur(') && exported) return route.fulfill(exported);
    if (url.includes('/Groups?')) return route.fulfill({ json: { value: LOCAL, '@odata.count': '1' } });
    if (url.includes("currency_view='EUR'")) return route.fulfill(refused ?? { json: summary(rateType()) });
    if (url.includes('/summary(')) return route.fulfill({ json: { readiness: 'ready', version: 5, ledger_year: '2025', not_published: [], totals: [], currency_totals: [] } });
    return route.continue();
  });
}

const report = (page) => page.getByRole('region', { name: 'Open Commitment report', exact: true });
const currency = (page) => page.getByRole('group', { name: 'Currency', exact: true });

async function openAll(page) {
  await page.goto('/#/report/open-commitment');
  await page.getByRole('region', { name: 'Report filters' }).getByRole('button', { name: 'Edit filters' }).click();
  const dialog = page.getByRole('dialog', { name: 'Dashboard filters' });
  await dialog.getByRole('radio', { name: 'All companies' }).check();
  await dialog.getByRole('button', { name: 'Apply filters' }).click();
}

test('Group EUR shows the total, companies and groups at the key date, and a missing rate is never zero', async ({ page }) => {
  const seen = [];
  await serve(page, { seen });
  await openAll(page);
  await currency(page).getByRole('button', { name: 'Group EUR', exact: true }).click();
  await expect(page).toHaveURL(/currency=EUR/);
  await expect(report(page).getByText('EUR, rate type EURX, rate at key date', { exact: true })).toBeVisible();
  await expect(report(page).getByText('Open amounts as they stand at 31 Dec 2025', { exact: false })).toBeVisible();
  const companies = report(page).getByRole('region', { name: 'Open commitment in EUR by company' });
  await expect(companies.getByRole('row', { name: /S001/ })).toContainText('EUR 1,234.50');
  const without = companies.getByRole('row', { name: /S002/ });
  await expect(without).toContainText('Incomplete');
  await expect(without).not.toContainText('EUR 0.00');
  const groups = report(page).getByRole('table', { name: 'Open Commitment groups in EUR table' });
  await expect(groups.getByRole('row', { name: /S002/ })).toContainText('1 line has no EUR rate');
  expect(seen[0]).toContain('expected_version=5');
  expect(seen[0]).toContain('expected_rate_type=EURX');
  // No company-currency figure or basis stands on the EUR view.
  await expect(report(page).getByRole('region', { name: 'Open commitment chart', exact: true })).toHaveCount(0);
  await expect(report(page).getByRole('region', { name: 'Open commitment chart in EUR', exact: true })).toBeVisible();
  await expect(report(page)).not.toContainText('LOCAL');

  await page.addScriptTag({ content: axe.source });
  const violations = await report(page).evaluate(async (element) => (await element.ownerDocument.defaultView.axe.run(element)).violations.map((v) => v.id));
  expect(violations).toEqual([]);

  await currency(page).getByRole('button', { name: 'Company currency', exact: true }).click();
  await expect(page).not.toHaveURL(/currency=EUR/);
  await expect(report(page).getByRole('region', { name: 'Open commitment chart' })).toBeVisible();
});

test('an EUR export says the file is busy or reads again when the rate type changed', async ({ page }) => {
  let rateType = 'EURX';
  const busy = { status: 429, json: { error: { code: 'ExportBusy', message: 'Synthetic raw refusal' } } };
  await serve(page, { rateType: () => rateType, exported: busy });
  await openAll(page);
  await currency(page).getByRole('button', { name: 'Group EUR', exact: true }).click();
  await report(page).getByRole('tab', { name: 'Exports' }).click();
  await report(page).getByRole('button', { name: 'Export CSV' }).click();
  await expect(report(page).getByText('Another large export is running', { exact: false })).toBeVisible();
  await expect(report(page)).not.toContainText('Synthetic raw refusal');
  rateType = 'M';
  await page.route('**/odata/v4/open-commitment/exportGroupsEur**', (route) => route.fulfill({
    status: 409, json: { error: { code: 'RateTypeChanged', message: 'The rate type changed' } },
  }));
  await report(page).getByRole('button', { name: 'Export Excel' }).click();
  await expect(report(page).getByText('EUR, rate type M, rate at key date', { exact: true })).toBeVisible();
  await expect(report(page).getByText('The EUR rate type was changed to M. Figures were refreshed.')).toBeVisible();
});

test('without EUR figures the choice says why and company currency stays as it was', async ({ page }) => {
  await serve(page, { refused: { status: 424, json: { error: { code: 'EurNotAvailable', message: 'EUR is available after the next load' } } } });
  await openAll(page);
  await expect(currency(page).getByRole('button', { name: 'Group EUR', exact: true })).toBeDisabled();
  await expect(report(page).getByText('EUR is available after the next load')).toBeVisible();
  await expect(report(page).getByRole('region', { name: 'Open commitment chart' })).toBeVisible();
});

test('a company chosen in company currency is said to narrow the rows only', async ({ page }) => {
  const seen = [];
  await serve(page, { seen });
  await openAll(page);
  await page.evaluate(() => { globalThis.location.hash = '#/report/open-commitment/rows?slice=company%3DS001%3Bbasis%3DLOCAL%3Bcurrency%3DDKK'; });
  await expect(report(page).getByRole('tab', { name: 'Rows' })).toHaveAttribute('aria-selected', 'true');
  await currency(page).getByRole('button', { name: 'Group EUR', exact: true }).click();
  await expect(report(page).getByText('Only the rows are narrowed to S001. The total and the companies cover the whole company scope.')).toBeVisible();
  await expect.poll(() => seen.join(' ')).toContain("company_code eq 'S001'");
  expect(seen.join(' ')).not.toContain('DKK');
});

test('a refused EUR export with version changed withholds the figures and refreshes', async ({ page }) => {
  await serve(page);
  await openAll(page);
  await currency(page).getByRole('button', { name: 'Group EUR', exact: true }).click();
  await expect(report(page).getByText('Open commitment, group currency EUR').locator('..')).toContainText(/EUR\s?1,234\.50/);
  await expect(report(page).getByRole('region', { name: 'Open commitment in EUR by company' })).toBeVisible();
  await report(page).getByRole('tab', { name: 'Exports' }).click();
  let refuse = true;
  await page.route('**/odata/v4/open-commitment/exportGroupsEur**', (route) => (refuse
    ? route.fulfill({ status: 409, json: { error: { code: 'VersionChanged', message: 'The data version changed' } } })
    : route.fulfill({ status: 200, contentType: 'text/csv', body: 'synthetic' })));
  await report(page).getByRole('button', { name: 'Export CSV' }).click();
  await expect(report(page).getByRole('alert')).toContainText('Previous figures are withheld');
  await expect(report(page).getByRole('button', { name: 'Export CSV' })).toHaveCount(0);
  await report(page).getByRole('tab', { name: 'Overview' }).click();
  await expect(report(page).getByRole('alert')).toContainText('Previous figures are withheld');
  await expect(report(page).getByRole('region', { name: 'Open commitment in EUR by company' })).toHaveCount(0);
  await expect(report(page).getByRole('region', { name: 'Open commitment chart in EUR', exact: true })).toHaveCount(0);
  await expect(report(page).getByRole('table', { name: 'Open Commitment groups in EUR table' })).toHaveCount(0);
  await expect(report(page).getByRole('button', { name: 'Export', exact: true })).toHaveCount(0);
  await expect(report(page)).not.toContainText('1,234.50');
  await expect(report(page)).not.toContainText('S001');
  refuse = false;
  await report(page).getByRole('button', { name: 'Refresh report' }).click();
  await expect(report(page).getByText('Open commitment, group currency EUR').locator('..')).toContainText(/EUR\s?1,234\.50/);
  await expect(report(page).getByRole('region', { name: 'Open commitment in EUR by company' })).toBeVisible();
  await expect(report(page).getByRole('table', { name: 'Open Commitment groups in EUR table' })).toBeVisible();
  await expect(report(page).getByRole('button', { name: 'Export', exact: true })).toBeVisible();
});

test('a version changed under the EUR rows withholds the figures and refreshes', async ({ page }) => {
  let refuse = false;
  await serve(page, { refuseGroups: () => refuse });
  await openAll(page);
  await currency(page).getByRole('button', { name: 'Group EUR', exact: true }).click();
  await expect(report(page).getByRole('table', { name: 'Open Commitment groups in EUR table' })).toBeVisible();
  refuse = true;
  await report(page).getByRole('tab', { name: 'Rows' }).click();
  await expect(report(page).getByRole('alert')).toContainText('Previous figures are withheld');
  await expect(report(page).getByRole('button', { name: 'Refresh report' })).toBeVisible();
  await expect(report(page).getByRole('table', { name: 'Open Commitment groups in EUR table' })).toHaveCount(0);
  await report(page).getByRole('tab', { name: 'Overview' }).click();
  await expect(report(page).getByRole('region', { name: 'Open commitment in EUR by company' })).toHaveCount(0);
  await expect(report(page).getByRole('region', { name: 'Open commitment chart in EUR', exact: true })).toHaveCount(0);
  await expect(report(page)).not.toContainText('1,234.50');
  refuse = false;
  await report(page).getByRole('button', { name: 'Refresh report' }).click();
  await expect(report(page).getByRole('region', { name: 'Open commitment in EUR by company' })).toBeVisible();
  await expect(report(page).getByRole('table', { name: 'Open Commitment groups in EUR table' })).toBeVisible();
});
