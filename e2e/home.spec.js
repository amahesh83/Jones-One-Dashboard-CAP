import { expect, test } from '@playwright/test';
import axe from 'axe-core';

// UI-15 Home (Financial overview), wired in the shell at #/home; the Today
// report is retired (decision D1), so the assertions adapted from the former
// e2e/today-overview.spec.js and e2e/fiscal-trend.spec.js now run here
// against the Home panels in plan section 4.2. The Today-only Groups/PO-count
// tables have no Home equivalent (Home shows the summaries); their meaning —
// exact values, per-measure versions, an unpublished/failed panel not hiding
// the others, and a retry — is carried by the KPI, donut, company and trend
// assertions below. The Needs-you panel is prop-gated (needsYouCount > 0)
// and no check is published in the synthetic fixture, so this spec asserts
// its absence instead of inventing a count. Run with: npm run e2e (not in CI).

const invoice = {
  readiness: 'ready', version: 21, covered_from: '2026-03-01', covered_to: '2026-03-31', not_published: [],
  totals: [
    { company_code: 'S001', basis: 'DOCUMENT', currency: 'BHD', origin: 'PO', total: '1200.00', lines: 2 },
    { company_code: 'S001', basis: 'LOCAL', currency: 'JPY', origin: 'NON_PO', total: '-125.2500', lines: 1 },
  ],
};
const paid = {
  readiness: 'ready', version: 31, covered_from: '2026-03', covered_to: '2026-03', not_published: [],
  totals: [
    { company_code: 'S001', basis: 'DOCUMENT', currency: 'BHD', total: '640.500', lines: 1 },
    { company_code: 'S001', basis: 'LOCAL', currency: 'JPY', total: '-10.000', lines: 0 },
  ],
};
const committed = {
  readiness: 'ready', version: 33, covered_from: '2026-01-01', covered_to: '2026-03-31', not_published: [],
  totals: [
    { company_code: 'S001', basis: 'DOCUMENT', currency: 'BHD', total: '2100.000000', lines: 5 },
    { company_code: 'S001', basis: 'LOCAL', currency: 'JPY', total: '40000', lines: 4 },
  ],
};
const openSummary = {
  readiness: 'ready', version: 34, covered_from: null, covered_to: null, not_published: [],
  totals: [
    { company_code: 'S001', basis: 'DOCUMENT', currency: 'BHD', total: '9007199254740993.125000', lines: 2 },
    { company_code: 'S001', basis: 'LOCAL', currency: 'JPY', total: '123.4500', lines: 1 },
  ],
};
const supplier = { version: 21, not_published: [], groups: [
  { company_code: 'S001', basis: 'DOCUMENT', currency: 'BHD', invoiced: '1200.00', buckets: [{ bucket: 'CREDITOR', amount: '777.123400' }] },
  { company_code: 'S001', basis: 'LOCAL', currency: 'JPY', invoiced: '-125.2500', buckets: [{ bucket: 'UNCLASSIFIED', amount: '-125.2500' }] },
] };
const fiscalRows = [
  { version: 7, company_code: 'S001', fiscal_year: '2025', fiscal_period: 13, basis: 'DOCUMENT', currency: 'BHD', origin: 'NON_PO', total: '50.000', lines: 1 },
  { version: 7, company_code: 'S001', fiscal_year: '2026', fiscal_period: 1, basis: 'DOCUMENT', currency: 'BHD', origin: 'NON_PO', total: '-50.000', lines: 3 },
  { version: 7, company_code: 'S001', fiscal_year: '2026', fiscal_period: 1, basis: 'DOCUMENT', currency: 'BHD', origin: 'PO', total: '80.000', lines: 2 },
  { version: 7, company_code: 'S001', fiscal_year: '2026', fiscal_period: 3, basis: 'DOCUMENT', currency: 'BHD', origin: 'NON_PO', total: '25.000', lines: 1 },
  { version: 7, company_code: 'S001', fiscal_year: '2026', fiscal_period: 1, basis: 'LOCAL', currency: 'JPY', origin: 'PO', total: '300.000', lines: 2 },
];
// The Home order key is namespaced by host; Playwright runs on localhost.
const ORDER_KEY = 'jones-one:v3:home-order:localhost';

async function serve(route, body) {
  await route.fulfill(body?.status
    ? { status: body.status, contentType: 'application/json', body: JSON.stringify(body.json) }
    : { json: body });
}

const bodyOf = async (value) => (typeof value === 'function' ? value() : value);

async function routes(page, {
  summary = invoice, paidBody = paid, committedBody = committed, openBody = openSummary,
  supplierSpend = supplier, periods = fiscalRows, onSupplier, onPaid, record = {},
} = {}) {
  await page.route('**/odata/v4/invoiced/summary**', async (route) => {
    record.invoiceUrl = route.request().url();
    await serve(route, await bodyOf(summary));
  });
  await page.route('**/odata/v4/paid/summary**', async (route) => {
    record.paidUrl = route.request().url();
    await serve(route, onPaid ? await onPaid() : await bodyOf(paidBody));
  });
  await page.route('**/odata/v4/committed/summary**', async (route) => {
    record.committedUrl = route.request().url();
    await serve(route, await bodyOf(committedBody));
  });
  await page.route('**/odata/v4/open-commitment/summary**', async (route) => {
    record.openUrl = route.request().url();
    await serve(route, await bodyOf(openBody));
  });
  await page.route('**/odata/v4/invoiced/supplierSpend**', async (route) => {
    record.supplierUrl = route.request().url();
    const body = onSupplier ? await onSupplier(new URL(record.supplierUrl)) : supplierSpend;
    await serve(route, body?.json && !body.status ? body.json : body);
  });
  await page.route(/\/odata\/v4\/fiscal-periods\/Periods(?:\?|$)/, async (route) => {
    const url = new URL(route.request().url());
    record.fiscalUrls ??= [];
    record.fiscalUrls.push(url);
    const skip = Number(url.searchParams.get('$skip') ?? 0);
    const top = Number(url.searchParams.get('$top') ?? 200);
    const companies = url.searchParams.get('companies');
    let selected = periods;
    if (companies && companies !== 'all') {
      const chosen = new Set(companies.split(','));
      selected = selected.filter((row) => chosen.has(row.company_code));
    }
    await route.fulfill({ json: { value: selected.slice(skip, skip + top) } });
  });
  return record;
}

// Home has one filter entry: the compact Company / Period / Currency bar.
// Edit filters opens the modal Dashboard filters dialog; Apply stays on
// #/home (Home renders the scoped view itself; the shell does not auto-nav
// away from home/area/needs), so the Financial overview stays mounted.
async function openScope(page) {
  const bar = page.getByRole('region', { name: 'Report filters' });
  await expect(bar).toBeVisible();
  await expect(page.locator('.scope-summary')).toHaveCount(0);
  await bar.getByRole('button', { name: 'Edit filters' }).click();
  const filterDialog = page.getByRole('dialog', { name: 'Dashboard filters' });
  await expect(filterDialog).toBeVisible();
  return filterDialog;
}


async function openHome(page, {
  to = '2026-03-31', from = '2026-01-01', companies = ['S001'], all = false,
} = {}) {
  await page.goto('/');
  await expect(page.getByText('Unaudited management information')).toBeVisible();
  const dialog = await openScope(page);
  if (all) {
    await dialog.getByRole('radio', { name: 'All companies' }).check();
  } else {
    await dialog.getByRole('radio', { name: 'Selected companies' }).check();
    for (const code of companies) await dialog.getByRole('checkbox', { name: code }).check();
  }
  if (from || to) {
    await dialog.getByLabel('Period').selectOption('Custom');
    if (from) await dialog.getByLabel('Posted from').fill(from);
    if (to) await dialog.getByLabel('Posted to').fill(to);
  }
  await dialog.getByRole('button', { name: 'Apply filters' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Financial overview' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Financial overview', exact: true })).toHaveCount(1);
}

function kpiCard(page, id) {
  return page.getByRole('region', { name: 'Key figures' }).locator(`[data-kpi="${id}"]`);
}

async function openDetails(card) {
  await card.locator('summary').click();
  await expect(card.locator('details')).toHaveAttribute('open', '');
}

// Hover lifts a card by 2px (.card.hoverable:hover). Park the pointer away and
// wait for the transition before measuring the card grid.
async function settleCards(page) {
  await page.mouse.move(0, 0);
  await page.waitForFunction(() => [...globalThis.document.querySelectorAll('.home-kpi')]
    .every((element) => globalThis.getComputedStyle(element).transform === 'none'));
}

for (const theme of ['light', 'dark']) {
  test(`Home shows scoped compact KPI figures, exact details and remains accessible in ${theme} theme`, async ({ page }) => {
    const record = await routes(page);
    await page.setViewportSize({ width: 390, height: 844 });
    await openHome(page);
    if (theme === 'dark') await page.getByRole('button', { name: 'Switch to dark theme' }).click();

    await expect(page.getByText('Applied companies: S001.')).toBeVisible();
    await expect(page.getByText(/Selected date range: 2026-01-01 to 2026-03-31\./)).toBeVisible();
    // The detailed measure/date/version explanation now sits below the figures
    // in a closed disclosure; every sentence stays in the DOM, out of prime space.
    await expect(page.locator('.page-head')).not.toContainText('Invoiced uses posting dates');
    const scopeDetails = page.locator('details.home-scope-details');
    await expect(scopeDetails).toHaveCount(1);
    await expect(scopeDetails.locator('summary')).toHaveText('How this page is scoped');
    await expect(scopeDetails.locator('p')).toBeAttached();
    await expect(scopeDetails).toContainText(/Invoiced uses posting dates, Paid uses event month and Committed uses PO document date/);
    await expect(scopeDetails).toContainText(/Each measure has its own version\. There is no shared cross-service snapshot\./);
    expect(await scopeDetails.evaluate((el) => el.open)).toBe(false);

    // KPI cards are the first panel: ONE compact primary figure per card, the
    // local company-currency row for single-company scope. Exact strings stay
    // verbatim inside each card's Details.
    const kpis = page.getByRole('region', { name: 'Key figures' });
    const invoicedCard = kpiCard(page, 'invoiced');
    const paidCard = kpiCard(page, 'paid');
    const committedCard = kpiCard(page, 'committed');
    const openCard = kpiCard(page, 'open-commitment');
    await expect(kpis.getByRole('button', { name: /Open Invoiced report: JPY -125\.25$/ })).toBeVisible();
    await expect(kpis.getByRole('button', { name: /Open Paid report: JPY -10\.00$/ })).toBeVisible();
    await expect(kpis.getByRole('button', { name: /Open Committed report: JPY 40\.00k$/ })).toBeVisible();
    await expect(kpis.getByRole('button', { name: /Open Open Commitment report: JPY 123\.45$/ })).toBeVisible();
    await expect(kpis.locator('.home-kpi-value')).toHaveCount(4);
    await expect(invoicedCard.locator('.home-kpi-value')).toHaveText('JPY -125.25');
    await expect(paidCard.locator('.home-kpi-value')).toHaveText('JPY -10.00');
    await expect(committedCard.locator('.home-kpi-value')).toHaveText('JPY 40.00k');
    await expect(openCard.locator('.home-kpi-value')).toHaveText('JPY 123.45');
    await expect(invoicedCard.locator('.home-kpi-value'))
      .toHaveAttribute('title', 'Exact amount as returned: -125.2500 JPY');
    await expect(invoicedCard.getByText('Company currency · JPY · posting dates (2026-01-01 to 2026-03-31)')).toBeVisible();
    await expect(paidCard.getByText('Company currency · JPY · event month (2026-01-01 to 2026-03-31)')).toBeVisible();
    await expect(committedCard.getByText('Company currency · JPY · PO document date (2026-01-01 to 2026-03-31)')).toBeVisible();
    await expect(openCard.getByText('Company currency · JPY · no date range applies')).toBeVisible();
    await expect(invoicedCard.locator('summary')).toHaveAttribute('aria-label', 'Invoiced details');
    await expect(paidCard.locator('summary')).toHaveAttribute('aria-label', 'Paid details');
    await expect(committedCard.locator('summary')).toHaveAttribute('aria-label', 'Committed details');
    await expect(openCard.locator('summary')).toHaveAttribute('aria-label', 'Open Commitment details');

    for (const card of [invoicedCard, paidCard, committedCard, openCard]) await openDetails(card);
    await expect(invoicedCard.getByText('1200.00 BHD')).toBeVisible();
    await expect(invoicedCard.getByText('-125.2500 JPY')).toBeVisible();
    await expect(invoicedCard.getByText(/S001 · Document · PO · 2 lines/)).toBeVisible();
    await expect(paidCard.getByText('640.500 BHD')).toBeVisible();
    await expect(paidCard.getByText('-10.000 JPY')).toBeVisible();
    await expect(committedCard.getByText('2100.000000 BHD')).toBeVisible();
    await expect(committedCard.getByText('40000 JPY')).toBeVisible();
    await expect(openCard.getByText('9007199254740993.125000 BHD')).toBeVisible();
    await expect(openCard.getByText('123.4500 JPY')).toBeVisible();
    await expect(invoicedCard.getByText(/Version 21 · Coverage 2026-03-01 to 2026-03-31 · Selected 2026-01-01 to 2026-03-31/)).toBeVisible();
    await expect(openCard.getByText(/Version 34 · No date range applies/)).toBeVisible();

    // Service calls: scope and dates on the dated summaries, none on Open Commitment.
    expect(record.invoiceUrl).toContain("companies='S001'");
    expect(record.paidUrl).toContain("companies='S001'");
    expect(record.committedUrl).toContain("companies='S001'");
    for (const url of [record.invoiceUrl, record.paidUrl, record.committedUrl]) {
      expect(url).toContain('date_from=2026-01-01');
      expect(url).toContain('date_to=2026-03-31');
    }
    expect(record.openUrl).toContain("companies='S001'");
    expect(record.openUrl).not.toContain('date_from');
    expect(record.openUrl).not.toContain('date_to');
    expect(record.supplierUrl).toContain("companies='S001'");
    expect(record.supplierUrl).toContain('expected_version=21');
    expect(record.fiscalUrls[0].searchParams.get('companies')).toBe('S001');
    expect(record.fiscalUrls[0].searchParams.has('date_from')).toBe(false);
    expect(record.fiscalUrls[0].searchParams.has('date_to')).toBe(false);
    expect(record.fiscalUrls[0].searchParams.get('$filter')).toBeNull();

    // Spend by supplier class: amounts only, no calculated shares.
    const donut = page.getByRole('region', { name: 'Spend by supplier class' });
    await expect(donut.getByText('777.123400 BHD')).toBeVisible();
    await expect(donut.getByText(/amounts only, no shares are calculated here/i)).toBeVisible();
    // Legend buttons keep the exact visible amount in their accessible name
    // before the action context (label-content-name-mismatch).
    await expect(donut.getByRole('button', {
      name: 'Creditor 777.123400 BHD. Open the Invoiced report: S001 Document BHD.',
    })).toBeVisible();
    // The second returned group is one group selection away, exact as returned.
    await donut.getByRole('button', { name: 'S001 · Local · JPY' }).click();
    await expect(donut.getByText('-125.2500 JPY', { exact: true })).toBeVisible();
    await donut.getByRole('button', { name: 'S001 · Document · BHD' }).click();

    // Invoiced by company: one bar set per currency, exact table below.
    const company = page.getByRole('region', { name: 'Invoiced by company' });
    await expect(company.getByRole('region', { name: 'Exact invoiced totals (BHD)' })
      .getByRole('cell', { name: '1200.00', exact: true })).toBeVisible();
    // Bar buttons start their accessible name with the full visible label and
    // amount, before the action context.
    await expect(company.getByRole('button', {
      name: 'S001 · Document · PO 1200.00 BHD. Open the Invoiced report.',
    })).toBeVisible();
    await company.getByRole('button', { name: 'JPY', exact: true }).click();
    await expect(company.getByRole('region', { name: 'Exact invoiced totals (JPY)' })
      .getByRole('cell', { name: '-125.2500', exact: true })).toBeVisible();
    await company.getByRole('button', { name: 'BHD', exact: true }).click();

    // Invoice trend: for a single company the company/local series is the
    // default when returned; one series at a time through the shared
    // HomeChart, monthly periods only (no Quarter control), gap months stay
    // unknown (never zero), line/bars toggle works and the exact-values table
    // shares the same month drill action as the chart points.
    const trend = page.getByRole('region', { name: 'Invoice trend' });
    await expect(trend.getByText('Fiscal periods version 7')).toBeVisible();
    await expect(trend.getByRole('button', { name: /Quarter/ })).toHaveCount(0);
    await expect(trend.getByRole('heading', { name: 'S001 · Local · JPY · PO' })).toBeVisible();
    // The BHD Document series is one explicit currency switch away and has the
    // missing February gap and special period 13.
    await trend.getByRole('button', { name: 'BHD', exact: true }).click();
    await expect(trend.getByRole('heading', { name: 'S001 · Document · BHD · No PO' })).toBeVisible();
    await expect(trend.locator('.home-chart-month', { hasText: '2026 / 02' })).toBeVisible();
    const janNonPo = 'Open 2026 / 01 invoices, -50.000 BHD';
    await expect(trend.locator(`.home-chart-bar[aria-label="${janNonPo}"]`)).toBeVisible();
    await trend.getByText('View exact chart amounts').click();
    const trendTable = trend.locator('.home-chart-table');
    const gapRow = trendTable.locator('tbody tr', { hasText: '2026 / 02' });
    await expect(gapRow.locator('td.home-chart-amount')).toHaveText('—');
    await expect(gapRow).toContainText('Gap');
    await expect(gapRow.locator('button')).toHaveCount(0);
    const janRow = trendTable.locator('tbody tr', { hasText: '2026 / 01' });
    await expect(janRow.locator('td.home-chart-amount')).toHaveText('-50.000');
    await expect(janRow.locator('td').nth(1)).toHaveText('BHD');
    const janBar = trend.locator(`.home-chart-bar[aria-label="${janNonPo}"]`);
    const janPointLabel = await janBar.getAttribute('aria-label');
    await expect(janRow.locator('.home-chart-open')).toHaveAttribute('aria-label', janPointLabel);
    await trend.getByRole('button', { name: 'Line', exact: true }).click();
    await expect(trend.locator(`.home-chart-point[aria-label="${janNonPo}"]`)).toBeVisible();
    await trend.getByRole('button', { name: 'Bars', exact: true }).click();
    await expect(trend.locator(`.home-chart-bar[aria-label="${janNonPo}"]`)).toBeVisible();
    // Selecting another series keeps one series per chart with exact totals.
    await trend.getByRole('button', { name: 'S001 · Document · BHD · PO', exact: true }).click();
    await expect(trend.getByRole('heading', { name: 'S001 · Document · BHD · PO' })).toBeVisible();
    await expect(trend.locator('.home-chart-bar[aria-label="Open 2026 / 01 invoices, 80.000 BHD"]')).toBeVisible();
    const poRow = trendTable.locator('tbody tr', { hasText: '2026 / 01' });
    await expect(poRow.locator('td.home-chart-amount')).toHaveText('80.000');
    // Currency chips still switch the plotted currency.
    await trend.getByRole('button', { name: 'JPY', exact: true }).click();
    await expect(trend.getByRole('heading', { name: 'S001 · Local · JPY · PO' })).toBeVisible();
    await trend.getByRole('button', { name: 'BHD', exact: true }).click();
    await expect(trend.getByRole('heading', { name: 'S001 · Document · BHD · PO' })).toBeVisible();

    // Business areas use the five plan section 3.1 names; Needs you is absent.
    const areas = page.getByRole('region', { name: 'Business areas' });
    for (const name of ['Procurement', 'Payables', 'Projects & subcontracts', 'Suppliers', 'Group finance']) {
      await expect(areas.getByRole('button', { name: new RegExp(`^${name} .*Open area overview$`) })).toBeVisible();
    }
    await expect(page.getByRole('region', { name: 'Needs you' })).toHaveCount(0);

    await page.addScriptTag({ content: axe.source });
    const home = page.getByRole('region', { name: 'Financial overview' });
    for (const width of [390, 320]) {
      await page.setViewportSize({ width, height: 844 });
      expect(await home.evaluate((el) => el.scrollWidth)).toBeLessThanOrEqual(await home.evaluate((el) => el.clientWidth));
      for (const name of ['Exact invoiced totals (BHD)']) {
        const table = home.getByRole('region', { name });
        await table.evaluate((el) => { el.scrollLeft = 0; });
        await table.focus();
        await table.press('ArrowRight');
        expect(await table.evaluate((el) => el.scrollLeft)).toBeGreaterThan(0);
      }
      // The HomeChart exact-values table also scrolls horizontally with the arrow keys.
      const trendTable = home.locator('.home-chart-table-wrap');
      await expect(trendTable).toBeVisible();
      await trendTable.evaluate((el) => { el.scrollLeft = 0; });
      await trendTable.focus();
      await trendTable.press('ArrowRight');
      expect(await trendTable.evaluate((el) => el.scrollLeft)).toBeGreaterThan(0);
      const violations = await home.evaluate(async (el) => (await axe.run(el)).violations.map(({ id, impact, help, nodes }) => ({ id, impact, help, targets: nodes.map((node) => node.target), failures: nodes.map((node) => node.failureSummary) })));
      expect(violations, `${theme} at ${width}px`).toEqual([]);
    }
    // The open Customize Home dialog is scanned in both themes at the narrow width.
    await page.getByRole('button', { name: 'Customize Home' }).click();
    const dialog = page.getByRole('dialog', { name: 'Customize Home' });
    await expect(dialog).toBeVisible();
    const dialogViolations = await dialog.evaluate(async (el) => (await axe.run(el)).violations.map(({ id, impact, help, nodes }) => ({ id, impact, help, targets: nodes.map((node) => node.target), failures: nodes.map((node) => node.failureSummary) })));
    expect(dialogViolations, `${theme} Customize Home dialog at 320px`).toEqual([]);
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
  });
}

test('empty service results stay unknown rather than displaying zero', async ({ page }) => {
  const empty = (version) => ({
    readiness: 'no-data', version, covered_from: null, covered_to: null, not_published: [], totals: [],
  });
  await routes(page, {
    summary: empty(22),
    paidBody: empty(32),
    committedBody: empty(36),
    openBody: empty(37),
    supplierSpend: { version: 22, not_published: [], groups: [] },
    periods: [],
  });
  await openHome(page);
  const kpis = page.getByRole('region', { name: 'Key figures' });
  await expect(kpis.getByText('No data returned for this selection')).toHaveCount(4);
  await expect(kpis.locator('.home-kpi-value')).toHaveText(['—', '—', '—', '—']);
  await expect(kpis.locator('[data-kpi="paid"] .home-kpi-value')).toHaveText('—');
  for (const id of ['invoiced', 'paid', 'committed', 'open-commitment']) await openDetails(kpiCard(page, id));
  // The dated cards say coverage is unavailable (never a null date range);
  // Open Commitment is date-free instead.
  await expect(kpis.getByText(/Coverage unavailable/)).toHaveCount(3);
  await expect(kpiCard(page, 'invoiced').getByText(/Version 22 · Coverage unavailable · Selected/)).toBeVisible();
  await expect(kpiCard(page, 'paid').getByText(/Version 32 · Coverage unavailable · Selected/)).toBeVisible();
  await expect(kpiCard(page, 'committed').getByText(/Version 36 · Coverage unavailable · Selected/)).toBeVisible();
  await expect(kpiCard(page, 'open-commitment').getByText('Version 37 · No date range applies')).toBeVisible();
  await expect(kpis.getByText(/coverage: null|Coverage null/i)).toHaveCount(0);
  await expect(page.getByText('No supplier class amounts in this scope.')).toBeVisible();
  await expect(page.getByText(/No invoiced totals were returned for this selection\. An empty response does not establish a zero total\./)).toBeVisible();
  await expect(page.getByText('No fiscal-period rows were returned for this scope. Amounts are unknown, not zero.')).toBeVisible();
  await expect(page.getByText('$0')).toHaveCount(0);
});

test('unpublished Paid, Committed and Open Commitment cards show a dash and Not published yet', async ({ page }) => {
  const unpublished = { status: 424, json: { error: { code: 'SourceNotPublished', message: 'Not published' } } };
  await routes(page, { paidBody: unpublished, committedBody: unpublished, openBody: unpublished });
  await openHome(page);
  const kpis = page.getByRole('region', { name: 'Key figures' });
  await expect(kpis.getByText('Not published yet')).toHaveCount(3);
  await expect(kpis.getByRole('button', { name: 'Open Paid report', exact: true })).toBeVisible();
  await expect(kpis.locator('article.home-kpi')).toHaveCount(4);
  const paidCard = kpiCard(page, 'paid');
  await expect(paidCard).toBeVisible();
  await expect(paidCard.getByText('Paid', { exact: true })).toBeVisible();
  await expect(paidCard.locator('.home-kpi-value')).toHaveText('—');
  await expect(paidCard.getByText('Not published yet', { exact: true })).toBeVisible();
  await expect(paidCard).not.toContainText('0');
  const invoicedCard = kpiCard(page, 'invoiced');
  await expect(invoicedCard.locator('.home-kpi-value')).toHaveText('JPY -125.25');
  await openDetails(invoicedCard);
  await expect(kpis.getByText('1200.00 BHD')).toBeVisible();
});

test('partial Invoiced coverage shows selected and published intervals', async ({ page }) => {
  await routes(page, { summary: { ...invoice, readiness: 'partial', covered_from: '2026-03-01', covered_to: '2026-03-31' } });
  await openHome(page, { to: '2026-03-15' });
  const kpis = page.getByRole('region', { name: 'Key figures' });
  const invoicedCard = kpiCard(page, 'invoiced');
  await expect(kpis.getByText('Partial coverage')).toBeVisible();
  await openDetails(invoicedCard);
  await expect(invoicedCard.getByText(/Version 21 · Coverage 2026-03-01 to 2026-03-31 · Selected 2026-01-01 to 2026-03-15/)).toBeVisible();
});

test('wrong-period Invoiced shows no figure for the selected dates', async ({ page }) => {
  await routes(page, {
    summary: { ...invoice, readiness: 'wrong-period', totals: [] },
    supplierSpend: { version: 21, not_published: [], groups: [] },
  });
  await openHome(page);
  const kpis = page.getByRole('region', { name: 'Key figures' });
  await expect(kpis.getByText('No data for the selected dates')).toBeVisible();
  await expect(kpiCard(page, 'invoiced').locator('.home-kpi-value')).toHaveText('—');
  await expect(page.getByText('1200.00')).toHaveCount(0);
});

test('a supplier-class version conflict withholds the invoiced-derived panels only', async ({ page }) => {
  await routes(page, { onSupplier: async () => ({ status: 409, json: { error: { code: 'VersionChanged', message: 'Changed' } } }) });
  await openHome(page);
  await expect(page.getByRole('region', { name: 'Key figures' }).getByRole('alert'))
    .toContainText('Previous values are withheld');
  await expect(page.getByText('1200.00')).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Key figures' })
    .getByRole('button', { name: /Open Paid report: JPY -10\.00$/ })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Spend by supplier class' }).getByRole('alert'))
    .toContainText('previous values are withheld');
});

test('TooManyRows keeps the Invoiced summary and explains how to narrow supplier classes', async ({ page }) => {
  await routes(page, { onSupplier: async () => ({ status: 422, json: { error: { code: 'TooManyRows', message: 'Supplier scope exceeds limit' } } }) });
  await openHome(page);
  const invoicedCard = kpiCard(page, 'invoiced');
  await openDetails(invoicedCard);
  await expect(invoicedCard.getByText(/Version 21 · Coverage 2026-03-01 to 2026-03-31/)).toBeVisible();
  await expect(page.getByRole('region', { name: 'Invoiced by company' })
    .getByRole('region', { name: 'Exact invoiced totals (BHD)' })
    .getByRole('cell', { name: '1200.00', exact: true })).toBeVisible();
  const donut = page.getByRole('region', { name: 'Spend by supplier class' });
  await expect(donut.getByText(/supplier-class breakdown exceeds the service row limit/i)).toBeVisible();
  await expect(donut.getByText(/narrow the supported Invoiced posting-date range and retry/i)).toBeVisible();
  await expect(donut.locator('svg')).toHaveCount(0);
});

test('supplier breakdown 503 preserves the successful Invoiced summary', async ({ page }) => {
  await routes(page, { onSupplier: async () => ({ status: 503, json: { error: { message: 'Temporarily unavailable' } } }) });
  await openHome(page);
  const donut = page.getByRole('region', { name: 'Spend by supplier class' });
  await expect(donut.getByRole('alert')).toContainText('Supplier-class breakdown could not be loaded');
  await expect(donut.getByRole('alert')).toContainText('The Invoiced summary remains available.');
  const kpis = page.getByRole('region', { name: 'Key figures' });
  const invoicedCard = kpiCard(page, 'invoiced');
  await expect(invoicedCard.locator('.home-kpi-value')).toHaveText('JPY -125.25');
  await openDetails(invoicedCard);
  await expect(kpis.getByText('1200.00 BHD')).toBeVisible();
});

test('a published-service error has a retry and does not hide the other cards', async ({ page }) => {
  let calls = 0;
  await routes(page, {
    onPaid: async () => {
      calls += 1;
      return calls === 1
        ? { status: 503, json: { error: { message: 'Temporarily unavailable' } } }
        : paid;
    },
  });
  await openHome(page);
  const kpis = page.getByRole('region', { name: 'Key figures' });
  const error = kpis.getByRole('alert').filter({ hasText: 'Could not be loaded' });
  await expect(error).toBeVisible();
  const invoicedCard = kpiCard(page, 'invoiced');
  await expect(invoicedCard.locator('.home-kpi-value')).toHaveText('JPY -125.25');
  await openDetails(invoicedCard);
  await expect(kpis.getByText('1200.00 BHD')).toBeVisible();
  await error.getByRole('button', { name: 'Refresh report' }).click();
  const paidCard = kpiCard(page, 'paid');
  await expect(paidCard.locator('.home-kpi-value')).toHaveText('JPY -10.00');
  await openDetails(paidCard);
  await expect(kpis.getByText('640.500 BHD')).toBeVisible();
});

test('multi-company and All scopes show why Group EUR is unavailable and never pool currencies', async ({ page }) => {
  const multiInvoice = {
    readiness: 'ready', version: 21, covered_from: '2026-03-01', covered_to: '2026-03-31', not_published: [],
    totals: [
      { company_code: 'S001', basis: 'LOCAL', currency: 'EUR', origin: 'PO', total: '20.22', lines: 3 },
      { company_code: 'S002', basis: 'LOCAL', currency: 'EUR', origin: 'PO', total: '30.00', lines: 4 },
      { company_code: 'S002', basis: 'DOCUMENT', currency: 'USD', origin: 'NON_PO', total: '1234567.895', lines: 2 },
    ],
  };
  await routes(page, { summary: multiInvoice });
  for (const scope of [{ companies: ['S001', 'S002'] }, { all: true }]) {
    await openHome(page, scope);
    const kpis = page.getByRole('region', { name: 'Key figures' });
    // No pooled headline anywhere, and local EUR rows are never relabelled
    // as Group EUR.
    await expect(kpis.getByText('Group EUR not available for this selection')).toHaveCount(4);
    await expect(kpis.locator('.home-kpi-value')).toHaveCount(0);
    const invoicedCard = kpiCard(page, 'invoiced');
    await expect(invoicedCard.locator('.home-kpi-reason'))
      .toHaveText('Group EUR not available for this selection');
    await expect(invoicedCard.getByText('2 currencies returned · posting dates (2026-01-01 to 2026-03-31)')).toBeVisible();
    await expect(kpis.getByText('50.22')).toHaveCount(0);
    await expect(kpis.getByText('1234618.115')).toHaveCount(0);
    await openDetails(invoicedCard);
    await expect(invoicedCard.getByText('20.22 EUR')).toBeVisible();
    await expect(invoicedCard.getByText('30.00 EUR')).toBeVisible();
    await expect(invoicedCard.getByText('1234567.895 USD')).toBeVisible();
    await expect(invoicedCard.getByText(/S001 · Local · PO · 3 lines/)).toBeVisible();
  }
});

test('single-company card falls back to the first returned row with its basis named when no LOCAL row exists', async ({ page }) => {
  await routes(page, {
    summary: {
      ...invoice,
      totals: [
        { company_code: 'S001', basis: 'DOCUMENT', currency: 'BHD', origin: 'PO', total: '1200.00', lines: 2 },
      ],
    },
  });
  await openHome(page);
  const kpis = page.getByRole('region', { name: 'Key figures' });
  const invoicedCard = kpiCard(page, 'invoiced');
  await expect(invoicedCard.locator('.home-kpi-value')).toHaveText('BHD 1.20k');
  await expect(invoicedCard.locator('.home-kpi-value'))
    .toHaveAttribute('title', 'Exact amount as returned: 1200.00 BHD');
  await expect(invoicedCard.getByText('Document subtotal (PO) · BHD · posting dates (2026-01-01 to 2026-03-31)')).toBeVisible();
  await expect(invoicedCard.getByText('Only Document rows were returned; no LOCAL row exists for this selection.')).toBeVisible();
  await openDetails(invoicedCard);
  await expect(invoicedCard.getByText('1200.00 BHD')).toBeVisible();
  await expect(invoicedCard.getByText(/S001 · Document · PO · 2 lines/)).toBeVisible();
  await expect(kpis.locator('.home-kpi-value')).toHaveCount(4);
});

test('Invoiced card lists each returned LOCAL row separately and never sums origins into one company-currency total', async ({ page }) => {
  await routes(page, {
    summary: {
      ...invoice,
      totals: [
        { company_code: 'S001', basis: 'LOCAL', currency: 'JPY', origin: 'PO', total: '100.0000', lines: 2 },
        { company_code: 'S001', basis: 'LOCAL', currency: 'JPY', origin: 'NON_PO', total: '50.0000', lines: 1 },
      ],
    },
  });
  await openHome(page);
  const kpis = page.getByRole('region', { name: 'Key figures' });
  const invoicedCard = kpiCard(page, 'invoiced');
  await expect(kpis.getByRole('button', {
    name: 'Open Invoiced report: JPY 100.00 (PO) · JPY 50.00 (No PO)',
  })).toBeVisible();
  await expect(invoicedCard.locator('.home-kpi-value'))
    .toHaveText('JPY 100.00 (PO) · JPY 50.00 (No PO)');
  await expect(invoicedCard.locator('.home-kpi-value'))
    .toHaveAttribute('title', 'Exact amounts as returned: 100.0000 JPY (PO) · 50.0000 JPY (No PO)');
  await expect(invoicedCard.getByText('Local basis · JPY · posting dates (2026-01-01 to 2026-03-31)')).toBeVisible();
  await expect(invoicedCard.getByText('Each returned LOCAL row is shown separately; currencies and origins are never summed.')).toBeVisible();
  await expect(invoicedCard).not.toContainText('No single returned LOCAL row');
  await expect(invoicedCard).not.toContainText('Company currency');
  await expect(invoicedCard).not.toContainText('150');
  await openDetails(invoicedCard);
  await expect(invoicedCard.getByText('100.0000 JPY')).toBeVisible();
  await expect(invoicedCard.getByText('50.0000 JPY')).toBeVisible();
  await expect(invoicedCard.getByText(/S001 · Local · PO · 2 lines/)).toBeVisible();
  await expect(invoicedCard.getByText(/S001 · Local · No PO · 1 lines/)).toBeVisible();
});

test('compact KPI figures round exact decimal strings half-up without Number coercion', async ({ page }) => {
  await routes(page, {
    summary: {
      ...invoice,
      totals: [
        { company_code: 'S001', basis: 'LOCAL', currency: 'BHD', origin: 'PO', total: '9007199254740993.125000', lines: 2 },
      ],
    },
    paidBody: {
      ...paid,
      totals: [{ company_code: 'S001', basis: 'LOCAL', currency: 'BHD', total: '1.005', lines: 1 }],
    },
    committedBody: {
      ...committed,
      totals: [{ company_code: 'S001', basis: 'LOCAL', currency: 'BHD', total: '-1.005', lines: 1 }],
    },
    openBody: {
      ...openSummary,
      totals: [{ company_code: 'S001', basis: 'LOCAL', currency: 'BHD', total: '-125.2500', lines: 1 }],
    },
  });
  await openHome(page);
  const kpis = page.getByRole('region', { name: 'Key figures' });
  await expect(kpis.locator('.home-kpi-value')).toHaveCount(4);
  await expect(kpiCard(page, 'invoiced').locator('.home-kpi-value')).toHaveText('BHD 9007199254.74m');
  await expect(kpiCard(page, 'paid').locator('.home-kpi-value')).toHaveText('BHD 1.01');
  await expect(kpiCard(page, 'committed').locator('.home-kpi-value')).toHaveText('BHD -1.01');
  await expect(kpiCard(page, 'open-commitment').locator('.home-kpi-value')).toHaveText('BHD -125.25');
  const invoicedCard = kpiCard(page, 'invoiced');
  await expect(invoicedCard.locator('.home-kpi-value'))
    .toHaveAttribute('title', 'Exact amount as returned: 9007199254740993.125000 BHD');
  await openDetails(invoicedCard);
  await expect(invoicedCard.getByText('9007199254740993.125000 BHD')).toBeVisible();
  const paidCard = kpiCard(page, 'paid');
  await openDetails(paidCard);
  await expect(paidCard.getByText('1.005 BHD')).toBeVisible();
});

test('compact KPI figures round once and promote suffixes at exact boundaries', async ({ page }) => {
  let summaryBody = invoice;
  let paidBody = paid;
  let committedBody = committed;
  let openBody = openSummary;
  await routes(page, {
    summary: () => summaryBody,
    onPaid: async () => paidBody,
    committedBody: () => committedBody,
    openBody: () => openBody,
  });
  const localOnly = (base, total) => ({
    ...base,
    totals: [{ company_code: 'S001', basis: 'LOCAL', currency: 'BHD', total, lines: 1 }],
  });
  const rounds = [
    {
      bodies: { summary: '1004.9995', paid: '1234999.995', committed: '999995', open: '999994.995' },
      expected: { invoiced: 'BHD 1.00k', paid: 'BHD 1.23m', committed: 'BHD 1.00m', 'open-commitment': 'BHD 999.99k' },
    },
    {
      bodies: { summary: '999.995', paid: '0', committed: '999999.995', open: '1000000' },
      expected: { invoiced: 'BHD 1.00k', paid: 'BHD 0.00', committed: 'BHD 1.00m', 'open-commitment': 'BHD 1.00m' },
    },
  ];
  for (const round of rounds) {
    summaryBody = localOnly(invoice, round.bodies.summary);
    paidBody = localOnly(paid, round.bodies.paid);
    committedBody = localOnly(committed, round.bodies.committed);
    openBody = localOnly(openSummary, round.bodies.open);
    await openHome(page);
    for (const [id, expected] of Object.entries(round.expected)) {
      await expect(kpiCard(page, id).locator('.home-kpi-value')).toHaveText(expected);
    }
  }
  await expect(kpiCard(page, 'paid').locator('.home-kpi-value'))
    .toHaveAttribute('title', 'Exact amount as returned: 0 BHD');
  await openDetails(kpiCard(page, 'paid'));
  await expect(kpiCard(page, 'paid').getByText('0 BHD')).toBeVisible();
});

test('1440x900 fits four equal KPI cards and the first trend chart without page scrolling', async ({ page }) => {
  await routes(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await openHome(page);
  const kpis = page.getByRole('region', { name: 'Key figures' });
  await expect(kpis.locator('.home-kpi-value').first()).toHaveText('JPY -125.25');
  await settleCards(page);
  const boxes = await kpis.locator('article.home-kpi').evaluateAll((elements) => elements.map((element) => {
    const rect = element.getBoundingClientRect();
    return { x: rect.x, y: rect.y, width: rect.width, height: rect.height, bottom: rect.bottom, right: rect.right };
  }));
  expect(boxes).toHaveLength(4);
  for (const box of boxes) {
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.right).toBeLessThanOrEqual(1440);
    expect(box.y).toBeGreaterThanOrEqual(0);
    expect(box.bottom).toBeLessThanOrEqual(900);
  }
  expect(Math.max(...boxes.map((box) => Math.abs(box.width - boxes[0].width)))).toBeLessThan(1);
  expect(Math.max(...boxes.map((box) => Math.abs(box.height - boxes[0].height)))).toBeLessThan(1);
  expect(Math.max(...boxes.map((box) => Math.abs(box.y - boxes[0].y)))).toBeLessThan(1);
  // Four cards in one row, left to right, with no wrap onto a second row.
  expect(new Set(boxes.map((box) => Math.round(box.y))).size).toBe(1);
  for (let index = 1; index < boxes.length; index += 1) {
    expect(boxes[index].x).toBeGreaterThan(boxes[index - 1].x);
    expect(boxes[index].x).toBeGreaterThanOrEqual(boxes[index - 1].right);
  }

  const trend = page.getByRole('region', { name: 'Invoice trend', exact: true });
  // The trend panel starts inside the 1440x900 viewport, so the start of the
  // trend is visible without scrolling.
  const trendTop = await trend.boundingBox();
  expect(trendTop).not.toBeNull();
  expect(trendTop.y).toBeGreaterThanOrEqual(0);
  expect(trendTop.y).toBeLessThan(900);
  // The moved detailed scope explanation remains in the DOM, closed by default.
  const scopeDetails = page.locator('details.home-scope-details');
  await expect(scopeDetails.locator('summary')).toHaveText('How this page is scoped');
  await expect(scopeDetails.locator('p')).toBeAttached();
  await expect(scopeDetails).toContainText(/Invoiced uses posting dates, Paid uses event month and Committed uses PO document date/);
  await expect(scopeDetails).toContainText(/Each measure has its own version\. There is no shared cross-service snapshot\./);
  expect(await scopeDetails.evaluate((el) => el.open)).toBe(false);
  await trend.getByRole('button', { name: 'BHD', exact: true }).click();
  await trend.getByRole('button', { name: 'S001 · Document · BHD · PO', exact: true }).click();
  await expect(trend.getByRole('heading', { name: 'S001 · Document · BHD · PO' })).toBeVisible();
  const chartBox = await trend.locator('.home-chart-plot').first().boundingBox();
  expect(chartBox).not.toBeNull();
  expect(chartBox.y).toBeGreaterThanOrEqual(0);
  expect(chartBox.y + chartBox.height).toBeLessThanOrEqual(900);
  expect(await page.evaluate(() => globalThis.scrollY)).toBe(0);

  const trendBox = await trend.boundingBox();
  expect(trendBox.y).toBeLessThan(900);
  const supplierBox = await page.getByRole('region', { name: 'Spend by supplier class' }).boundingBox();
  expect(trendBox.x).toBeLessThan(supplierBox.x);
  expect(trendBox.width).toBeGreaterThan(supplierBox.width);

  // 390x844 keeps the whole page within the viewport width, with no page-wide
  // horizontal scrollbar.
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => globalThis.document.documentElement.scrollWidth
    <= globalThis.window.innerWidth)).toBe(true);
});

test('1024px keeps the KPI cards readable in a 2x2 grid and 390px stacks without page overflow', async ({ page }) => {
  await routes(page);
  await page.setViewportSize({ width: 1024, height: 768 });
  await openHome(page);
  const kpis = page.getByRole('region', { name: 'Key figures' });
  await expect(kpis.locator('.home-kpi-value').first()).toHaveText('JPY -125.25');
  await settleCards(page);
  const boxesAt = async () => kpis.locator('article.home-kpi').evaluateAll((elements) => elements.map((element) => {
    const rect = element.getBoundingClientRect();
    return { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
  }));
  const twoByTwo = await boxesAt();
  expect(twoByTwo).toHaveLength(4);
  expect(Math.abs(twoByTwo[0].y - twoByTwo[1].y)).toBeLessThan(1);
  expect(Math.abs(twoByTwo[2].y - twoByTwo[3].y)).toBeLessThan(1);
  expect(twoByTwo[2].y).toBeGreaterThan(twoByTwo[0].y + 10);
  for (const box of twoByTwo) expect(box.width).toBeGreaterThanOrEqual(250);
  const valuesAt1024 = await kpis.locator('article.home-kpi').evaluateAll((elements) => elements.map((element) => {
    const card = element.getBoundingClientRect();
    const value = element.querySelector('.home-kpi-value');
    const rect = value.getBoundingClientRect();
    return {
      text: value.textContent,
      fontSize: Number.parseFloat(globalThis.getComputedStyle(value).fontSize),
      inside: rect.left >= card.left - 0.5 && rect.right <= card.right + 0.5
        && rect.top >= card.top - 0.5 && rect.bottom <= card.bottom + 0.5,
    };
  }));
  expect(valuesAt1024).toHaveLength(4);
  for (const value of valuesAt1024) {
    expect(value.inside, `${value.text} inside its card at 1024px`).toBe(true);
    expect(value.fontSize).toBeGreaterThanOrEqual(18);
  }
  expect(await page.evaluate(() => globalThis.document.documentElement.scrollWidth <= globalThis.window.innerWidth)).toBe(true);

  await page.setViewportSize({ width: 390, height: 844 });
  const stacked = await boxesAt();
  for (let index = 1; index < stacked.length; index += 1) {
    expect(stacked[index].y).toBeGreaterThan(stacked[index - 1].y + 10);
  }
  expect(await page.evaluate(() => globalThis.document.documentElement.scrollWidth <= globalThis.window.innerWidth)).toBe(true);
});

test('KPI cards and area cards navigate to their report and area', async ({ page }) => {
  await routes(page);
  await openHome(page);
  await page.getByRole('region', { name: 'Key figures' })
    .getByRole('button', { name: /Open Invoiced report:/ }).click();
  await expect(page.getByRole('heading', { name: 'Invoiced', exact: true })).toBeVisible();
  await page.goBack();
  await expect(page.getByRole('heading', { name: 'Financial overview', exact: true })).toBeVisible();
  await page.getByRole('region', { name: 'Business areas' })
    .getByRole('button', { name: /^Payables .*Open area overview$/ }).click();
  await expect(page.getByRole('heading', { name: 'Payables', exact: true })).toBeVisible();
});

// Replaces the former "Customise hides a panel" assertion: the layout control
// is now the V3 Customize Home dialog and ordering replaces hiding. The same
// meaning holds - the control is layout only, never touches scope or measures,
// and every change is reversible.
test('Customize Home reorders sections with Save, announces moves, keeps focus and does not refetch', async ({ page }) => {
  await routes(page);
  await openHome(page);
  const kpis = page.getByRole('region', { name: 'Key figures' });
  await expect(kpiCard(page, 'invoiced').locator('.home-kpi-value')).toHaveText('JPY -125.25');
  await expect(kpiCard(page, 'paid').locator('.home-kpi-value')).toHaveText('JPY -10.00');
  await expect(kpiCard(page, 'committed').locator('.home-kpi-value')).toHaveText('JPY 40.00k');
  await expect(kpiCard(page, 'open-commitment').locator('.home-kpi-value')).toHaveText('JPY 123.45');
  const trend = page.getByRole('region', { name: 'Invoice trend', exact: true });
  await expect(trend.getByRole('heading', { name: 'S001 · Local · JPY · PO' })).toBeVisible();
  const donut = page.getByRole('region', { name: 'Spend by supplier class' });
  await expect(donut.getByText('777.123400 BHD')).toBeVisible();

  const sectionOrder = () => page.locator('[data-home-section]')
    .evaluateAll((elements) => elements.map((element) => element.dataset.homeSection));
  expect(await sectionOrder()).toEqual(['figures', 'insights', 'attention', 'areas']);

  // An in-panel filter must survive reordering along with the shell scope.
  await trend.getByRole('button', { name: 'Line', exact: true }).click();
  await expect(trend.getByRole('button', { name: 'Line', exact: true })).toHaveAttribute('aria-pressed', 'true');

  const requests = [];
  page.on('request', (request) => { if (request.url().includes('/odata/v4/')) requests.push(request.url()); });

  const trigger = page.getByRole('button', { name: 'Customize Home' });
  await trigger.click();
  const dialog = page.getByRole('dialog', { name: 'Customize Home' });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('listitem')).toHaveCount(4);
  await expect(dialog.getByText('Saved in this browser only.')).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Move Key figures up' })).toBeDisabled();
  await expect(dialog.getByRole('button', { name: 'Move Business areas down' })).toBeDisabled();

  const status = dialog.getByRole('status');
  await expect(status).toHaveText('Changes apply only after Save layout.');
  await dialog.getByRole('button', { name: 'Move Trends and breakdowns up' }).click();
  await expect(status).toHaveText('Trends and breakdowns is now position 1 of 4');
  // The moved row sits at the top edge now, so its up button is disabled and
  // the other enabled button (down) receives focus.
  await expect(dialog.getByRole('button', { name: 'Move Trends and breakdowns down' })).toBeFocused();
  const draftNames = await dialog.getByRole('listitem')
    .evaluateAll((elements) => elements.map((element) => element.querySelector('.home-order-name').textContent));
  expect(draftNames).toEqual(['1Trends and breakdowns', '2Key figures', '3Needs You', '4Business areas']);
  // Nothing changes on Home until Save layout.
  expect(await sectionOrder()).toEqual(['figures', 'insights', 'attention', 'areas']);

  await dialog.getByRole('button', { name: 'Save layout' }).click();
  await expect(dialog).toBeHidden();
  await expect(trigger).toBeFocused();
  expect(await sectionOrder()).toEqual(['insights', 'figures', 'attention', 'areas']);
  expect(await page.evaluate((key) => JSON.parse(globalThis.localStorage.getItem(key)), ORDER_KEY))
    .toEqual({ version: 1, order: ['insights', 'figures', 'attention', 'areas'] });

  // No measure was refetched and scope and in-panel filter are unchanged.
  expect(requests).toEqual([]);
  await expect(page.getByText('Applied companies: S001.')).toBeVisible();
  await expect(page.getByText(/Selected date range: 2026-01-01 to 2026-03-31\./)).toBeVisible();
  await expect(trend.getByRole('button', { name: 'Line', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(kpis.getByRole('button', { name: /Open Invoiced report: JPY -125\.25$/ })).toBeVisible();

  // The saved order is read back on the next visit in this browser.
  await page.reload();
  await openHome(page);
  expect(await sectionOrder()).toEqual(['insights', 'figures', 'attention', 'areas']);
});

test('Customize Home Cancel, Close, Escape and Reset discard the draft, and corrupt storage falls back', async ({ page }) => {
  await routes(page);
  await openHome(page);
  const sectionOrder = () => page.locator('[data-home-section]')
    .evaluateAll((elements) => elements.map((element) => element.dataset.homeSection));
  const trigger = page.getByRole('button', { name: 'Customize Home' });
  const dialog = page.getByRole('dialog', { name: 'Customize Home' });
  const draftOrder = () => dialog.getByRole('listitem').evaluateAll((elements) => elements
    .map((element) => element.querySelector('.home-order-name').textContent.replace(/^\d/, '')));

  const discard = async (how) => {
    await trigger.click();
    await expect(dialog).toBeVisible();
    await dialog.getByRole('button', { name: 'Move Business areas up' }).click();
    await expect(dialog.getByRole('status')).toHaveText('Business areas is now position 3 of 4');
    // Interior move: the same direction's button is still enabled, so focus stays on it.
    await expect(dialog.getByRole('button', { name: 'Move Business areas up' })).toBeFocused();
    expect(await draftOrder()).toEqual(['Key figures', 'Trends and breakdowns', 'Business areas', 'Needs You']);
    if (how === 'cancel') await dialog.getByRole('button', { name: 'Cancel' }).click();
    else if (how === 'close') await dialog.getByRole('button', { name: 'Close' }).click();
    else await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(trigger).toBeFocused();
    expect(await sectionOrder()).toEqual(['figures', 'insights', 'attention', 'areas']);
    expect(await page.evaluate((key) => globalThis.localStorage.getItem(key), ORDER_KEY)).toBeNull();
  };
  await discard('cancel');
  await discard('close');
  await discard('escape');

  // Reset to default changes only the draft; nothing applies or persists until Save.
  await trigger.click();
  await dialog.getByRole('button', { name: 'Move Business areas up' }).click();
  await dialog.getByRole('button', { name: 'Reset to default' }).click();
  await expect(dialog.getByRole('status')).toHaveText('Default order restored in the draft.');
  expect(await draftOrder()).toEqual(['Key figures', 'Trends and breakdowns', 'Needs You', 'Business areas']);
  expect(await sectionOrder()).toEqual(['figures', 'insights', 'attention', 'areas']);
  expect(await page.evaluate((key) => globalThis.localStorage.getItem(key), ORDER_KEY)).toBeNull();
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toBeHidden();
  await expect(trigger).toBeFocused();

  // Reset then Save restores the default order and clears the saved key.
  await trigger.click();
  await dialog.getByRole('button', { name: 'Move Business areas up' }).click();
  await dialog.getByRole('button', { name: 'Save layout' }).click();
  await expect(trigger).toBeFocused();
  expect(await sectionOrder()).toEqual(['figures', 'insights', 'areas', 'attention']);
  expect(await page.evaluate((key) => JSON.parse(globalThis.localStorage.getItem(key)), ORDER_KEY))
    .toEqual({ version: 1, order: ['figures', 'insights', 'areas', 'attention'] });
  await trigger.click();
  await dialog.getByRole('button', { name: 'Reset to default' }).click();
  await dialog.getByRole('button', { name: 'Save layout' }).click();
  await expect(dialog).toBeHidden();
  await expect(trigger).toBeFocused();
  expect(await sectionOrder()).toEqual(['figures', 'insights', 'attention', 'areas']);
  expect(await page.evaluate((key) => globalThis.localStorage.getItem(key), ORDER_KEY)).toBeNull();

  // Wrong version/shape in storage is ignored by the home-layout fallback.
  await page.evaluate((key) => globalThis.localStorage.setItem(key, '{"version":99,"order":"nope"}'), ORDER_KEY);
  await page.reload();
  await openHome(page);
  expect(await sectionOrder()).toEqual(['figures', 'insights', 'attention', 'areas']);
  await trigger.click();
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: 'Close' }).click();
  await expect(dialog).toBeHidden();
  await expect(trigger).toBeFocused();
});

test('Home invoice trend month point drills into Invoiced Rows with month, company, basis and currency', async ({ page }) => {
  const linesUrls = [];
  await routes(page);
  await page.route(/\/odata\/v4\/invoiced\/Lines\?/, async (route) => {
    linesUrls.push(route.request().url());
    await route.fulfill({ json: { value: [] } });
  });
  await openHome(page);
  const trend = page.getByRole('region', { name: 'Invoice trend', exact: true });
  await trend.getByRole('button', { name: 'BHD', exact: true }).click();
  await trend.getByRole('button', { name: 'S001 · Document · BHD · PO', exact: true }).click();
  await trend.locator('.home-chart-bar[aria-label="Open 2026 / 01 invoices, 80.000 BHD"]').click();
  await expect(page.getByRole('heading', { name: 'Invoiced', exact: true })).toBeVisible();
  await expect.poll(() => page.evaluate(() => decodeURIComponent(globalThis.location.hash)))
    .toBe('#/report/invoiced/rows?slice=month=2026-01;company=S001;basis=DOCUMENT;currency=BHD');
  await expect(page.getByRole('tab', { name: 'Rows' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('.invoiced-month-chip')).toContainText('January 2026');
  await expect.poll(() => linesUrls.length).toBeGreaterThan(0);
  const filtered = linesUrls.map((url) => new URL(url))
    .find((url) => (url.searchParams.get('$filter') ?? '').includes('posting_date'));
  expect(filtered.searchParams.get('companies')).toBe('S001');
  expect(filtered.searchParams.get('$filter'))
    .toBe("posting_date ge 2026-01-01 and posting_date le 2026-01-31 and company_code eq 'S001' and currency_document eq 'BHD'");
});

test('Home invoice trend exact-values table drill equals the point action', async ({ page }) => {
  const linesUrls = [];
  await routes(page);
  await page.route(/\/odata\/v4\/invoiced\/Lines\?/, async (route) => {
    linesUrls.push(route.request().url());
    await route.fulfill({ json: { value: [] } });
  });
  await openHome(page);
  const trend = page.getByRole('region', { name: 'Invoice trend', exact: true });
  await trend.getByRole('button', { name: 'BHD', exact: true }).click();
  await trend.getByRole('button', { name: 'S001 · Document · BHD · PO', exact: true }).click();
  await trend.getByText('View exact chart amounts').click();
  const pointLabel = await trend.locator('.home-chart-bar').first().getAttribute('aria-label');
  const tableAction = trend.locator('.home-chart-table .home-chart-open');
  await expect(tableAction).toHaveCount(1);
  await expect(tableAction).toHaveAttribute('aria-label', pointLabel);
  await tableAction.click();
  await expect.poll(() => page.evaluate(() => decodeURIComponent(globalThis.location.hash)))
    .toBe('#/report/invoiced/rows?slice=month=2026-01;company=S001;basis=DOCUMENT;currency=BHD');
  await expect.poll(() => linesUrls.length).toBeGreaterThan(0);
});

test('Home invoice trend refuses special periods and months outside the posting-date range with a plain reason', async ({ page }) => {
  const linesUrls = [];
  await routes(page);
  await page.route(/\/odata\/v4\/invoiced\/Lines\?/, async (route) => {
    linesUrls.push(route.request().url());
    await route.fulfill({ json: { value: [] } });
  });
  await openHome(page, { from: '2026-02-01', to: '2026-02-28' });
  const trend = page.getByRole('region', { name: 'Invoice trend', exact: true });
  // Period 13 is a special period with no calendar month.
  await trend.getByRole('button', { name: 'BHD', exact: true }).click();
  await trend.locator('.home-chart-bar[aria-label="Open 2025 / 13 invoices, 50.000 BHD"]').click();
  await expect(trend.getByRole('status')).toContainText('special period with no calendar month');
  expect(await page.evaluate(() => globalThis.location.hash)).not.toContain('/report/');
  // January 2026 lies outside the applied February posting-date range.
  await trend.getByRole('button', { name: 'S001 · Document · BHD · PO', exact: true }).click();
  await trend.locator('.home-chart-bar[aria-label="Open 2026 / 01 invoices, 80.000 BHD"]').click();
  await expect(trend.getByRole('status'))
    .toContainText('January 2026 is outside the applied posting-date range 2026-02-01 to 2026-02-28');
  await expect(page.getByRole('heading', { name: 'Financial overview', exact: true })).toBeVisible();
  expect(linesUrls).toEqual([]);
});

test('Invoiced card shows each returned LOCAL currency as its own compact figure without summing', async ({ page }) => {
  await routes(page, {
    summary: {
      ...invoice,
      totals: [
        { company_code: 'S001', basis: 'LOCAL', currency: 'EUR', origin: 'PO', total: '32500000.00', lines: 12 },
        { company_code: 'S001', basis: 'LOCAL', currency: 'DKK', origin: 'PO', total: '1200000.0000', lines: 4 },
        { company_code: 'S001', basis: 'DOCUMENT', currency: 'USD', origin: 'PO', total: '9999999.99', lines: 2 },
      ],
    },
  });
  await openHome(page);
  const invoicedCard = kpiCard(page, 'invoiced');
  await expect(invoicedCard.locator('.home-kpi-value')).toHaveText('EUR 32.50m · DKK 1.20m');
  await expect(invoicedCard.locator('.home-kpi-value'))
    .toHaveAttribute('title', 'Exact amounts as returned: 32500000.00 EUR · 1200000.0000 DKK');
  await expect(invoicedCard.getByText('Local basis · EUR, DKK · posting dates (2026-01-01 to 2026-03-31)')).toBeVisible();
  await expect(invoicedCard).not.toContainText('No single returned LOCAL row');
  await expect(invoicedCard).not.toContainText('33.70m');
  await openDetails(invoicedCard);
  await expect(invoicedCard.getByText('32500000.00 EUR')).toBeVisible();
  await expect(invoicedCard.getByText('1200000.0000 DKK')).toBeVisible();
  await expect(invoicedCard.getByText('9999999.99 USD')).toBeVisible();
});

test('single-company Invoice trend defaults to the company/local series and switches explicitly', async ({ page }) => {
  await routes(page);
  await openHome(page);
  const trend = page.getByRole('region', { name: 'Invoice trend', exact: true });
  await expect(trend.getByRole('heading', { name: 'S001 · Local · JPY · PO' })).toBeVisible();
  await expect(trend.locator('.home-chart-bar[aria-label="Open 2026 / 01 invoices, 300.000 JPY"]')).toBeVisible();
  await expect(trend.getByText(/No LOCAL fiscal-period series/)).toHaveCount(0);
  // The currency chips remain an explicit one-series-at-a-time switch.
  await trend.getByRole('button', { name: 'BHD', exact: true }).click();
  await expect(trend.getByRole('heading', { name: 'S001 · Document · BHD · No PO' })).toBeVisible();
  await expect(trend.locator('.home-chart-bar[aria-label="Open 2026 / 01 invoices, 80.000 BHD"]')).toHaveCount(0);
  await expect(trend.getByRole('heading', { name: 'S001 · Local · JPY · PO' })).toHaveCount(0);
});

test('Invoice trend keeps Document and says why when no LOCAL series was returned', async ({ page }) => {
  await routes(page, { periods: fiscalRows.filter((row) => row.basis !== 'LOCAL') });
  await openHome(page);
  const trend = page.getByRole('region', { name: 'Invoice trend', exact: true });
  await expect(trend.getByRole('heading', { name: 'S001 · Document · BHD · No PO' })).toBeVisible();
  await expect(trend.getByText('No LOCAL fiscal-period series was returned for this company, so the Document series is shown.'))
    .toBeVisible();
});

test('long invoice trend axis labels are compacted while exact values stay in the table and aria labels', async ({ page }) => {
  const longValue = '22008067.690000';
  await routes(page, {
    periods: [
      { version: 7, company_code: 'S001', fiscal_year: '2026', fiscal_period: 1, basis: 'LOCAL', currency: 'EUR', origin: 'PO', total: longValue, lines: 5 },
    ],
  });
  await openHome(page);
  const trend = page.getByRole('region', { name: 'Invoice trend', exact: true });
  await expect(trend.getByRole('heading', { name: 'S001 · Local · EUR · PO' })).toBeVisible();
  const maxTick = trend.locator('.home-chart-tick.max');
  await expect(maxTick).toHaveText('22.01m');
  await expect(maxTick).toHaveAttribute('title', `Exact axis value: ${longValue}`);
  await expect(trend.locator(`.home-chart-bar[aria-label="Open 2026 / 01 invoices, ${longValue} EUR"]`)).toBeVisible();
  await trend.getByText('View exact chart amounts').click();
  await expect(trend.locator('.home-chart-table tbody tr').first().locator('td.home-chart-amount'))
    .toHaveText(longValue);
});

test('Invoiced key figure opens matching Invoiced Rows in one step keeping company, period and currency', async ({ page }) => {
  const linesUrls = [];
  await routes(page);
  await page.route(/\/odata\/v4\/invoiced\/Lines\?/, async (route) => {
    linesUrls.push(route.request().url());
    await route.fulfill({ json: { value: [] } });
  });
  await openHome(page);
  const invoicedCard = kpiCard(page, 'invoiced');
  await expect(invoicedCard.getByRole('button', { name: 'View matching rows', exact: true })).toBeVisible();
  await expect(kpiCard(page, 'paid').getByRole('button', { name: 'View matching rows' })).toHaveCount(0);
  await expect(kpiCard(page, 'committed').getByRole('button', { name: 'View matching rows' })).toHaveCount(0);
  await expect(kpiCard(page, 'open-commitment').getByRole('button', { name: 'View matching rows' })).toHaveCount(0);
  await invoicedCard.getByRole('button', { name: 'View matching rows', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Invoiced', exact: true })).toBeVisible();
  await expect.poll(() => page.evaluate(() => decodeURIComponent(globalThis.location.hash)))
    .toBe('#/report/invoiced/rows?slice=company=S001;basis=LOCAL;currency=JPY;origin=NON_PO');
  await expect(page.getByRole('tab', { name: 'Rows' })).toHaveAttribute('aria-selected', 'true');
  await expect.poll(() => linesUrls.length).toBeGreaterThan(0);
  const filtered = linesUrls.map((url) => new URL(url))
    .find((url) => (url.searchParams.get('$filter') ?? '').includes('posting_date'));
  expect(filtered.searchParams.get('companies')).toBe('S001');
  expect(filtered.searchParams.get('$filter')).toContain('posting_date ge 2026-01-01');
  expect(filtered.searchParams.get('$filter')).toContain('posting_date le 2026-03-31');
});

test('TooManyRows supplier classes offer a one-click supported month narrowing and keep the exact reason', async ({ page }) => {
  const supplierUrls = [];
  await routes(page, {
    onSupplier: async (url) => {
      supplierUrls.push(url.href);
      if (url.href.includes('date_from=2026-03-01')) return supplier;
      return {
        status: 422,
        json: { error: { code: 'TooManyRows', message: 'Narrow the filter: more than 100,000 Invoiced rows' } },
      };
    },
  });
  await openHome(page);
  const donut = page.getByRole('region', { name: 'Spend by supplier class' });
  await expect(donut.getByText(/The supplier-class breakdown exceeds the service row limit: Narrow the filter: more than 100,000 Invoiced rows\./))
    .toBeVisible();
  await expect(donut.getByText(/Narrow the supported Invoiced posting-date range and retry/)).toBeVisible();
  const narrowButton = donut.getByRole('button', { name: 'Narrow supplier classes to March 2026' });
  await expect(narrowButton).toBeVisible();
  await narrowButton.click();
  await expect(donut.getByText(/Supplier classes narrowed to March 2026 \(2026-03-01 to 2026-03-31\)/))
    .toBeVisible();
  await expect(donut.getByText('777.123400 BHD')).toBeVisible();
  const narrowedHref = supplierUrls.find((href) => href.includes('date_from=2026-03-01'));
  expect(narrowedHref).toBeTruthy();
  expect(narrowedHref).toContain('date_to=2026-03-31');
  expect(narrowedHref).toContain("companies='S001'");
  expect(narrowedHref).toContain('expected_version=21');
  expect(narrowedHref).not.toContain('$top');
  // The Invoiced summary still covers the full applied scope, not the narrow month.
  await expect(kpiCard(page, 'invoiced').locator('.home-kpi-value')).toHaveText('JPY -125.25');
  await expect(kpiCard(page, 'invoiced').getByText('Company currency · JPY · posting dates (2026-01-01 to 2026-03-31)'))
    .toBeVisible();
});

test('supplier narrowing with a mid-month end date stays inside the applied range', async ({ page }) => {
  const supplierUrls = [];
  await routes(page, {
    onSupplier: async (url) => {
      supplierUrls.push(url.href);
      if (url.href.includes('date_from=2026-03-01') && url.href.includes('date_to=2026-03-15')) return supplier;
      return {
        status: 422,
        json: { error: { code: 'TooManyRows', message: 'Narrow the filter: more than 100,000 Invoiced rows' } },
      };
    },
  });
  await openHome(page, { from: '2026-01-01', to: '2026-03-15' });
  const donut = page.getByRole('region', { name: 'Spend by supplier class' });
  const narrowButton = donut.getByRole('button', { name: 'Narrow supplier classes to March 2026' });
  await expect(narrowButton).toBeVisible();
  await narrowButton.click();
  await expect(donut.getByText(/Supplier classes narrowed to March 2026 \(2026-03-01 to 2026-03-15\)/))
    .toBeVisible();
  await expect(donut.getByText('777.123400 BHD')).toBeVisible();
  const narrowedHref = supplierUrls.find((href) => href.includes('date_from=2026-03-01'));
  expect(narrowedHref).toBeTruthy();
  expect(narrowedHref).toContain('date_to=2026-03-15');
  expect(narrowedHref).not.toContain('date_to=2026-03-31');
});

test('supplier narrowing offers no month when the trend returned none', async ({ page }) => {
  await routes(page, {
    periods: [],
    onSupplier: async () => ({
      status: 422,
      json: { error: { code: 'TooManyRows', message: 'Narrow the filter: more than 100,000 Invoiced rows' } },
    }),
  });
  await openHome(page, { from: '2026-01-01', to: '2026-03-15' });
  const donut = page.getByRole('region', { name: 'Spend by supplier class' });
  await expect(donut.getByText(/exceeds the service row limit: Narrow the filter: more than 100,000 Invoiced rows/))
    .toBeVisible();
  await expect(donut.getByRole('button', { name: /Narrow supplier classes to/ })).toHaveCount(0);
});

test('Home filter dialog keeps the draft separate, validates dates and shows Group EUR unavailable', async ({ page }) => {
  const record = await routes(page);
  let invoiceRequests = 0;
  page.on('request', (request) => {
    if (request.url().includes('/odata/v4/invoiced/summary(')) invoiceRequests += 1;
  });
  await page.goto('/');
  await expect(page.getByText('Unaudited management information')).toBeVisible();
  const bar = page.getByRole('region', { name: 'Report filters' });
  await expect(bar).toBeVisible();
  await expect(page.locator('.scope-summary')).toHaveCount(0);
  await expect(bar.getByText('Company', { exact: true }).first()).toBeVisible();
  await expect(bar.getByText('Period', { exact: true }).first()).toBeVisible();
  await expect(bar.getByText('Currency', { exact: true }).first()).toBeVisible();
  await expect(bar).toContainText('Not selected');
  await expect(bar.locator('.scope-form')).toHaveCount(0);

  // Edit filters opens the modal dialog; nothing is pre-selected, All
  // companies is explicit and Apply waits for a company or a range.
  const editFilters = bar.getByRole('button', { name: 'Edit filters' });
  await expect(editFilters).toHaveAttribute('aria-expanded', 'false');
  await editFilters.click();
  const dialog = page.getByRole('dialog', { name: 'Dashboard filters' });
  await expect(dialog).toBeVisible();
  await expect(editFilters).toHaveAttribute('aria-expanded', 'true');
  await expect(dialog.getByRole('radio', { name: 'All companies' })).not.toBeChecked();
  await expect(dialog.getByRole('radio', { name: 'Selected companies' })).toBeChecked();
  await expect(dialog.getByRole('checkbox', { name: 'S001' })).not.toBeChecked();
  await expect(dialog.getByLabel('Period')).toHaveValue('All dates');
  // Group EUR is unavailable with a plain reason; Document currency stays in reports.
  await expect(dialog.getByRole('radio', { name: 'Group EUR' })).toBeDisabled();
  await expect(dialog.getByText(/no approved server-side conversion contract/).first()).toBeVisible();
  await expect(dialog.getByRole('radio', { name: 'Document currency' })).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Apply filters' }).click();
  await expect(dialog.getByRole('alert')).toContainText('Choose at least one company');
  await expect(bar).toContainText('Not selected');
  await expect(page.getByText(/Applied companies:/)).toHaveCount(0);
  expect(invoiceRequests).toBe(0);

  // Editing the draft changes neither the applied scope nor the requests.
  await dialog.getByRole('checkbox', { name: 'S001' }).check();
  await dialog.getByLabel('Period').selectOption('Custom');
  await dialog.getByLabel('Posted from').fill('2026-02-01');
  await expect(dialog.getByRole('alert')).toContainText('Enter both From and To dates');
  await dialog.getByLabel('Posted to').fill('2026-01-31');
  await expect(dialog.getByRole('alert')).toContainText('From date must be on or before');
  await dialog.getByRole('button', { name: 'Apply filters' }).click();
  expect(invoiceRequests).toBe(0);
  await expect(page.getByText(/Applied companies:/)).toHaveCount(0);
  await expect(bar).toContainText('Not selected');
  await dialog.getByLabel('Posted from').fill('2026-01-01');
  await dialog.getByLabel('Posted to').fill('2026-03-31');
  await expect(dialog.getByRole('alert')).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Apply filters' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(editFilters).toBeFocused();
  await expect(page.getByText('Applied companies: S001.')).toBeVisible();
  await expect(page.getByText(/Selected date range: 2026-01-01 to 2026-03-31\./)).toBeVisible();
  await expect(bar).toContainText('S001');
  await expect(bar).toContainText('2026-01-01 to 2026-03-31 (inclusive)');
  await expect(bar).toContainText('Company currency');
  await expect.poll(() => invoiceRequests).toBe(1);
  expect(record.invoiceUrl).toContain("companies='S001'");

  // A later draft edit stays unapplied and does not refetch until Apply.
  await expect(editFilters).toHaveAttribute('aria-expanded', 'false');
  await editFilters.click();
  await expect(editFilters).toHaveAttribute('aria-expanded', 'true');
  await dialog.getByLabel('Posted from').fill('2026-02-01');
  await dialog.getByLabel('Posted to').fill('2026-02-28');
  await expect(bar).toContainText('2026-01-01 to 2026-03-31 (inclusive)');
  expect(invoiceRequests).toBe(1);
  await expect(dialog.getByRole('radio', { name: 'Group EUR' })).toBeDisabled();
  await dialog.getByRole('button', { name: 'Close' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(bar.getByLabel('Posted from')).toHaveCount(0);
  await expect(bar).toContainText('2026-01-01 to 2026-03-31 (inclusive)');
  expect(invoiceRequests).toBe(1);
});
