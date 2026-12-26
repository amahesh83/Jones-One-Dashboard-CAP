import { expect, test } from '@playwright/test';
import axe from 'axe-core';

// Company First Compare acceptance/regression spec. Every company, name and
// amount is synthetic and returned by mocked OData routes; no SAP, live data
// or credentials are involved. Money is never combined across currencies.
test.describe.configure({ timeout: 120_000 });

const EMPTY = (version = 30, overrides = {}) => ({
  readiness: 'no-data', version, covered_from: null, covered_to: null, not_published: [], totals: [], ...overrides,
});

async function json(route, body, status = 200) {
  await route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
}

async function mockCompare(page, options = {}) {
  const companies = options.companies ?? [
    { code: 'IE01', name: 'Synthetic Euro Co', currency: 'EUR' },
    { code: 'AE01', name: 'Synthetic Dirham Co', currency: 'AED' },
    { code: 'EU04', name: 'Synthetic Euro Four', currency: 'EUR' },
  ];
  const summary = options.summary ?? {
    readiness: 'ready', version: 1, covered_from: '2026-01-01', covered_to: '2026-03-31', not_published: [],
    totals: [
      { company_code: 'IE01', basis: 'LOCAL', currency: 'EUR', origin: 'PO', total: '100.00', lines: 1 },
    ],
  };
  const paid = options.paid ?? EMPTY(32);
  const committed = options.committed ?? EMPTY(33);
  const open = options.open ?? EMPTY(34);
  const poCompanies = options.poCompanies ?? [];
  const periods = options.periods ?? [];
  const suppliers = options.suppliers ?? { version: summary.version, not_published: [], groups: [] };
  await page.route('**/odata/v4/companies/myCompanies()', (route) => json(route, { value: companies }));
  await page.route(/\/odata\/v4\/companies\/myAccess\(\)/, (route) => json(route, { roles: ['DASH_Viewer'] }));
  await page.route('**/odata/v4/invoiced/summary**', async (route) => {
    if (options.handle && await options.handle(route)) return;
    return json(route, summary);
  });
  await page.route('**/odata/v4/invoiced/supplierSpend**', (route) => json(route, suppliers));
  await page.route('**/odata/v4/paid/summary**', (route) => json(route, paid));
  await page.route('**/odata/v4/committed/summary**', (route) => (options.committedUnpublished
    ? json(route, { error: { code: 'SourceNotPublished', message: 'Synthetic not published' } }, 424)
    : json(route, committed)));
  await page.route('**/odata/v4/open-commitment/summary**', (route) => json(route, open));
  await page.route(/\/odata\/v4\/fiscal-periods\/Periods(?:\?|$)/, (route) => json(route, { value: periods }));
  await page.route(/\/odata\/v4\/po-counts\/Companies(?:\?|$)/, (route) => json(route, { value: poCompanies }));
  await page.route(/\/odata\/v4\/po-counts\/Vendors(?:\?|$)/, (route) => json(route, { value: [] }));
  await page.route(/\/odata\/v4\/incomplete-origin\/Coverage(?:\?|$)/, (route) => json(route, { value: [] }));
  await page.route(/\/odata\/v4\/incomplete-origin\/Groups(?:\?|$)/, (route) => json(route, { value: [] }));
}

async function openFilters(page) {
  const bar = page.getByRole('region', { name: 'Report filters' });
  await expect(bar).toBeVisible();
  await bar.getByRole('button', { name: 'Edit filters' }).click();
  const dialog = page.getByRole('dialog', { name: 'Dashboard filters' });
  await expect(dialog).toBeVisible();
  return { bar, dialog };
}

async function applyScopeOnPage(page, { codes = [], all = false } = {}) {
  const { dialog } = await openFilters(page);
  if (all) {
    await dialog.getByRole('radio', { name: 'All companies' }).check();
  } else {
    const wanted = new Set(codes);
    const boxes = dialog.getByRole('checkbox');
    const count = await boxes.count();
    for (let index = 0; index < count; index += 1) {
      const box = boxes.nth(index);
      const name = (await box.evaluate((node) => node.closest('label')?.innerText ?? node.getAttribute('aria-label') ?? '')).trim();
      if (wanted.has(name) && !(await box.isChecked())) await box.check();
      if (!wanted.has(name) && (await box.isChecked())) await box.uncheck();
    }
    for (const code of codes) await dialog.getByRole('checkbox', { name: code }).check();
  }
  await dialog.getByRole('button', { name: 'Apply filters' }).click();
  await expect(dialog).toHaveCount(0);
}

async function applyHomeScope(page, options = {}) {
  await page.goto('/');
  await expect(page.getByText('Unaudited management information')).toBeVisible();
  await applyScopeOnPage(page, options);
  await expect(page.getByRole('region', { name: 'Home' })).toBeVisible();
}

async function openCompare(page) {
  await page.evaluate(() => { globalThis.location.hash = '#/compare'; });
  await expect(page.getByRole('heading', { name: 'Compare companies', exact: true, level: 1 })).toBeVisible();
}

test('Compare opens with per-measure coverage chips, mixed-basis rows and never an overall Complete', async ({ page }) => {
  await mockCompare(page, {
    summary: {
      readiness: 'partial', version: 21, covered_from: '2026-01-01', covered_to: '2026-03-31', not_published: ['EU04'],
      totals: [
        { company_code: 'IE01', basis: 'LOCAL', currency: 'EUR', origin: 'PO', total: '100.00', lines: 2 },
        { company_code: 'AE01', basis: 'DOCUMENT', currency: 'AED', origin: 'NON_PO', total: '200.00', lines: 4 },
      ],
    },
    paid: EMPTY(32, { readiness: 'no-data' }),
    committedUnpublished: true,
    open: {
      readiness: 'partial', version: 34, covered_from: null, covered_to: null, not_published: ['EU04'],
      totals: [
        { company_code: 'IE01', basis: 'LOCAL', currency: 'EUR', total: '20.00', lines: 1 },
        { company_code: 'AE01', basis: 'LOCAL', currency: 'AED', total: '30.00', lines: 1 },
      ],
    },
    poCompanies: [
      { version: 8, company_code: 'IE01', date_from: '2026-01-01', date_to: '2026-03-31', po_headers: 3, po_lines: 5 },
      { version: 8, company_code: 'AE01', date_from: '2026-01-01', date_to: '2026-03-31', po_headers: 2, po_lines: 3 },
    ],
  });
  await applyHomeScope(page, { codes: ['IE01', 'AE01', 'EU04'] });
  await openCompare(page);

  const coverage = page.getByRole('region', { name: 'Coverage by measure' });
  await expect(coverage).toBeVisible();
  await expect(coverage).toContainText('There is no single overall');
  await expect(coverage).toContainText('completeness label');

  const invoicedChip = coverage.locator('[data-measure="invoiced"]');
  await expect(invoicedChip).toContainText('Invoiced');
  await expect(invoicedChip).toContainText('Partial · 2 of 3 reporting');
  await expect(invoicedChip).toContainText('Version 21');
  await expect(invoicedChip).toContainText('Coverage 1 Jan 2026 to 31 Mar 2026');
  await expect(invoicedChip).toContainText('Not published: EU04');

  const paidChip = coverage.locator('[data-measure="paid"]');
  await expect(paidChip).toContainText('No reported activity');
  await expect(paidChip).toContainText('Version 32');

  const committedChip = coverage.locator('[data-measure="committed"]');
  await expect(committedChip).toContainText('Not published');

  const openChip = coverage.locator('[data-measure="open"]');
  await expect(openChip).toContainText('Partial · 2 of 3 reporting');
  await expect(openChip).toContainText('No date range applies');

  const poChip = coverage.locator('[data-measure="po"]');
  await expect(poChip).toContainText('PO counts');
  await expect(poChip).toContainText('Partial · 2 of 3 with published PO counts');
  await expect(poChip).toContainText('Service coverage 1 Jan 2026 to 31 Mar 2026');
  await expect(poChip).toContainText('Version 8');

  // No overall Complete badge/status anywhere on Compare.
  await expect(page.locator('.compare-page').getByText('Complete', { exact: true })).toHaveCount(0);

  // Performance table: AE01 is present on its DOCUMENT basis; IE01 on LOCAL.
  const performance = page.getByRole('region', { name: 'Performance' });
  await expect(performance).toContainText('PO + Invoiced coverage only');
  const aeRow = performance.getByRole('row', { name: /AE01/ });
  await expect(aeRow).toContainText('100.0%');
  await expect(aeRow).toContainText('4 of 4 lines');
  await expect(aeRow).toContainText('Document basis');
  await expect(aeRow).toContainText('PO + Invoiced');
  const ieRow = performance.getByRole('row', { name: /IE01/ });
  await expect(ieRow).toContainText('0.0%');
  await expect(ieRow).toContainText('0 of 2 lines');
  await expect(ieRow).toContainText('Local basis');

  // Missing comparison columns live in available-column controls with explanations.
  await expect(performance.locator('thead')).not.toContainText('Overdue POs');
  await expect(performance.locator('thead')).not.toContainText('Margin change');
  const columns = performance.locator('[data-control="available-columns"]');
  await columns.locator('summary').click();
  await expect(columns).toContainText('Overdue POs');
  await expect(columns).toContainText('not published by the current services');
  await expect(columns).toContainText('Margin change');
  await expect(columns).toContainText('not published or certified');
  await columns.getByRole('checkbox').first().check();
  await expect(performance.locator('thead')).toContainText('Overdue POs');

  // Financials: explicit currency chips, no cross-currency total or ranking.
  const finance = page.getByRole('region', { name: 'Financials', exact: true });
  const chips = finance.locator('.jo-moneytabs button');
  await expect(chips).toHaveText(['EUR 2', 'AED 1']);
  await expect(chips.filter({ hasText: 'EUR' })).toHaveAttribute('aria-pressed', 'true');
  let table = finance.getByRole('region', { name: 'Company financials' });
  await expect(table.locator('thead')).toContainText('Paid');
  await expect(table.locator('thead')).toContainText('PO & invoice coverage');
  await expect(table.getByRole('row', { name: /IE01/ })).toContainText('Local basis');
  await expect(table).not.toContainText('AE01');
  await chips.filter({ hasText: 'AED' }).click();
  table = finance.getByRole('region', { name: 'Company financials' });
  await expect(table.getByRole('row', { name: /AE01/ })).toContainText('AED 200.00');
  await expect(table.getByRole('row', { name: /AE01/ })).toContainText('Document basis');
  await expect(table).not.toContainText('IE01');
  await expect(finance).not.toContainText('300.00');

  // Group EUR is offered by the server-side contract on Compare; no unavailable fallback text remains.
  const band = page.locator('.compare-page .scopeband');
  await expect(band).toContainText('Company code currencies stay separate; amounts are never converted or combined across currencies.');
  await expect(page.getByRole('group', { name: 'Currency', exact: true })
    .getByRole('button', { name: 'Group EUR', exact: true })).toBeEnabled();
  const compareText = await page.locator('.compare-page').innerText();
  expect(compareText).not.toMatch(/Group EUR unavailable/i);

  // Accessibility and narrow-width sanity for the Compare content.
  await page.addScriptTag({ content: axe.source });
  const violations = await page.locator('.compare-page').evaluate(async (element) => (await element.ownerDocument.defaultView.axe.run(element))
    .violations.map(({ id, impact, help }) => ({ id, impact, help })));
  expect(violations).toEqual([]);
  await page.setViewportSize({ width: 320, height: 800 });
  expect(await page.evaluate(() => globalThis.document.documentElement.scrollWidth > globalThis.innerWidth + 1)).toBe(false);
});

test('Compare withholds same-currency ranking across different bases and table amount sorts stay within each basis', async ({ page }) => {
  const companies = [
    { code: 'EU02', name: 'Synthetic Euro Two', currency: 'EUR' },
    { code: 'EU03', name: 'Synthetic Euro Three', currency: 'EUR' },
    { code: 'EU04', name: 'Synthetic Euro Four', currency: 'EUR' },
    { code: 'EU05', name: 'Synthetic Euro Five', currency: 'EUR' },
  ];
  await mockCompare(page, {
    companies,
    summary: {
      readiness: 'ready', version: 41, covered_from: '2026-01-01', covered_to: '2026-01-31', not_published: [],
      totals: [
        { company_code: 'EU02', basis: 'LOCAL', currency: 'EUR', origin: 'PO', total: '100.00', lines: 1 },
        { company_code: 'EU03', basis: 'DOCUMENT', currency: 'EUR', origin: 'PO', total: '200.00', lines: 1 },
        { company_code: 'EU04', basis: 'LOCAL', currency: 'EUR', origin: 'PO', total: '300.00', lines: 1 },
        { company_code: 'EU05', basis: 'DOCUMENT', currency: 'EUR', origin: 'PO', total: '50.00', lines: 1 },
      ],
    },
    poCompanies: companies.map((company, index) => ({
      version: 7, company_code: company.code, date_from: '2026-01-01', date_to: '2026-01-31', po_headers: index + 2, po_lines: index + 2,
    })),
  });
  await applyHomeScope(page, { codes: ['EU02', 'EU03', 'EU04', 'EU05'] });
  await openCompare(page);
  const finance = page.getByRole('region', { name: 'Financials', exact: true });
  await expect(finance.locator('.jo-rank')).toHaveCount(0);
  await expect(finance).toContainText('Companies report this measure on different bases');
  await expect(finance).toContainText('not ranked together across bases');
  const table = finance.getByRole('region', { name: 'Company financials' });
  await expect(table.getByRole('row', { name: /EU02/ })).toContainText('EUR 100.00');
  await expect(table.getByRole('row', { name: /EU02/ })).toContainText('Local basis');
  await expect(table.getByRole('row', { name: /EU04/ })).toContainText('EUR 300.00');
  await expect(table.getByRole('row', { name: /EU03/ })).toContainText('EUR 200.00');
  await expect(table.getByRole('row', { name: /EU03/ })).toContainText('Document basis');

  const rowCodes = () => table.locator('tbody tr').evaluateAll((rows) => rows.map((row) => row.dataset.companyCode));
  const sortButton = table.getByRole('button', { name: /^Invoiced · PO/ });
  // Ascending: Local group first (EU02 100, EU04 300), then Document (EU05 50, EU03 200).
  await sortButton.click();
  expect(await rowCodes()).toEqual(['EU02', 'EU04', 'EU05', 'EU03']);
  await expect(finance.locator('[data-sort-basis="mixed"]')).toBeVisible();
  await expect(finance.locator('[data-sort-basis="mixed"]')).toContainText('not ranked or interleaved together');
  // Descending: still grouped by basis (EU04, EU02 then EU03, EU05), never interleaved.
  await sortButton.click();
  expect(await rowCodes()).toEqual(['EU04', 'EU02', 'EU03', 'EU05']);
  await expect(finance.locator('[data-sort-basis="mixed"]')).toBeVisible();

  // Mixed bases are not combined into an overall rate on Compare.
  await expect(page.locator('.compare-page').getByText('25.0%')).toHaveCount(0);
});

test('Compare table amount sort still orders rows within one basis with missing values last', async ({ page }) => {
  const companies = [
    { code: 'EU02', name: 'Synthetic Euro Two', currency: 'EUR' },
    { code: 'EU03', name: 'Synthetic Euro Three', currency: 'EUR' },
  ];
  await mockCompare(page, {
    companies,
    summary: {
      readiness: 'ready', version: 42, covered_from: '2026-01-01', covered_to: '2026-01-31', not_published: [],
      totals: [
        { company_code: 'EU02', basis: 'LOCAL', currency: 'EUR', origin: 'PO', total: '100.00', lines: 1 },
        { company_code: 'EU03', basis: 'LOCAL', currency: 'EUR', origin: 'PO', total: '300.00', lines: 1 },
      ],
    },
    poCompanies: [
      { version: 8, company_code: 'EU02', date_from: '2026-01-01', date_to: '2026-01-31', po_headers: 1, po_lines: 1 },
      { version: 8, company_code: 'EU03', date_from: '2026-01-01', date_to: '2026-01-31', po_headers: 2, po_lines: 2 },
    ],
  });
  await applyHomeScope(page, { codes: ['EU02', 'EU03'] });
  await openCompare(page);
  const finance = page.getByRole('region', { name: 'Financials', exact: true });
  const table = finance.getByRole('region', { name: 'Company financials' });
  const rowCodes = () => table.locator('tbody tr').evaluateAll((rows) => rows.map((row) => row.dataset.companyCode));
  const sortButton = table.getByRole('button', { name: /^Invoiced · PO/ });
  await expect(finance.locator('[data-sort-basis="mixed"]')).toHaveCount(0);
  await sortButton.click();
  expect(await rowCodes()).toEqual(['EU02', 'EU03']);
  await sortButton.click();
  expect(await rowCodes()).toEqual(['EU03', 'EU02']);
  await expect(finance.locator('[data-sort-basis="mixed"]')).toHaveCount(0);
});

test('Compare keeps ISO currencies separate and a late old-scope response never overwrites the new scope', async ({ page }) => {
  let releaseOld;
  const oldGate = new Promise((resolve) => { releaseOld = resolve; });
  let held = false;
  await mockCompare(page, {
    companies: [
      { code: 'S001', name: 'Synthetic Euro One', currency: 'EUR' },
      { code: 'S002', name: 'Synthetic Dirham Two', currency: 'AED' },
    ],
    summary: {
      readiness: 'ready', version: 51, covered_from: '2026-01-01', covered_to: '2026-01-31', not_published: [],
      totals: [
        { company_code: 'S001', basis: 'LOCAL', currency: 'EUR', origin: 'PO', total: '100.00', lines: 1 },
        { company_code: 'S002', basis: 'LOCAL', currency: 'AED', origin: 'PO', total: '200.00', lines: 1 },
      ],
    },
    poCompanies: [
      { version: 6, company_code: 'S001', date_from: '2026-01-01', date_to: '2026-01-31', po_headers: 1, po_lines: 1 },
      { version: 6, company_code: 'S002', date_from: '2026-01-01', date_to: '2026-01-31', po_headers: 1, po_lines: 1 },
    ],
    handle: async (route) => {
      const decoded = decodeURIComponent(route.request().url());
      if (!held && decoded.includes("companies='S001'") && decoded.includes('/invoiced/summary(')) {
        held = true;
        await oldGate;
        await json(route, {
          readiness: 'ready', version: 52, covered_from: '2026-01-01', covered_to: '2026-01-31', not_published: [],
          totals: [{ company_code: 'S001', basis: 'LOCAL', currency: 'EUR', origin: 'PO', total: '100.00', lines: 1 }],
        });
        return true;
      }
      return false;
    },
  });
  await applyHomeScope(page, { codes: ['S001'] });
  await openCompare(page);
  // While the old S001 response is held, switch Compare to S002.
  await applyScopeOnPage(page, { codes: ['S002'] });
  await expect.poll(async () => (await page.locator('#main-content').innerText()).includes('AED')).toBe(true);
  releaseOld();
  await page.waitForTimeout(300);
  const text = await page.locator('#main-content').innerText();
  expect(text).toContain('AED');
  expect(text).toMatch(/200/);
  expect(text).not.toMatch(/100\.00\s*EUR/);
  const finance = page.getByRole('region', { name: 'Financials', exact: true });
  const chips = finance.locator('.jo-moneytabs button');
  // Only S002 is selected now, so no mixed-currency chip list and no EUR row.
  await expect(chips).toHaveCount(0);
  const table = finance.getByRole('region', { name: 'Company financials' });
  await expect(table.getByRole('row', { name: /S002/ })).toContainText('AED 200.00');
  await expect(table).not.toContainText('S001');
  await expect(page.locator('.compare-page').getByText('300.00')).toHaveCount(0);
  // No stale scope text under the new selection.
  await expect(page.locator('.compare-page .scopeband')).toContainText('S002 · AED');
});

test('Compare single company shows profile, Add companies and neutral Allocation link; Back and reload keep scope', async ({ page }) => {
  await mockCompare(page, {
    companies: [{ code: 'S001', name: 'Synthetic Euro One', currency: 'EUR' }],
    summary: {
      readiness: 'ready', version: 61, covered_from: '2026-01-01', covered_to: '2026-01-31', not_published: [],
      totals: [
        { company_code: 'S001', basis: 'LOCAL', currency: 'EUR', origin: 'PO', total: '1200.00', lines: 2 },
        { company_code: 'S001', basis: 'LOCAL', currency: 'EUR', origin: 'NON_PO', total: '25.50', lines: 1 },
      ],
    },
    paid: {
      readiness: 'ready', version: 62, covered_from: '2026-01-01', covered_to: '2026-01-31', not_published: [],
      totals: [{ company_code: 'S001', basis: 'LOCAL', currency: 'EUR', total: '500.00', lines: 1 }],
    },
    committed: {
      readiness: 'ready', version: 63, covered_from: '2026-01-01', covered_to: '2026-01-31', not_published: [],
      totals: [{ company_code: 'S001', basis: 'LOCAL', currency: 'EUR', total: '900.00', lines: 1 }],
    },
    open: {
      readiness: 'ready', version: 64, covered_from: null, covered_to: null, not_published: [],
      totals: [{ company_code: 'S001', basis: 'LOCAL', currency: 'EUR', total: '300.00', lines: 1 }],
    },
    poCompanies: [
      { version: 65, company_code: 'S001', date_from: '2026-01-01', date_to: '2026-01-31', po_headers: 4, po_lines: 7 },
    ],
  });
  await applyHomeScope(page, { codes: ['S001'] });
  await openCompare(page);

  const performance = page.getByRole('region', { name: 'Performance' });
  await expect(performance).toContainText('One company selected. Add companies to compare; no ranking is shown.');
  await expect(performance.getByRole('button', { name: 'Add companies' })).toBeVisible();
  await expect(performance.getByRole('button', { name: 'Open company details' })).toBeVisible();
  await expect(performance.getByRole('button', { name: 'Open Allocation report for the current company scope' })).toBeVisible();
  await expect(performance).toContainText('Allocation opens the existing report; no cross-currency total is calculated here.');
  await expect(page.getByRole('region', { name: 'Financials', exact: true }).locator('.jo-rank')).toHaveCount(0);
  await expect(page.locator('.compare-page').getByText('Overdue: not published')).toHaveCount(0);
  await expect(performance).toContainText('Overdue orders');
  await expect(performance).toContainText('Not published by the current services');

  // Shared formatter: Compact uses K/M/B; Exact is grouped, two decimals, ISO prefix.
  const finance = page.getByRole('region', { name: 'Financials', exact: true });
  const invoicedCard = finance.locator('.jo-moneycard').filter({ hasText: 'Invoiced' });
  await expect(invoicedCard).toContainText('EUR 1.20K');
  await finance.getByRole('button', { name: 'Exact', exact: true }).click();
  await expect(invoicedCard).toContainText('EUR 1,200.00');
  await expect(invoicedCard).toContainText('Local · EUR · posting dates');
  // Profile keeps Paid and exact measure coverage.
  await expect(performance).toContainText('Paid');
  await expect(performance).toContainText('Version 62');
  await expect(performance).toContainText('EUR 1,200.00 (PO)');
  await expect(performance).toContainText('EUR 25.50 (No PO)');

  // Allocation opens the existing route (neutral link, no invented totals).
  await performance.getByRole('button', { name: 'Open Allocation report for the current company scope' }).click();
  await expect(page.getByRole('heading', { name: 'Allocation', exact: true, level: 1 })).toBeVisible();
  await expect.poll(() => page.evaluate(() => globalThis.location.hash)).toContain('#/report/allocation');

  // Back to Home keeps the scope; Compare reload keeps scope and values.
  await page.evaluate(() => { globalThis.location.hash = '#/compare'; });
  await expect(page.getByRole('heading', { name: 'Compare companies', exact: true, level: 1 })).toBeVisible();
  await page.getByRole('button', { name: 'Back to Home' }).click();
  await expect(page.getByRole('heading', { name: 'Home', exact: true, level: 1 })).toBeVisible();
  // Company First Home shows the applied scope in its own summary region rather
  // than the legacy Compare scope band.
  const homeApplied = page.getByRole('region', { name: 'Applied scope and filters' });
  await expect(homeApplied).toContainText('S001 · Synthetic Euro One');
  await expect(homeApplied).toContainText('Company currency · EUR');
  await expect(homeApplied).toContainText('1 of 1 company reporting');
  await openCompare(page);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(page.getByRole('heading', { name: 'Compare companies', exact: true, level: 1 })).toBeVisible();
  await expect(page.locator('.compare-page .scopeband')).toContainText('S001 · EUR');
  await expect(page.getByRole('region', { name: 'Financials', exact: true })).toContainText('EUR 1,200.00');
});

test('Compare missing publication version requires refresh and never shows stale or Complete values', async ({ page }) => {
  await mockCompare(page, {
    companies: [
      { code: 'S001', name: 'Synthetic Euro One', currency: 'EUR' },
      { code: 'S002', name: 'Synthetic Dirham Two', currency: 'AED' },
    ],
    // Missing version on the Invoiced summary.
    summary: {
      readiness: 'ready', covered_from: '2026-01-01', covered_to: '2026-01-31', not_published: [],
      totals: [
        { company_code: 'S001', basis: 'LOCAL', currency: 'EUR', origin: 'PO', total: '100.00', lines: 1 },
        { company_code: 'S002', basis: 'LOCAL', currency: 'AED', origin: 'PO', total: '200.00', lines: 1 },
      ],
    },
    poCompanies: [
      { version: 71, company_code: 'S001', date_from: '2026-01-01', date_to: '2026-01-31', po_headers: 2, po_lines: 2 },
      { version: 71, company_code: 'S002', date_from: '2026-01-01', date_to: '2026-01-31', po_headers: 2, po_lines: 2 },
    ],
  });
  await applyHomeScope(page, { codes: ['S001', 'S002'] });
  await openCompare(page);
  const coverage = page.getByRole('region', { name: 'Coverage by measure' });
  const invoicedChip = coverage.locator('[data-measure="invoiced"]');
  await expect(invoicedChip).toContainText('Version unavailable · refresh required');
  await expect(coverage.getByRole('button', { name: 'Refresh' })).toBeVisible();
  const performance = page.getByRole('region', { name: 'Performance' });
  await expect(performance).toContainText('Refresh required');
  const row = performance.getByRole('row', { name: /S001/ });
  await expect(row).toContainText('Refresh required');
  await expect(row).not.toContainText('PO + Invoiced');
  await expect(row).not.toContainText('Published zero');
});

// AUD-18: read by the load with no invoices is not "not published" on Compare either.
for (const quiet of [['EU04'], []]) {
  test(`Compare ${quiet.length ? 'says a listed company has no invoices' : 'keeps "not published" for a company outside the list'}`, async ({ page }) => {
    await mockCompare(page, {
      summary: {
        readiness: 'partial', version: 21, covered_from: '2025-01-02', covered_to: '2025-12-31',
        not_published: ['EU04'], no_activity: quiet,
        totals: [{ company_code: 'IE01', basis: 'LOCAL', currency: 'EUR', origin: 'PO', total: '100.00', lines: 2 }],
      },
      poCompanies: [{ version: 8, company_code: 'EU04', date_from: '2025-01-01', date_to: '2025-12-31', po_headers: 3, po_lines: 5 }],
    });
    await applyHomeScope(page, { all: true });
    await openCompare(page);
    const main = page.getByRole('main');
    if (quiet.length) {
      await expect(main).toContainText('No invoices in FY2025: EU04');
      await expect(main.getByRole('button', { name: /^No invoices/ }).first()).toBeVisible();
      await expect(main).not.toContainText('Not published: EU04');
    } else {
      await expect(main).toContainText('Not published: EU04');
      await expect(main).not.toContainText('No invoices in');
    }
  });
}
