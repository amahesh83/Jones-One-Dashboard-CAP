import { expect, test } from '@playwright/test';

// Company First Home integration acceptance (lane F). Synthetic route-mocked
// fixtures only; no SAP or business data. Proves the real Home -> company ->
// report -> Back journey, the applied summary, chart states, company breakdown,
// formatting, keyboard interaction and responsive no-overflow behaviour.
test.describe.configure({ timeout: 180_000 });

const COMPANIES = [
  { code: 'IE01', name: 'Synthetic Euro Company One', currency: 'EUR' },
  { code: 'AE01', name: 'Synthetic Dirham Company One', currency: 'AED' },
  { code: 'EU02', name: 'Synthetic Euro Company Two', currency: 'EUR' },
  { code: 'EU04', name: 'Synthetic Euro Company Four', currency: 'EUR' },
];

const DEFAULT_TOTALS = {
  invoiced: [
    { company_code: 'IE01', basis: 'LOCAL', currency: 'EUR', origin: 'PO', total: '100.00', lines: 3 },
    { company_code: 'IE01', basis: 'LOCAL', currency: 'EUR', origin: 'NON_PO', total: '60.00', lines: 2 },
    { company_code: 'AE01', basis: 'LOCAL', currency: 'AED', origin: 'PO', total: '200.00', lines: 4 },
    { company_code: 'EU02', basis: 'LOCAL', currency: 'EUR', origin: 'PO', total: '70.00', lines: 1 },
  ],
  paid: [
    { company_code: 'IE01', basis: 'LOCAL', currency: 'EUR', total: '40.000', lines: 1 },
    { company_code: 'AE01', basis: 'LOCAL', currency: 'AED', total: '0.00', lines: 0 },
    { company_code: 'EU02', basis: 'LOCAL', currency: 'EUR', total: '30.00', lines: 1 },
  ],
  committed: [
    { company_code: 'IE01', basis: 'LOCAL', currency: 'EUR', total: '50.00', lines: 1 },
    { company_code: 'AE01', basis: 'LOCAL', currency: 'AED', total: '120.00', lines: 1 },
    { company_code: 'EU02', basis: 'LOCAL', currency: 'EUR', total: '10.00', lines: 1 },
  ],
  open: [
    { company_code: 'IE01', basis: 'LOCAL', currency: 'EUR', total: '10.00', lines: 1 },
    { company_code: 'AE01', basis: 'LOCAL', currency: 'AED', total: '20.00', lines: 1 },
    { company_code: 'EU02', basis: 'LOCAL', currency: 'EUR', total: '5.00', lines: 1 },
  ],
};

const DEFAULT_FISCAL = [
  { version: 7, company_code: 'IE01', fiscal_year: '2026', fiscal_period: 1, basis: 'LOCAL', currency: 'EUR', origin: 'PO', total: '100.00', lines: 3 },
  { version: 7, company_code: 'IE01', fiscal_year: '2026', fiscal_period: 1, basis: 'LOCAL', currency: 'EUR', origin: 'NON_PO', total: '60.00', lines: 2 },
  { version: 7, company_code: 'IE01', fiscal_year: '2026', fiscal_period: 13, basis: 'LOCAL', currency: 'EUR', origin: 'PO', total: '999.00', lines: 99 },
  { version: 7, company_code: 'IE01', fiscal_year: '2026', fiscal_period: 3, basis: 'LOCAL', currency: 'EUR', origin: 'PO', total: '25.00', lines: 1 },
  { version: 7, company_code: 'AE01', fiscal_year: '2026', fiscal_period: 1, basis: 'LOCAL', currency: 'AED', origin: 'PO', total: '200.00', lines: 4 },
  { version: 7, company_code: 'AE01', fiscal_year: '2026', fiscal_period: 2, basis: 'LOCAL', currency: 'AED', origin: 'NON_PO', total: '80.00', lines: 2 },
  { version: 7, company_code: 'EU02', fiscal_year: '2026', fiscal_period: 1, basis: 'LOCAL', currency: 'EUR', origin: 'PO', total: '70.00', lines: 1 },
];

const PO_COMPANIES = [
  { version: 8, company_code: 'IE01', date_from: '2026-01-01', date_to: '2026-03-31', po_headers: 10, po_lines: 20 },
  { version: 8, company_code: 'AE01', date_from: '2026-01-01', date_to: '2026-03-31', po_headers: 5, po_lines: 12 },
];

function invoiceSummary(invoicedTotals = DEFAULT_TOTALS.invoiced, notPublished = ['EU04']) {
  return {
    readiness: 'ready', version: 21, covered_from: '2026-01-01', covered_to: '2026-03-31',
    not_published: notPublished, totals: invoicedTotals,
  };
}

function summaryFor(name, totals, notPublished = ['EU04']) {
  return {
    readiness: 'ready', version: name === 'paid' ? 31 : name === 'committed' ? 33 : 34,
    covered_from: name === 'paid' ? '2026-01' : name === 'open' ? null : '2026-01-01',
    covered_to: name === 'paid' ? '2026-03' : name === 'open' ? null : '2026-03-31',
    not_published: notPublished, totals,
  };
}

async function installRoutes(page, options = {}) {
  const companies = options.companies ?? COMPANIES;
  const invoice = options.invoice ?? invoiceSummary();
  const paid = options.paid ?? summaryFor('paid', DEFAULT_TOTALS.paid, invoice.not_published);
  const committed = options.committed ?? summaryFor('committed', DEFAULT_TOTALS.committed, invoice.not_published);
  const open = options.open ?? summaryFor('open', DEFAULT_TOTALS.open, invoice.not_published);
  const fiscalRows = options.fiscalRows ?? DEFAULT_FISCAL;
  const supplier = options.supplier ?? {
    version: 21, not_published: invoice.not_published,
    groups: [{
      company_code: 'IE01', basis: 'LOCAL', currency: 'EUR', invoiced: '160.00',
      buckets: [{ bucket: 'CREDITOR', amount: '160.00' }],
    }],
  };
  const record = { requests: [] };
  await page.route('**/odata/v4/companies/myCompanies()', async (route) => {
    await route.fulfill({ json: { value: companies } });
  });
  await page.route('**/odata/v4/invoiced/summary**', async (route) => {
    record.requests.push(route.request().url());
    await route.fulfill({ json: invoice });
  });
  await page.route('**/odata/v4/invoiced/supplierSpend**', async (route) => {
    await route.fulfill({ json: supplier });
  });
  await page.route('**/odata/v4/invoiced/Lines**', async (route) => {
    await route.fulfill({ json: { value: [] } });
  });
  await page.route('**/odata/v4/paid/summary**', async (route) => {
    await route.fulfill({ json: paid });
  });
  await page.route('**/odata/v4/committed/summary**', async (route) => {
    await route.fulfill({ json: committed });
  });
  await page.route('**/odata/v4/committed/Lines**', async (route) => {
    await route.fulfill({ json: { value: [] } });
  });
  await page.route('**/odata/v4/open-commitment/summary**', async (route) => {
    await route.fulfill({ json: open });
  });
  await page.route('**/odata/v4/open-commitment/Groups**', async (route) => {
    await route.fulfill({ json: { value: [] } });
  });
  await page.route(/\/odata\/v4\/fiscal-periods\/Periods(?:\?|$)/, async (route) => {
    const url = new URL(route.request().url());
    const codes = url.searchParams.get('companies');
    const skip = Number(url.searchParams.get('$skip') ?? 0);
    const top = Number(url.searchParams.get('$top') ?? 200);
    let selected = fiscalRows;
    if (codes && codes !== 'all') {
      const chosen = new Set(codes.split(','));
      selected = selected.filter((row) => chosen.has(row.company_code));
    }
    await route.fulfill({ json: { value: selected.slice(skip, skip + top) } });
  });
  await page.route(/\/odata\/v4\/po-counts\/Companies(?:\?|$)/, async (route) => {
    await route.fulfill({ json: { value: PO_COMPANIES } });
  });
  await page.route(/\/odata\/v4\/po-counts\/Vendors(?:\?|$)/, async (route) => {
    await route.fulfill({ json: { value: [] } });
  });
  return record;
}

async function openScope(page) {
  const bar = page.getByRole('region', { name: 'Report filters' });
  await expect(bar).toBeVisible();
  await bar.getByRole('button', { name: 'Edit filters' }).click();
  const dialog = page.getByRole('dialog', { name: 'Dashboard filters' });
  await expect(dialog).toBeVisible();
  return dialog;
}

async function openHome(page, { companies = ['IE01'], all = false, from = '2026-01-01', to = '2026-03-31' } = {}) {
  await page.goto('/#/home-classic');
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
  await expect(page.getByRole('heading', { name: 'Home', level: 1 })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Company overview' })).toBeVisible();
}

function appliedScope(page) {
  return page.getByRole('region', { name: 'Applied scope and filters' });
}

function trendPanel(page) {
  return page.getByRole('region', { name: 'Invoice trend', exact: true });
}

function mixPanel(page) {
  return page.getByRole('region', { name: 'Invoice mix' });
}

function breakdown(page) {
  return page.getByRole('region', { name: 'Company breakdown', exact: true });
}

async function waitSettled(page) {
  await expect.poll(async () => page.evaluate(() => {
    const busy = [...globalThis.document.querySelectorAll('[aria-busy="true"]')].length;
    return busy;
  }), { message: 'Home sources settled' }).toBe(0);
}

test('single company starts focused with name/code/ISO and exact amount trend; gaps are kept; line/bars toggle keeps filters', async ({ page }) => {
  await installRoutes(page);
  await page.setViewportSize({ width: 1536, height: 960 });
  await openHome(page, { companies: ['IE01'] });
  await waitSettled(page);
  await expect(appliedScope(page)).toContainText('IE01 · Synthetic Euro Company One');
  await expect(appliedScope(page)).toContainText('Company currency · EUR');
  await expect(appliedScope(page)).toContainText('1 of 1 company reporting · Invoiced · 1 currency');
  await expect(appliedScope(page)).toContainText('Group EUR is not shown on this page');
  await expect(appliedScope(page)).not.toContainText('Group EUR unavailable');

  const amountButton = page.getByRole('group', { name: 'Trend measure' }).getByRole('button', { name: 'Amount' });
  await expect(amountButton).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.home-cf-scoping')).toHaveText('Scoping chart to IE01 · EUR');
  await expect(trendPanel(page)).toContainText('Synthetic Euro Company One');
  await expect(trendPanel(page)).toContainText('EUR');
  await expect(trendPanel(page)).toContainText('EUR 160.00');
  // Jan and Mar are returned; February is a gap, not a fabricated zero point.
  await expect(trendPanel(page).getByRole('button', { name: /Jan 2026/ })).toBeVisible();
  await expect(trendPanel(page).getByRole('button', { name: /Mar 2026/ })).toBeVisible();
  await expect(trendPanel(page).getByRole('button', { name: /Feb 2026/ })).toHaveCount(0);
  await expect(trendPanel(page)).toContainText('Invoiced amount by month');

  await trendPanel(page).getByText('View exact chart data').click();
  const exactTable = trendPanel(page).getByRole('table');
  await expect(exactTable).toContainText('Feb 2026');
  await expect(exactTable).toContainText('No data (gap)');
  await expect(exactTable).toContainText('EUR 160.00');
  await expect(exactTable).toContainText('EUR 25.00');

  const filtersBefore = await appliedScope(page).innerText();
  await trendPanel(page).getByRole('button', { name: 'Bars' }).click();
  await expect(trendPanel(page).getByRole('button', { name: 'Bars' })).toHaveAttribute('aria-pressed', 'true');
  await expect(trendPanel(page).getByRole('button', { name: /Jan 2026/ })).toBeVisible();
  expect(await appliedScope(page).innerText()).toBe(filtersBefore);
  await trendPanel(page).getByRole('button', { name: 'Line' }).click();
  await expect(trendPanel(page).getByRole('button', { name: 'Line' })).toHaveAttribute('aria-pressed', 'true');

  // Composition ring from authorised counts with denominator labelled.
  await expect(mixPanel(page)).toContainText('PO linked');
  await expect(mixPanel(page)).toContainText('No PO');
  await expect(mixPanel(page)).toContainText('Denominator: 5 resolved invoice lines (PO linked + No PO)');
  await expect(mixPanel(page).locator('.cf-ring')).toBeVisible();
  const ringSize = await mixPanel(page).locator('.cf-ring').evaluate((element) => {
    const rect = element.getBoundingClientRect();
    return { width: Math.round(rect.width), height: Math.round(rect.height) };
  });
  expect(ringSize).toEqual({ width: 142, height: 142 });
});

test('single period renders one dot with its exact value and no invented months', async ({ page }) => {
  await installRoutes(page, {
    fiscalRows: [
      { version: 7, company_code: 'IE01', fiscal_year: '2026', fiscal_period: 2, basis: 'LOCAL', currency: 'EUR', origin: 'PO', total: '4307094.84', lines: 1 },
    ],
  });
  await page.setViewportSize({ width: 1440, height: 900 });
  await openHome(page, { companies: ['IE01'], from: '2026-01-01', to: '2026-03-31' });
  await waitSettled(page);
  const points = trendPanel(page).locator('[data-cf-point]');
  await expect(points).toHaveCount(1);
  await expect(trendPanel(page)).toContainText('Single period · Feb 2026 · EUR 4,307,094.84');
  await expect(points.first()).toHaveAttribute('aria-label', /Feb 2026: EUR 4,307,094\.84/);
  await expect(trendPanel(page).getByRole('button', { name: /Jan 2026/ })).toHaveCount(0);
});

test('mixed selection starts with counts; Amount mode requires a specific company and Use only this company applies scope', async ({ page }) => {
  await installRoutes(page);
  await openHome(page, { companies: ['IE01', 'AE01'] });
  await waitSettled(page);
  await expect(appliedScope(page)).toContainText('2 companies selected · IE01, AE01');
  await expect(appliedScope(page)).toContainText('Company currencies · 2 currencies kept separate');
  await expect(appliedScope(page)).toContainText('2 of 2 companies reporting · Invoiced · 2 currencies');
  const measureGroup = page.getByRole('group', { name: 'Trend measure' });
  await expect(measureGroup.getByRole('button', { name: 'Line count' })).toHaveAttribute('aria-pressed', 'true');
  await expect(trendPanel(page)).toContainText('Monthly invoice line count');
  await expect(trendPanel(page)).toContainText('12'); // 5 IE01 Jan + 4 AE01 Jan + 2 AE01 Feb + 1 IE01 Mar
  await expect(trendPanel(page).getByRole('button', { name: /Jan 2026: 9/ })).toBeVisible();
  await expect(trendPanel(page).getByRole('button', { name: /Feb 2026: 2/ })).toBeVisible();
  await expect(trendPanel(page).getByRole('button', { name: /Mar 2026: 1/ })).toBeVisible();

  await measureGroup.getByRole('button', { name: 'Amount' }).click();
  await expect(measureGroup.getByRole('button', { name: 'Amount' })).toHaveAttribute('aria-pressed', 'true');
  // No silent focus of the first company for a monetary chart.
  await expect(page.getByRole('combobox', { name: 'Chart company' })).toHaveValue('');
  await expect(trendPanel(page)).toContainText('Select a company to scope the amount chart');
  await expect(page.locator('.home-cf-scoping')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Use only this company' })).toHaveCount(0);

  await page.getByRole('combobox', { name: 'Chart company' }).selectOption('IE01');
  await expect(page.getByText('Scoping chart to IE01 · EUR')).toBeVisible();
  await expect(trendPanel(page).getByRole('button', { name: /Jan 2026: EUR 160\.00/ })).toBeVisible();
  // Overall selection stays visible while focus changes only the chart.
  await expect(appliedScope(page)).toContainText('2 companies selected · IE01, AE01');
  await expect(breakdown(page)).toContainText('Synthetic Euro Company One');
  await expect(breakdown(page)).toContainText('Synthetic Dirham Company One');

  await page.getByRole('button', { name: 'Use only this company' }).click();
  await expect(appliedScope(page)).toContainText('IE01 · Synthetic Euro Company One');
  await expect(appliedScope(page)).not.toContainText('2 companies selected');
  await expect(trendPanel(page)).toContainText('Synthetic Euro Company One');
  await expect(page.getByRole('combobox', { name: 'Chart company' })).toHaveCount(0);
});

test('company breakdown expands with keyboard, shows source truth/actions and restores Back context including focus, search, sort, point and scroll', async ({ page }) => {
  await installRoutes(page);
  await page.setViewportSize({ width: 1440, height: 700 });
  await openHome(page, { companies: ['IE01', 'EU02'] });
  await waitSettled(page);

  // Stable default order by permitted name; never a "Complete" coverage label.
  const rows = breakdown(page).locator('tbody tr.cf-co');
  await expect(rows).toHaveCount(2);
  expect((await rows.allInnerTexts()).join('|')).toContain('Synthetic Euro Company One');
  await expect(breakdown(page)).not.toContainText('Complete');
  await expect(breakdown(page)).toContainText('4 of 4 measures published');

  // Keyboard Enter/Space toggles a real button with stable ids.
  const toggleIE = page.locator('#home-cf-row-IE01');
  await expect(toggleIE).toHaveAttribute('aria-expanded', 'false');
  await toggleIE.focus();
  await page.keyboard.press('Enter');
  await expect(toggleIE).toHaveAttribute('aria-expanded', 'true');
  await expect(toggleIE).toHaveAttribute('aria-controls', 'home-cf-detail-IE01');
  const detail = page.locator('#home-cf-detail-IE01');
  await expect(detail).toBeVisible();
  await expect(detail).toContainText('Synthetic Euro Company One');
  await expect(detail).toContainText('Effective periods and source status');
  await expect(detail).toContainText('Invoiced: Published');
  await expect(detail).toContainText('Invoiced · PO linked');
  await expect(detail).toContainText('EUR 100.00');
  await expect(detail).toContainText('Invoiced · No PO');
  await expect(detail).toContainText('EUR 60.00');
  await expect(detail.getByRole('button', { name: /Focus chart on IE01/ })).toBeVisible();
  await expect(detail.getByRole('link', { name: /View report \(Invoiced\) for IE01/ })).toBeVisible();
  await expect(detail.getByRole('link', { name: /Committed report \(applied scope\)/ })).toBeVisible();
  await expect(detail.getByRole('link', { name: /Open commitment report \(applied scope\)/ })).toBeVisible();
  await expect(detail.getByRole('region', { name: /Invoice trend for IE01/ })).toBeVisible();

  // Expand all / Collapse all acts on visible matching rows with explicit count.
  const toggleAll = breakdown(page).getByRole('button', { name: /all 2 visible companies/i });
  await expect(toggleAll).toHaveText(/Expand all \(2\)/);
  await toggleAll.click();
  await expect(page.locator('#home-cf-row-EU02')).toHaveAttribute('aria-expanded', 'true');
  await expect(breakdown(page).getByRole('button', { name: /all 2 visible companies/i })).toHaveText(/Collapse all \(2\)/);

  // Local search filters by ISO/name/code without changing global KPIs or expansions.
  const trendBefore = await trendPanel(page).innerText();
  const mixBefore = await mixPanel(page).innerText();
  const search = breakdown(page).getByRole('searchbox', { name: 'Find company' });
  await search.fill('EUR');
  await expect(rows).toHaveCount(2);
  await search.fill('EU02');
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText('EU02');
  await expect.poll(() => trendPanel(page).innerText()).toBe(trendBefore);
  await expect.poll(() => mixPanel(page).innerText()).toBe(mixBefore);
  await search.fill('');
  await expect(rows).toHaveCount(2);
  await expect(toggleIE).toHaveAttribute('aria-expanded', 'true');
  await expect(page.locator('#home-cf-row-EU02')).toHaveAttribute('aria-expanded', 'true');

  // Sort by exact Invoiced descending (same ISO EUR), then search local and drill.
  const invoicedSort = breakdown(page).getByRole('button', { name: /Sort by Invoiced/ });
  await invoicedSort.click();
  await invoicedSort.click();
  await expect(breakdown(page).locator('thead th').filter({ hasText: 'Invoiced' })).toHaveAttribute('aria-sort', 'descending');

  // Select a month point (opens the month dialog), close it, keep the selection.
  const janPoint = trendPanel(page).getByRole('button', { name: /Jan 2026/ });
  await janPoint.click();
  const monthDialog = page.getByRole('dialog');
  await expect(monthDialog).toContainText('Jan 2026 · Invoice lines');
  await expect(monthDialog.getByRole('link', { name: 'Open Invoiced rows' })).toHaveAttribute('href', /month%3D2026-01/);
  await page.keyboard.press('Escape');
  await expect(monthDialog).toHaveCount(0);
  await expect(trendPanel(page).getByRole('button', { name: /Jan 2026/ })).toHaveAttribute('aria-pressed', 'true');

  await search.fill('IE01');
  await expect(rows).toHaveCount(1);
  const reportLink = page.locator('[data-home-company-report="IE01"]');
  await expect(reportLink).toBeVisible();
  await reportLink.scrollIntoViewIfNeeded();
  const savedScroll = await page.evaluate(() => globalThis.scrollY);
  expect(savedScroll).toBeGreaterThan(0);
  await reportLink.click();

  // Real Invoiced report route with company slice only; no names/values in URL.
  await expect(page.getByRole('heading', { name: 'Invoiced', exact: true, level: 1 })).toBeVisible();
  const hash = decodeURIComponent(await page.evaluate(() => globalThis.location.hash));
  expect(hash).toContain('#/report/invoiced');
  expect(hash).toContain('company=IE01');
  expect(hash).not.toContain('Synthetic');
  expect(hash).not.toContain('160');

  // Back restores applied scope, page, expansion, search, sort, selected point, focus and scroll.
  await page.goBack();
  await expect(page.getByRole('region', { name: 'Company overview' })).toBeVisible();
  await waitSettled(page);
  await expect(appliedScope(page)).toContainText('2 companies selected · IE01, EU02');
  await expect(appliedScope(page)).toContainText('1 Jan 2026 to 31 Mar 2026');
  await expect(page.locator('#home-cf-row-IE01')).toHaveAttribute('aria-expanded', 'true');
  await expect(page.getByRole('searchbox', { name: 'Find company' })).toHaveValue('IE01');
  await expect(trendPanel(page).getByRole('button', { name: /Jan 2026/ })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('[data-home-company-report="IE01"]')).toBeFocused();
  await expect.poll(() => page.evaluate(() => globalThis.scrollY), { timeout: 5000 })
    .toBeGreaterThanOrEqual(Math.max(0, savedScroll - 30));
  await page.getByRole('searchbox', { name: 'Find company' }).fill('');
  await expect(page.locator('#home-cf-row-EU02')).toHaveAttribute('aria-expanded', 'true');
  const sortedNames = await breakdown(page).locator('tbody tr.cf-co').allInnerTexts();
  expect(sortedNames[0]).toContain('Synthetic Euro Company One');
  expect(sortedNames[1]).toContain('Synthetic Euro Company Two');
  await expect(breakdown(page).locator('thead th').filter({ hasText: 'Invoiced' })).toHaveAttribute('aria-sort', 'descending');
});

test('expanded company drills to Committed and Open Commitment and Back restores the Home context', async ({ page }) => {
  await installRoutes(page);
  await openHome(page, { companies: ['IE01', 'AE01'] });
  await waitSettled(page);
  const toggleAE = page.locator('#home-cf-row-AE01');
  await toggleAE.click();
  await expect(toggleAE).toHaveAttribute('aria-expanded', 'true');
  const committedLink = page.getByRole('link', { name: /Committed report \(applied scope\)/ });
  await expect(committedLink).toHaveText(/applied scope/);
  await committedLink.click();
  await expect(page.getByRole('heading', { name: 'Committed', exact: true, level: 1 })).toBeVisible();
  expect(await page.evaluate(() => globalThis.location.hash)).toContain('#/report/committed');
  await page.goBack();
  await expect(page.getByRole('region', { name: 'Company overview' })).toBeVisible();
  await waitSettled(page);
  await expect(page.locator('#home-cf-row-AE01')).toHaveAttribute('aria-expanded', 'true');
  await expect(appliedScope(page)).toContainText('2 companies selected · IE01, AE01');

  const openLink = page.getByRole('link', { name: /Open commitment report \(applied scope\)/ });
  await expect(openLink).toHaveText(/applied scope/);
  await openLink.click();
  await expect(page.getByRole('heading', { name: 'Open Commitment', exact: true, level: 1 })).toBeVisible();
  expect(await page.evaluate(() => globalThis.location.hash)).toContain('#/report/open-commitment');
  await page.goBack();
  await expect(page.getByRole('region', { name: 'Company overview' })).toBeVisible();
  await waitSettled(page);
  await expect(page.locator('#home-cf-row-AE01')).toHaveAttribute('aria-expanded', 'true');
  await expect(page.locator('#home-cf-row-AE01')).toBeFocused();
});

test('missing, zero and unpublished values stay distinct; unresolved invoice origins stay outside the ring', async ({ page }) => {
  const invoiced = invoiceSummary([
    ...DEFAULT_TOTALS.invoiced,
    { company_code: 'IE01', basis: 'LOCAL', currency: 'EUR', origin: 'UNKNOWN', total: '1.00', lines: 1 },
  ]);
  await installRoutes(page, { invoice: invoiced });
  await openHome(page, { companies: ['IE01', 'AE01', 'EU04'] });
  await waitSettled(page);
  await expect(appliedScope(page)).toContainText('2 of 3 companies reporting · Invoiced · 2 currencies');
  await expect(appliedScope(page)).toContainText('1 company is missing published Invoiced data');
  await expect(mixPanel(page)).toContainText('Unresolved origin: 1');
  await expect(mixPanel(page)).toContainText('Denominator: 9 resolved invoice lines (PO linked + No PO); 1 unresolved excluded');
  await expect(mixPanel(page).locator('.cf-ring')).toBeVisible();

  const rows = breakdown(page).locator('tbody tr.cf-co');
  await expect(rows).toHaveCount(3);
  const euRow = breakdown(page).locator('tbody tr.cf-co').filter({ hasText: 'EU04' });
  await expect(euRow).toContainText('Not published');
  await expect(euRow).not.toContainText('0.00');

  // Published zero is a real formatted zero, not a dash or "Not published".
  const aeZero = breakdown(page).locator('tbody tr.cf-co').filter({ hasText: 'AE01' });
  await expect(aeZero).toContainText('0.00');
  await expect(aeZero).not.toContainText('Not published');
});

test('a company with missing or unavailable measures shows explicit per-measure states and never Complete', async ({ page }) => {
  await installRoutes(page, {
    paid: {
      readiness: 'ready', version: 31, covered_from: '2026-01', covered_to: '2026-03',
      not_published: ['AE01', 'EU04'], totals: DEFAULT_TOTALS.paid.filter((row) => row.company_code !== 'AE01'),
    },
  });
  await openHome(page, { companies: ['IE01', 'AE01'] });
  await waitSettled(page);
  const aeRow = breakdown(page).getByRole('row', { name: /AE01 Synthetic Dirham/ });
  await expect(aeRow).toContainText('Not published');
  await expect(aeRow).toContainText('3 of 4 measures · Missing Paid');
  await expect(breakdown(page)).not.toContainText('Complete');
  const aeToggle = page.locator('#home-cf-row-AE01');
  await aeToggle.click();
  const detail = page.locator('#home-cf-detail-AE01');
  await expect(detail).toContainText('Paid: Not published');
  await expect(detail).toContainText('Invoiced: Published');
});

test('expanded company shows a long permitted name in full and honours exact shared formatting', async ({ page }) => {
  const companies = [
    { code: 'IE01', name: 'Synthetic Euro Company With A Very Long Permitted Name For Expansion', currency: 'EUR' },
  ];
  await installRoutes(page, {
    companies,
    committed: summaryFor('committed', [
      { company_code: 'IE01', basis: 'LOCAL', currency: 'EUR', total: '-155245.80', lines: 1 },
    ], []),
    invoice: invoiceSummary([
      { company_code: 'IE01', basis: 'LOCAL', currency: 'EUR', origin: 'PO', total: '9007199254740993.01', lines: 1 },
    ], []),
    fiscalRows: [
      { version: 7, company_code: 'IE01', fiscal_year: '2026', fiscal_period: 1, basis: 'LOCAL', currency: 'EUR', origin: 'PO', total: '9007199254740993.01', lines: 1 },
    ],
  });
  await page.setViewportSize({ width: 320, height: 844 });
  await openHome(page, { companies: ['IE01'] });
  await waitSettled(page);
  const row = breakdown(page).locator('tbody tr.cf-co');
  await expect(row).toContainText('9,007,199,254,740,993.01');
  await expect(row).toContainText('(155,245.80)');
  await expect(row.locator('span[title="EUR -155245.80"]')).toBeVisible();
  await expect(row.locator('span[title="EUR 9007199254740993.01"]')).toBeVisible();
  await expect(page.locator('#home-cf-detail-IE01')).toContainText('Synthetic Euro Company With A Very Long Permitted Name For Expansion');
  expect(await page.evaluate(() => globalThis.document.documentElement.scrollWidth <= globalThis.innerWidth + 1)).toBe(true);
});

test('Home primary has no page overflow at 320, 390, 768, 1024 and 1440', async ({ page }) => {
  await installRoutes(page);
  await openHome(page, { companies: ['IE01', 'AE01'] });
  await waitSettled(page);
  for (const viewport of [
    { width: 320, height: 844 }, { width: 390, height: 844 }, { width: 768, height: 900 },
    { width: 1024, height: 768 }, { width: 1440, height: 900 },
  ]) {
    await page.setViewportSize(viewport);
    await expect.poll(async () => page.evaluate(() => (
      globalThis.document.documentElement.scrollWidth - globalThis.document.documentElement.clientWidth
    )), `${viewport.width}px page overflow`, { timeout: 10_000 }).toBeLessThanOrEqual(1);
    const panelWidths = await page.locator('.home-cf .cf-panel').evaluateAll((elements) => elements.map((element) => {
      const rect = element.getBoundingClientRect();
      return { left: rect.left, right: rect.right };
    }));
    for (const box of panelWidths) {
      expect(box.left).toBeGreaterThanOrEqual(-1);
      expect(box.right).toBeLessThanOrEqual(viewport.width + 1);
    }
  }
});

test('focus chart from a row changes only the chart and can apply the company scope explicitly', async ({ page }) => {
  await installRoutes(page);
  await openHome(page, { companies: ['IE01', 'AE01'] });
  await waitSettled(page);
  await page.locator('#home-cf-row-AE01').click();
  const detail = page.locator('#home-cf-detail-AE01');
  await detail.getByRole('button', { name: /Focus chart on AE01/ }).click();
  await expect(appliedScope(page)).toContainText('2 companies selected · IE01, AE01');
  await expect(page.getByText('Scoping chart to AE01 · AED')).toBeVisible();
  await expect(trendPanel(page)).toContainText('AE01 · focused within 2 selected companies · AED');
  await expect(trendPanel(page).getByRole('button', { name: /Jan 2026: AED 200\.00/ })).toBeVisible();
  await expect(page.locator('tr.cf-co.cf-focused')).toContainText('AE01');
  await page.getByRole('button', { name: 'Use only this company' }).click();
  await expect(appliedScope(page)).toContainText('AE01 · Synthetic Dirham Company One');
  await expect(page.getByRole('combobox', { name: 'Chart company' })).toHaveCount(0);
});
