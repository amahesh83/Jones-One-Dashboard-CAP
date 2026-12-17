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

async function serve(route, body) {
  await route.fulfill(body?.status
    ? { status: body.status, contentType: 'application/json', body: JSON.stringify(body.json) }
    : { json: body });
}

async function routes(page, {
  summary = invoice, paidBody = paid, committedBody = committed, openBody = openSummary,
  supplierSpend = supplier, periods = fiscalRows, onSupplier, onPaid, record = {},
} = {}) {
  await page.route('**/odata/v4/invoiced/summary**', async (route) => {
    record.invoiceUrl = route.request().url();
    await serve(route, summary);
  });
  await page.route('**/odata/v4/paid/summary**', async (route) => {
    record.paidUrl = route.request().url();
    await serve(route, onPaid ? await onPaid() : paidBody);
  });
  await page.route('**/odata/v4/committed/summary**', async (route) => {
    record.committedUrl = route.request().url();
    await serve(route, committedBody);
  });
  await page.route('**/odata/v4/open-commitment/summary**', async (route) => {
    record.openUrl = route.request().url();
    await serve(route, openBody);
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

// Mirrors the former today-overview scope flow. UI-4's scope popover kept
// the labels (checkbox / Posted from / Posted to / Show) but the form is
// closed until the top-bar scope button opens it, so open the popover
// first. Applying the scope stays on #/home (Home renders the scoped view
// itself; the shell does not auto-nav away from home/area/needs), so the
// Financial overview stays mounted.
async function openScope(page) {
  const scopeButton = page.locator('.scope-summary');
  const scopePopover = page.getByRole('dialog', { name: 'Report scope' });
  await scopeButton.click();
  await expect(scopePopover).toBeVisible();
  await expect(scopePopover.locator('.scope-form')).toHaveCount(1);
}


async function openHome(page, { to = '2026-03-31' } = {}) {
  await page.goto('/');
  await expect(page.getByText('Unaudited management information')).toBeVisible();
  await openScope(page);
  await page.getByRole('checkbox', { name: 'S001' }).check();
  await page.getByLabel('Posted from').fill('2026-01-01');
  await page.getByLabel('Posted to').fill(to);
  await page.getByRole('button', { name: 'Show' }).click();
  await expect(page.getByRole('region', { name: 'Financial overview' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Financial overview', exact: true })).toHaveCount(1);
}

for (const theme of ['light', 'dark']) {
  test(`Home shows scoped exact service values first and remains accessible in ${theme} theme`, async ({ page }) => {
    const record = await routes(page);
    await page.setViewportSize({ width: 390, height: 844 });
    await openHome(page);
    if (theme === 'dark') await page.getByRole('button', { name: 'Switch to dark theme' }).click();

    await expect(page.getByText('Applied companies: S001.')).toBeVisible();
    await expect(page.getByText(/Invoiced, Paid and Committed use the selected posting dates \(2026-01-01 to 2026-03-31\)/)).toBeVisible();
    await expect(page.getByText(/Each measure has its own version\. There is no shared cross-service snapshot\./)).toBeVisible();

    // KPI cards are the first panel, with the exact returned strings verbatim.
    const kpis = page.getByRole('region', { name: 'Key figures' });
    await expect(kpis.getByRole('button', { name: /Open Invoiced report: 1200\.00 BHD/ })).toBeVisible();
    await expect(kpis.getByRole('button', { name: /Open Paid report: 640\.500 BHD/ })).toBeVisible();
    await expect(kpis.getByRole('button', { name: /Open Committed report: 2100\.000000 BHD/ })).toBeVisible();
    await expect(kpis.getByRole('button', { name: /Open Open commitment report: 9007199254740993\.125000 BHD/ })).toBeVisible();
    await expect(kpis.getByText('1200.00 BHD')).toBeVisible();
    await expect(kpis.getByText('-125.2500 JPY')).toBeVisible();
    await expect(kpis.getByText(/Version 21 · Coverage 2026-03-01 to 2026-03-31 · Selected 2026-01-01 to 2026-03-31/)).toBeVisible();
    await expect(kpis.getByText(/Version 34 · No date range applies/)).toBeVisible();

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

    // Invoice trend: monthly periods only (no Quarter control), bars are
    // keyboard buttons, the exact rows are in the table below.
    const trend = page.getByRole('region', { name: 'Invoice trend' });
    await expect(trend.getByText('Fiscal periods version 7')).toBeVisible();
    await expect(trend.getByRole('button', { name: /Quarter/ })).toHaveCount(0);
    await expect(trend.getByRole('heading', { name: 'S001 · Document · BHD · PO' })).toBeVisible();
    await expect(trend.getByText('2026 / 02')).toBeVisible();
    await expect(trend.getByText('No row returned · unknown')).toBeVisible();
    await expect(trend.getByRole('button', { name: /2026 \/ 01 80\.000 BHD\. Open the Fiscal Trend report/ })).toBeVisible();
    const trendTable = trend.getByRole('region', { name: 'Exact invoice trend rows' });
    await expect(trendTable.getByRole('row', { name: 'S001 2026 1 DOCUMENT BHD PO 80.000 2' })).toBeVisible();
    await trend.getByRole('button', { name: 'Line', exact: true }).click();
    await expect(trend.getByRole('button', { name: /80\.000 BHD/ })).toBeVisible();
    await trend.getByRole('button', { name: 'Bars', exact: true }).click();
    await expect(trend.getByRole('button', { name: /80\.000 BHD/ })).toBeVisible();

    // Business areas use the five plan section 3.1 names; Needs you is absent.
    const areas = page.getByRole('region', { name: 'Business areas' });
    for (const name of ['Procurement', 'Payables', 'Projects & subcontracts', 'Suppliers', 'Group finance']) {
      await expect(areas.getByRole('button', { name: new RegExp(`^${name} .*Open area overview$`) })).toBeVisible();
    }
    await expect(page.getByRole('region', { name: 'Needs you' })).toHaveCount(0);

    // Customise hides a panel (layout only) and shows it again. The checkboxes
    // live in the closed Customise <details>, so open it first.
    await page.locator('.home-customise summary').click();
    const customise = page.getByLabel('Show Invoice trend');
    await customise.uncheck();
    await expect(page.getByRole('region', { name: 'Invoice trend' })).toHaveCount(0);
    await customise.check();
    await expect(page.getByRole('region', { name: 'Invoice trend', exact: true })).toBeVisible();

    await page.addScriptTag({ content: axe.source });
    const home = page.getByRole('region', { name: 'Financial overview' });
    for (const width of [390, 320]) {
      await page.setViewportSize({ width, height: 844 });
      expect(await home.evaluate((el) => el.scrollWidth)).toBeLessThanOrEqual(await home.evaluate((el) => el.clientWidth));
      for (const name of ['Exact invoiced totals (BHD)', 'Exact invoice trend rows']) {
        const table = home.getByRole('region', { name });
        await table.evaluate((el) => { el.scrollLeft = 0; });
        await table.focus();
        await table.press('ArrowRight');
        expect(await table.evaluate((el) => el.scrollLeft)).toBeGreaterThan(0);
      }
      const violations = await home.evaluate(async (el) => (await axe.run(el)).violations.map(({ id, impact, help, nodes }) => ({ id, impact, help, targets: nodes.map((node) => node.target), failures: nodes.map((node) => node.failureSummary) })));
      expect(violations, `${theme} at ${width}px`).toEqual([]);
    }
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
  // The dated cards say coverage is unavailable (never a null date range);
  // Open Commitment is date-free instead.
  await expect(kpis.getByText(/Coverage unavailable/)).toHaveCount(3);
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
  await expect(kpis.getByText('1200.00 BHD')).toBeVisible();
});

test('partial Invoiced coverage shows selected and published intervals', async ({ page }) => {
  await routes(page, { summary: { ...invoice, readiness: 'partial', covered_from: '2026-03-01', covered_to: '2026-03-31' } });
  await openHome(page, { to: '2026-03-15' });
  const kpis = page.getByRole('region', { name: 'Key figures' });
  await expect(kpis.getByText(/Version 21 · Coverage 2026-03-01 to 2026-03-31 · Selected 2026-01-01 to 2026-03-15/)).toBeVisible();
  await expect(kpis.getByText('Partial coverage')).toBeVisible();
});

test('wrong-period Invoiced shows no figure for the selected dates', async ({ page }) => {
  await routes(page, {
    summary: { ...invoice, readiness: 'wrong-period', totals: [] },
    supplierSpend: { version: 21, not_published: [], groups: [] },
  });
  await openHome(page);
  const kpis = page.getByRole('region', { name: 'Key figures' });
  await expect(kpis.getByText('No data for the selected dates')).toBeVisible();
  await expect(page.getByText('1200.00')).toHaveCount(0);
});

test('a supplier-class version conflict withholds the invoiced-derived panels only', async ({ page }) => {
  await routes(page, { onSupplier: async () => ({ status: 409, json: { error: { code: 'VersionChanged', message: 'Changed' } } }) });
  await openHome(page);
  await expect(page.getByRole('region', { name: 'Key figures' }).getByRole('alert'))
    .toContainText('Previous values are withheld');
  await expect(page.getByText('1200.00')).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Key figures' })
    .getByRole('button', { name: /Open Paid report: 640\.500 BHD/ })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Spend by supplier class' }).getByRole('alert'))
    .toContainText('previous values are withheld');
});

test('TooManyRows keeps the Invoiced summary and explains how to narrow supplier classes', async ({ page }) => {
  await routes(page, { onSupplier: async () => ({ status: 422, json: { error: { code: 'TooManyRows', message: 'Supplier scope exceeds limit' } } }) });
  await openHome(page);
  const kpis = page.getByRole('region', { name: 'Key figures' });
  await expect(kpis.getByText(/Version 21 · Coverage 2026-03-01 to 2026-03-31/)).toBeVisible();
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
  await expect(page.getByRole('region', { name: 'Key figures' }).getByText('1200.00 BHD')).toBeVisible();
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
  await expect(kpis.getByText('1200.00 BHD')).toBeVisible();
  await error.getByRole('button', { name: 'Refresh report' }).click();
  await expect(kpis.getByText('640.500 BHD')).toBeVisible();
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
