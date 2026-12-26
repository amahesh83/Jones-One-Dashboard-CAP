// Compare companies in group currency EUR (decisions 37 and 38): all selected companies side by side on one
// server-converted scale, no separate groups per currency, server totals with state, and a rate-type mismatch reads
// every report again. Every company, name and amount is synthetic; only mocked OData routes are used.
import { expect, test } from '@playwright/test';
import axe from 'axe-core';

test.describe.configure({ timeout: 120_000 });

const COMPANIES = [
  { code: 'IE01', name: 'Synthetic Euro Co', currency: 'EUR' },
  { code: 'AE01', name: 'Synthetic Dirham Co', currency: 'AED' },
];

const cell = (state, total, lines, missing = 0) => ({ state, total, lines, lines_without_rate: missing });

function eurAnswer({
  version, rateType = 'EURX', dateRule, state = 'ready', total, lines = 2, missing = 0,
  companies, totals, notConverted = [], extra = {},
}) {
  return {
    readiness: 'ready', version, covered_from: '2025-01-01', covered_to: '2025-12-31', not_published: [],
    totals,
    eur: {
      rate_type: rateType, date_rule: dateRule, posting_date_lines: 0, oldest_rate: '2025-01-02',
      used_types: [], from_eur: [], state, total, lines, lines_without_rate: missing,
      companies, not_converted: notConverted,
    },
    ...extra,
  };
}

function companyMode(version, totals) {
  return {
    readiness: 'ready', version, covered_from: '2025-01-01', covered_to: '2025-12-31', not_published: [],
    totals,
  };
}

// One default service answer per report. `answers[key](callNumber, decodedUrl)` may replace any of them.
async function mockCompareEur(page, options = {}) {
  const companies = options.companies ?? COMPANIES;
  const calls = { invoiced: 0, paid: 0, committed: 0, open: 0, spend: 0 };
  const seen = [];
  const record = (key, route) => {
    const decoded = decodeURIComponent(route.request().url());
    seen.push({ key, decoded });
    const eur = decoded.includes("currency_view='EUR'");
    if (eur) calls[key] += 1;
    return eur ? calls[key] : 0;
  };
  const defaultAnswers = {
    invoiced: () => eurAnswer({
      version: 11, dateRule: 'translation date', total: '1300.00', lines: 2,
      companies: [
        { company_code: 'IE01', ...cell('ready', '1000.00', 1) },
        { company_code: 'AE01', ...cell('ready', '300.00', 1) },
      ],
      totals: [
        { company_code: 'IE01', basis: 'EUR', currency: 'EUR', origin: 'PO', ...cell('ready', '1000.00', 1) },
        { company_code: 'AE01', basis: 'EUR', currency: 'EUR', origin: 'PO', ...cell('ready', '300.00', 1) },
      ],
    }),
    paid: () => eurAnswer({
      version: 12, dateRule: 'translation date', state: 'incomplete', total: '200.00', lines: 2, missing: 1,
      companies: [
        { company_code: 'IE01', ...cell('ready', '200.00', 1) },
        { company_code: 'AE01', ...cell('none', null, 1, 1) },
      ],
      totals: [
        { company_code: 'IE01', basis: 'EUR', currency: 'EUR', ...cell('ready', '200.00', 1) },
        { company_code: 'AE01', basis: 'EUR', currency: 'EUR', ...cell('none', null, 1, 1) },
      ],
      notConverted: [
        { company_code: 'AE01', currency: 'AED', amount: '500.00', lines: 1, reason: 'no_rate' },
        { company_code: '', currency: 'AED', amount: '500.00', lines: 1, reason: 'no_rate' },
      ],
    }),
    committed: () => eurAnswer({
      version: 13, dateRule: 'order date', total: '500.00', lines: 2,
      companies: [
        { company_code: 'IE01', ...cell('ready', '500.00', 1) },
        { company_code: 'AE01', ...cell('ready', '0.00', 1) },
      ],
      totals: [
        { company_code: 'IE01', basis: 'EUR', currency: 'EUR', ...cell('ready', '500.00', 1) },
        { company_code: 'AE01', basis: 'EUR', currency: 'EUR', ...cell('ready', '0.00', 1) },
      ],
    }),
    open: () => eurAnswer({
      version: 14, dateRule: 'rate at key date', total: '75.00', lines: 2,
      companies: [
        { company_code: 'IE01', ...cell('ready', '50.00', 1) },
        { company_code: 'AE01', ...cell('ready', '25.00', 1) },
      ],
      totals: [
        { company_code: 'IE01', basis: 'EUR', currency: 'EUR', ...cell('ready', '50.00', 1) },
        { company_code: 'AE01', basis: 'EUR', currency: 'EUR', ...cell('ready', '25.00', 1) },
      ],
    }),
  };
  await page.route('**/odata/v4/companies/myCompanies()', (route) => route.fulfill({ json: { value: companies } }));
  await page.route(/\/odata\/v4\/companies\/myAccess\(\)/, (route) => route.fulfill({ json: { roles: ['DASH_Viewer'] } }));
  await page.route('**/odata/v4/invoiced/summary**', async (route) => {
    const n = record('invoiced', route);
    const decoded = decodeURIComponent(route.request().url());
    if (!decoded.includes("currency_view='EUR'")) {
      return route.fulfill({ json: companyMode(11, [
        { company_code: 'IE01', basis: 'LOCAL', currency: 'EUR', origin: 'PO', total: '1000.00', lines: 1 },
        { company_code: 'AE01', basis: 'LOCAL', currency: 'AED', origin: 'PO', total: '300.00', lines: 1 },
      ]) });
    }
    if (options.answers?.invoiced) {
      const custom = await options.answers.invoiced(n, decoded);
      if (custom) return route.fulfill(custom);
    }
    return route.fulfill({ json: defaultAnswers.invoiced() });
  });
  await page.route('**/odata/v4/invoiced/supplierSpend**', async (route) => {
    record('spend', route);
    return route.fulfill({ json: { version: 11, not_published: [], groups: [], eur: { rate_type: 'EURX', state: 'ready', total: '1300.00', lines: 2, lines_without_rate: 0, companies: [], not_converted: [] } } });
  });
  for (const key of ['paid', 'committed', 'open']) {
    const path = key === 'open' ? 'open-commitment' : key;
    await page.route(`**/odata/v4/${path}/summary**`, async (route) => {
      const n = record(key, route);
      const decoded = decodeURIComponent(route.request().url());
      if (!decoded.includes("currency_view='EUR'")) {
        return route.fulfill({ json: companyMode(defaultAnswers[key]().version, []) });
      }
      if (options.answers?.[key]) {
        const custom = await options.answers[key](n, decoded);
        if (custom) return route.fulfill(custom);
      }
      return route.fulfill({ json: defaultAnswers[key]() });
    });
  }
  await page.route(/\/odata\/v4\/fiscal-periods\/Periods(?:\?|$)/, (route) => route.fulfill({ json: { value: [] } }));
  await page.route(/\/odata\/v4\/po-counts\/Companies(?:\?|$)/, (route) => route.fulfill({
    json: { value: companies.map((company) => ({
      version: 8, company_code: company.code, date_from: '2025-01-01', date_to: '2025-12-31',
      po_headers: company.code === 'IE01' ? 12 : 7, po_lines: company.code === 'IE01' ? 20 : 11,
    })) },
  }));
  await page.route(/\/odata\/v4\/po-counts\/Vendors(?:\?|$)/, (route) => route.fulfill({ json: { value: [] } }));
  await page.route(/\/odata\/v4\/incomplete-origin\/Coverage(?:\?|$)/, (route) => route.fulfill({ json: { value: [] } }));
  await page.route(/\/odata\/v4\/incomplete-origin\/Groups(?:\?|$)/, (route) => route.fulfill({ json: { value: [] } }));
  return { calls, seen };
}

async function applyHomeScope(page, codes) {
  await page.goto('/#/home-classic');
  await expect(page.getByText('Unaudited management information')).toBeVisible();
  const bar = page.getByRole('region', { name: 'Report filters' });
  await expect(bar).toBeVisible();
  await bar.getByRole('button', { name: 'Edit filters' }).click();
  const dialog = page.getByRole('dialog', { name: 'Dashboard filters' });
  await expect(dialog).toBeVisible();
  for (const code of codes) await dialog.getByRole('checkbox', { name: code }).check();
  await dialog.getByRole('button', { name: 'Apply filters' }).click();
  await expect(dialog).toHaveCount(0);
}

async function openCompareEur(page) {
  await page.evaluate(() => { globalThis.location.hash = '#/compare'; });
  await expect(page.getByRole('heading', { name: 'Compare companies', exact: true, level: 1 })).toBeVisible();
  const currency = page.getByRole('group', { name: 'Currency', exact: true });
  await expect(currency.getByRole('button', { name: 'Group EUR', exact: true })).toBeEnabled();
  await currency.getByRole('button', { name: 'Group EUR', exact: true }).click();
  await expect(page).toHaveURL(/#\/compare\?currency=EUR$/);
  const finance = page.getByRole('region', { name: 'Financials', exact: true });
  await expect(finance).toBeVisible();
  return finance;
}

test('Compare in Group EUR puts all companies on one server-converted scale, with rate types, states and simple sum note', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const { seen } = await mockCompareEur(page);
  await applyHomeScope(page, ['IE01', 'AE01']);
  const finance = await openCompareEur(page);
  await finance.getByRole('button', { name: 'Exact', exact: true }).click();

  // The choice is in the address, shown by the filter bar and the scope band, with no unavailable fallback.
  await expect(page.getByRole('region', { name: 'Report filters' })).toContainText('Group EUR');
  const band = page.locator('.compare-page .scopeband');
  await expect(band).toContainText('Group currency EUR');
  await expect(band).toContainText('one scale');
  await expect(band).not.toContainText('amounts kept separate');
  await expect(band).not.toContainText('Group EUR unavailable');
  await expect(finance).not.toContainText('Group EUR unavailable');
  await expect(page.locator('.compare-page').getByText('Group EUR unavailable', { exact: false })).toHaveCount(0);

  // No separate groups per currency: no currency chips, both companies in one table on one EUR scale.
  await expect(finance.locator('.jo-moneytabs')).toHaveCount(0);
  await expect(page.getByText('Simple sum of the companies. Trade between group companies is not removed.', { exact: true })).toBeVisible();
  const table = finance.getByRole('region', { name: 'Company financials' });
  const ie = table.getByRole('row', { name: /IE01/ });
  const ae = table.getByRole('row', { name: /AE01/ });
  await expect(ie).toContainText('EUR 1,000.00');
  await expect(ae).toContainText('EUR 300.00');
  await expect(ie).toContainText('EUR 500.00');
  await expect(ae).toContainText('EUR 0.00');
  await expect(ie).toContainText('EUR 50.00');
  await expect(ae).toContainText('EUR 25.00');

  // Server totals and states: ready cards show the server total; the incomplete Paid total is never zero or one.
  const cards = finance.locator('.jo-eur-cards [data-measure]');
  await expect(cards).toHaveCount(4);
  const invoicedCard = finance.locator('[data-measure="invoiced"]');
  await expect(invoicedCard).toContainText('EUR 1,300.00');
  await expect(invoicedCard).toContainText('EUR, rate type EURX, translation date');
  await expect(invoicedCard).not.toContainText('Incomplete');
  const paidCard = finance.locator('[data-measure="paid"]');
  await expect(paidCard).toContainText('Incomplete');
  await expect(paidCard).toContainText('EUR 200.00 converted. Not converted: AED 500.00 (1 line), no EURX rate for this date');
  await expect(paidCard).not.toContainText('EUR 0.00');
  await expect(paidCard).not.toContainText('EUR 1.00');
  const committedCard = finance.locator('[data-measure="committed"]');
  await expect(committedCard).toContainText('EUR 500.00');
  await expect(committedCard).toContainText('EUR, rate type EURX, order date');
  const openCard = finance.locator('[data-measure="open"]');
  await expect(openCard).toContainText('EUR 75.00');
  await expect(openCard).toContainText('EUR, rate type EURX, rate at key date');
  // The AE01 Paid cell is Incomplete because its line has no rate; it is not zero.
  const aePaidCell = ae.locator('td').nth(3);
  await expect(aePaidCell).toContainText('Incomplete');
  await expect(aePaidCell).toContainText('1 line has no EURX rate');
  await expect(aePaidCell).not.toContainText('EUR 0.00');

  // Every report was asked for its EUR answer on the server; the browser never converted anything.
  for (const path of ['invoiced', 'paid', 'committed', 'open-commitment']) {
    expect(seen.some((entry) => entry.decoded.includes(`/${path}/summary(`) && entry.decoded.includes("currency_view='EUR'")),
      `${path} summary asked for currency_view EUR`).toBe(true);
  }

  await page.addScriptTag({ content: axe.source });
  const violations = await page.locator('.compare-page').evaluate(async (element) => (
    await element.ownerDocument.defaultView.axe.run(element)
  ).violations.map(({ id, help }) => `${id}: ${help}`));
  expect(violations).toEqual([]);

  // Company currency remains available and drops the EUR address choice; old EUR figures do not stay.
  await page.getByRole('group', { name: 'Currency', exact: true }).getByRole('button', { name: 'Company currency', exact: true }).click();
  await expect(page).not.toHaveURL(/currency=EUR/);
  await expect(finance.locator('.jo-moneytabs button')).toHaveCount(2);
  await expect(finance).not.toContainText('Simple sum of the companies');
  await expect(page.locator('.compare-page')).not.toContainText('EUR 1,300.00');

  // The Compare filter dialog also offers Group EUR, with no unavailable reason on this page.
  const bar = page.getByRole('region', { name: 'Report filters' });
  await bar.getByRole('button', { name: /Currency/ }).click();
  const dialog = page.getByRole('dialog', { name: 'Dashboard filters' });
  const groupRadio = dialog.getByRole('radio', { name: 'Group EUR' });
  await expect(groupRadio).toBeEnabled();
  await expect(dialog).not.toContainText('Group EUR unavailable');
  await groupRadio.check();
  await dialog.getByRole('button', { name: 'Apply filters' }).click();
  await expect(page).toHaveURL(/#\/compare\?currency=EUR$/);
  await expect(finance).toContainText('Simple sum of the companies. Trade between group companies is not removed.');
  expect(errors).toEqual([]);
});

test('answers at two rate types reload every report and never show a mixed EUR page', async ({ page }) => {
  let invoicedCalls = 0;
  const { calls } = await mockCompareEur(page, {
    answers: {
      invoiced: () => {
        invoicedCalls += 1;
        const rateType = invoicedCalls > 1 ? 'M' : 'EURX';
        return { json: eurAnswer({
          version: 11, rateType, dateRule: 'translation date', total: '1300.00', lines: 2,
          companies: [
            { company_code: 'IE01', ...cell('ready', '1000.00', 1) },
            { company_code: 'AE01', ...cell('ready', '300.00', 1) },
          ],
          totals: [
            { company_code: 'IE01', basis: 'EUR', currency: 'EUR', origin: 'PO', ...cell('ready', '1000.00', 1) },
            { company_code: 'AE01', basis: 'EUR', currency: 'EUR', origin: 'PO', ...cell('ready', '300.00', 1) },
          ],
        }) };
      },
      paid: () => ({ json: eurAnswer({
        version: 12, rateType: 'M', dateRule: 'translation date', total: '200.00', lines: 1,
        companies: [{ company_code: 'IE01', ...cell('ready', '200.00', 1) }],
        totals: [{ company_code: 'IE01', basis: 'EUR', currency: 'EUR', ...cell('ready', '200.00', 1) }],
      }) }),
      committed: () => ({ json: eurAnswer({
        version: 13, rateType: 'M', dateRule: 'order date', total: '500.00', lines: 1,
        companies: [{ company_code: 'IE01', ...cell('ready', '500.00', 1) }],
        totals: [{ company_code: 'IE01', basis: 'EUR', currency: 'EUR', ...cell('ready', '500.00', 1) }],
      }) }),
      open: () => ({ json: eurAnswer({
        version: 14, rateType: 'M', dateRule: 'rate at key date', total: '75.00', lines: 1,
        companies: [{ company_code: 'IE01', ...cell('ready', '75.00', 1) }],
        totals: [{ company_code: 'IE01', basis: 'EUR', currency: 'EUR', ...cell('ready', '75.00', 1) }],
      }) }),
    },
  });
  await applyHomeScope(page, ['IE01', 'AE01']);
  const finance = await openCompareEur(page);
  await expect(finance.getByRole('status').filter({ hasText: 'The EUR rate type was changed to M. Figures were refreshed.' })).toBeVisible();
  await expect(finance).toContainText('EUR, rate type M, translation date');
  await expect(finance).toContainText('EUR, rate type M, order date');
  await expect(finance).not.toContainText('rate type EURX');
  for (const key of ['invoiced', 'paid', 'committed', 'open']) expect(calls[key], `${key} read again`).toBeGreaterThanOrEqual(2);
});

test('a rate-type mismatch that persists shows no EUR mixture and asks for refresh', async ({ page }) => {
  const { calls } = await mockCompareEur(page, {
    answers: {
      invoiced: () => ({ json: eurAnswer({
        version: 11, rateType: 'EURX', dateRule: 'translation date', total: '1300.00', lines: 2,
        companies: [{ company_code: 'IE01', ...cell('ready', '1300.00', 2) }],
        totals: [{ company_code: 'IE01', basis: 'EUR', currency: 'EUR', origin: 'PO', ...cell('ready', '1300.00', 2) }],
      }) }),
      paid: () => ({ json: eurAnswer({
        version: 12, rateType: 'M', dateRule: 'translation date', total: '900.00', lines: 1,
        companies: [{ company_code: 'IE01', ...cell('ready', '900.00', 1) }],
        totals: [{ company_code: 'IE01', basis: 'EUR', currency: 'EUR', ...cell('ready', '900.00', 1) }],
      }) }),
    },
  });
  await applyHomeScope(page, ['IE01']);
  const finance = await openCompareEur(page);
  await expect(finance.getByRole('alert')).toContainText('Reads returned different EUR rate types');
  await expect(finance.locator('.jo-eur-cards')).toHaveCount(0);
  await expect(finance).not.toContainText('EUR 1,300.00');
  await expect(finance).not.toContainText('EUR 900.00');
  await expect(finance).not.toContainText('rate type EURX');
  await expect(finance).not.toContainText('rate type M');
  for (const key of ['invoiced', 'paid', 'committed', 'open']) expect(calls[key], `${key} reloaded`).toBeGreaterThanOrEqual(2);
  await expect(finance.getByRole('button', { name: 'Refresh' })).toBeVisible();
});

test('a EUR refusal shows its own reason and never falls back to company-currency figures under EUR', async ({ page }) => {
  await mockCompareEur(page, {
    answers: {
      invoiced: () => ({ status: 424, json: { error: { code: 'EurNotAvailable', message: 'EUR is available after the next load' } } }),
      paid: () => ({ status: 424, json: { error: { code: 'EurHeldBack', message: 'EUR is held back: a check failed' } } }),
      committed: () => ({ status: 424, json: { error: { code: 'EurNotAvailable', message: 'EUR is available after the next load' } } }),
      open: () => ({ status: 424, json: { error: { code: 'EurHeldBack', message: 'EUR is held back: a check failed' } } }),
    },
  });
  await applyHomeScope(page, ['IE01', 'AE01']);
  const finance = await openCompareEur(page);
  await expect(finance.locator('[data-measure="invoiced"]')).toContainText('EUR is available after the next load');
  await expect(finance.locator('[data-measure="paid"]')).toContainText('EUR is held back: a check failed');
  await expect(finance.locator('[data-measure="committed"]')).toContainText('EUR is available after the next load');
  await expect(finance.locator('[data-measure="open"]')).toContainText('EUR is held back: a check failed');
  await expect(finance).not.toContainText('EUR 1,000.00');
  await expect(finance).not.toContainText('AED 300.00');
  await expect(page.locator('.compare-page')).not.toContainText('Group EUR unavailable');
});
