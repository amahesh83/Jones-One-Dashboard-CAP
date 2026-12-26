import { expect, test } from '@playwright/test';
import axe from 'axe-core';

// Jones One target Overview (Home) at #/home. Covers exact
// compact/exact figures, no browser money arithmetic, unknown vs zero,
// unpublished and error states, Group EUR not shown on Home, single/multi/All scope,
// activity month drill with a removable chip, performance table basics,
// customise reorder, theme axe and responsive layout. Synthetic fixtures only.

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
const supplier = {
  version: 21,
  not_published: [],
  groups: [
    { company_code: 'S001', basis: 'DOCUMENT', currency: 'BHD', invoiced: '1200.00', buckets: [{ bucket: 'CREDITOR', amount: '777.123400' }] },
    { company_code: 'S001', basis: 'LOCAL', currency: 'JPY', invoiced: '-125.2500', buckets: [{ bucket: 'UNCLASSIFIED', amount: '-125.2500' }] },
  ],
};
const fiscalRows = [
  { version: 7, company_code: 'S001', fiscal_year: '2025', fiscal_period: 13, basis: 'LOCAL', currency: 'JPY', origin: 'PO', total: '50.000', lines: 1 },
  { version: 7, company_code: 'S001', fiscal_year: '2026', fiscal_period: 1, basis: 'LOCAL', currency: 'JPY', origin: 'PO', total: '80.000', lines: 2 },
  { version: 7, company_code: 'S001', fiscal_year: '2026', fiscal_period: 1, basis: 'LOCAL', currency: 'JPY', origin: 'NON_PO', total: '20.000', lines: 1 },
  { version: 7, company_code: 'S001', fiscal_year: '2026', fiscal_period: 3, basis: 'LOCAL', currency: 'JPY', origin: 'PO', total: '25.000', lines: 4 },
  { version: 7, company_code: 'S002', fiscal_year: '2026', fiscal_period: 1, basis: 'LOCAL', currency: 'BHD', origin: 'PO', total: '30.000', lines: 2 },
];
const defaultCompanies = [
  { code: 'S001', name: 'Synthetic Company 01', currency: 'JPY' },
  { code: 'S002', name: 'Synthetic Company 02', currency: 'BHD' },
];
const poCompanies = [
  { version: 8, company_code: 'S001', date_from: '2026-01-01', date_to: '2026-03-31', po_headers: 10, po_lines: 25 },
  { version: 8, company_code: 'S002', date_from: '2026-01-01', date_to: '2026-03-31', po_headers: 4, po_lines: 9 },
];
const poVendors = [
  { version: 8, company_code: 'S001', date_from: '2026-01-01', date_to: '2026-03-31', vendor_code: '0001', vendor_name: 'Synthetic Supplier 01', currency: 'JPY', po_count: 7 },
  { version: 8, company_code: 'S001', date_from: '2026-01-01', date_to: '2026-03-31', vendor_code: '0002', vendor_name: 'Synthetic Supplier 02', currency: 'JPY', po_count: 3 },
  { version: 8, company_code: 'S002', date_from: '2026-01-01', date_to: '2026-03-31', vendor_code: '0003', vendor_name: 'Synthetic Supplier 03', currency: 'BHD', po_count: 4 },
];

async function serve(route, body) {
  await route.fulfill(body?.status
    ? { status: body.status, contentType: 'application/json', body: JSON.stringify(body.json) }
    : { json: body });
}

const bodyOf = async (value) => (typeof value === 'function' ? value() : value);

async function routes(page, {
  summary = invoice, paidBody = paid, committedBody = committed, openBody = openSummary,
  supplierSpend = supplier, periods = fiscalRows, onSupplier, onPaid,
  companyRows = defaultCompanies, poCompaniesBody = poCompanies, poVendorsBody = poVendors,
  record = {},
} = {}) {
  await page.route('**/odata/v4/companies/myCompanies()', async (route) => {
    await route.fulfill({ json: { value: companyRows } });
  });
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
    const body = onSupplier ? await onSupplier() : supplierSpend;
    await serve(route, body);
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
  await page.route(/\/odata\/v4\/po-counts\/Companies(?:\?|$)/, async (route) => {
    record.poCompaniesUrl = route.request().url();
    const body = await bodyOf(poCompaniesBody);
    await serve(route, body?.status ? body : { value: body });
  });
  await page.route(/\/odata\/v4\/po-counts\/Vendors(?:\?|$)/, async (route) => {
    record.poVendorsUrl = route.request().url();
    const body = await bodyOf(poVendorsBody);
    await serve(route, body?.status ? body : { value: body });
  });
  return record;
}

async function openScopeDialog(page) {
  const bar = page.getByRole('region', { name: 'Report filters' });
  await expect(bar).toBeVisible();
  await bar.getByRole('button', { name: 'Edit filters' }).click();
  const filterDialog = page.getByRole('dialog', { name: 'Dashboard filters' });
  await expect(filterDialog).toBeVisible();
  return filterDialog;
}

async function openHome(page, {
  to = '2026-03-31', from = '2026-01-01', companies = ['S001'], all = false,
} = {}) {
  if (page.url().includes('#/home-classic')) await page.reload();
  else await page.goto('/#/home-classic');
  await expect(page.getByText('Unaudited management information')).toBeVisible();
  const dialog = await openScopeDialog(page);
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
  await expect(page.getByRole('region', { name: 'Home' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Home', exact: true })).toHaveCount(1);
}

function finance(page) {
  return page.getByRole('region', { name: 'Financials', exact: true });
}

function indicator(page, key) {
  return page.locator(`[data-indicator="${key}"]`);
}

async function openExactDetails(page) {
  const details = finance(page).locator('details.jo-details').first();
  await details.locator('summary').click();
  await expect(details).toHaveAttribute('open', '');
  return details;
}

for (const theme of ['light', 'dark']) {
  test(`Home shows scoped indicators, exact figures, activity drill and is accessible in ${theme} theme`, async ({ page }) => {
    const record = await routes(page);
    await page.setViewportSize({ width: 390, height: 844 });
    await openHome(page);
    if (theme === 'dark') await page.getByRole('button', { name: 'Switch to dark theme' }).click();

    await expect(page.getByText(/Period 1 Jan 2026 to 31 Mar 2026/).first()).toBeVisible();
    const appliedScope = page.getByRole('region', { name: 'Applied scope and filters' });
    await expect(appliedScope).toContainText('S001 · Synthetic Company 01');
    await expect(appliedScope).toContainText('Company currency · JPY');
    await expect(appliedScope).toContainText('1 of 1 company reporting');
    await expect(appliedScope).toContainText('Group EUR is not shown on this page');
    await expect(appliedScope).toContainText("amounts stay in each company's own currency");
    await expect(appliedScope).toContainText(/never converted or combined/i);
    await expect(appliedScope).not.toContainText('Group EUR unavailable');
    await expect(appliedScope).not.toContainText(/no approved conversion contract/i);

    for (const label of ['Overdue orders', 'Invoices without PO', 'Margin at risk', 'Top supplier share']) {
      await expect(page.locator('.jo-cards')).toContainText(label);
    }
    await expect(indicator(page, 'overdue')).toContainText('—');
    await expect(indicator(page, 'overdue')).toContainText(/not published/i);
    await expect(indicator(page, 'margin')).toContainText(/Project forecasts not published/i);
    await expect(indicator(page, 'no-po')).toContainText(/1 of 1 invoice lines · basis Local/i);
    await expect(indicator(page, 'supplier')).toContainText(/Synthetic Supplier 01/i);
    await expect(indicator(page, 'supplier')).toContainText(/7 of 10 POs for S001/i);

    // Single local currency puts financials before Business activity.
    const text = await page.getByRole('region', { name: 'Home' }).innerText();
    expect(text.search(/Financials/i)).toBeLessThan(text.search(/Business activity/i));
    expect(text).toMatch(/Invoiced/);
    expect(text).toMatch(/Open commitment/);

    const cards = finance(page).locator('.jo-moneycard');
    await expect(cards).toHaveCount(3);
    const invoicedCard = cards.filter({ hasText: 'Invoiced' });
    await expect(invoicedCard).toContainText('JPY (125.25)');
    await expect(invoicedCard.locator('b')).toHaveAttribute('title', /Exact amounts? as returned: -125\.2500 JPY/);
    await expect(cards.filter({ hasText: 'Committed' })).toContainText('JPY 40.00K');
    await expect(cards.filter({ hasText: 'Open commitment' })).toContainText('JPY 123.45');

    // Compact/exact agree, and exact details keep every returned row incl. Paid.
    await finance(page).getByRole('button', { name: 'Exact', exact: true }).click();
    await expect(finance(page).getByRole('cell', { name: /JPY \(125\.25\)/ }).first()).toBeVisible();
    await finance(page).getByRole('button', { name: 'Compact', exact: true }).click();
    await expect(finance(page).getByRole('cell', { name: /JPY \(125\.25\)/ }).first()).toBeVisible();
    const details = await openExactDetails(page);
    await expect(details).toContainText('Paid');
    await expect(details.getByRole('region', { name: 'Paid exact totals' })).toContainText('-10.000');
    await expect(details.getByRole('region', { name: 'Committed exact totals' })).toContainText('40000');
    await expect(details.getByRole('region', { name: 'Invoiced exact totals' })).toContainText('1200.00');
    await expect(details.getByRole('region', { name: 'Invoiced exact totals' })).toContainText('-125.2500');
    await expect(details).toContainText('Version 21');
    await expect(details).toContainText('Version 34 · No date range applies');

    // Service calls: dates on dated summaries, none on Open Commitment or fiscal periods.
    expect(record.invoiceUrl).toContain("companies='S001'");
    for (const url of [record.invoiceUrl, record.paidUrl, record.committedUrl]) {
      expect(url).toContain('date_from=2026-01-01');
      expect(url).toContain('date_to=2026-03-31');
    }
    expect(record.openUrl).toContain("companies='S001'");
    expect(record.openUrl).not.toContain('date_from');
    expect(record.supplierUrl).toContain('expected_version=21');
    expect(record.fiscalUrls[0].searchParams.get('companies')).toBe('S001');
    expect(record.fiscalUrls[0].searchParams.has('date_from')).toBe(false);
    expect(record.poCompaniesUrl).toContain('companies=S001');
    expect(record.poVendorsUrl).not.toContain('vendor_name');
    expect(record.poVendorsUrl).not.toContain('$select');

    // Business activity: Volume/Exceptions, Line/Bars, month drill and removable chip.
    const activity = page.getByRole('region', { name: 'Business activity' });
    await expect(activity.getByRole('button', { name: 'Exceptions', exact: true })).toBeVisible();
    await activity.getByRole('button', { name: 'Exceptions', exact: true }).click();
    await expect(activity).toContainText(/Overdue orders · not published/i);
    await activity.getByRole('button', { name: 'Volume', exact: true }).click();
    await activity.getByRole('button', { name: 'Bars', exact: true }).click();
    await expect(activity.locator('.jo-gframe')).toHaveAttribute('data-mode', 'bars');
    await activity.getByRole('button', { name: 'Line', exact: true }).click();
    await expect(activity.locator('.jo-gframe')).toHaveAttribute('data-mode', 'line');
    const january = activity.getByRole('button', { name: /January 2026/ });
    await expect(january).toBeVisible();
    await january.click();
    const monthDialog = page.getByRole('dialog', { name: 'January 2026' });
    await expect(monthDialog).toBeVisible();
    await expect(monthDialog).toContainText('3 invoice posting lines');
    await expect(monthDialog.locator('a')).toHaveAttribute('href', /month(?:=|%3D)2026-01/);
    await monthDialog.getByRole('button', { name: 'Close' }).last().click();
    await expect(monthDialog).toHaveCount(0);
    const clearChip = activity.getByRole('button', { name: /Clear month/i });
    await expect(clearChip).toBeVisible();
    await clearChip.click();
    await expect(clearChip).toHaveCount(0);
    await expect(activity).toContainText('January 2026');

    // Needs attention and single-company detail (never a spurious ranking).
    await expect(page.getByRole('region', { name: 'Needs attention' })).toBeVisible();
    await expect(page.getByRole('region', { name: 'Company detail' })).toContainText('Add companies');
    await expect(page.getByRole('region', { name: 'Company performance' })).toHaveCount(0);
    await expect(page.getByRole('region', { name: 'Publication coverage' })).toContainText('Invoiced');
    await expect(page.getByRole('region', { name: 'Pinned reports' })).toBeVisible();

    await page.addScriptTag({ content: axe.source });
    const home = page.getByRole('region', { name: 'Home' });
    for (const width of [390, 320]) {
      await page.setViewportSize({ width, height: 844 });
      expect(await home.evaluate((el) => el.scrollWidth)).toBeLessThanOrEqual(await home.evaluate((el) => el.clientWidth));
      expect(await page.evaluate(() => globalThis.document.documentElement.scrollWidth <= globalThis.window.innerWidth)).toBe(true);
      const table = finance(page).getByRole('region', { name: 'Company amounts by currency' });
      await table.evaluate((el) => { el.scrollLeft = 0; });
      await table.focus();
      await table.press('ArrowRight');
      expect(await table.evaluate((el) => el.scrollLeft)).toBeGreaterThan(0);
      const violations = await home.evaluate(async (el) => (await axe.run(el)).violations.map(({ id, impact, help, nodes }) => ({
        id, impact, help, targets: nodes.map((node) => node.target), failures: nodes.map((node) => node.failureSummary),
      })));
      expect(violations, `${theme} at ${width}px`).toEqual([]);
    }
    await page.getByRole('button', { name: 'Customise Home' }).click();
    const dialog = page.getByRole('dialog', { name: 'Customise Home' });
    await expect(dialog).toBeVisible();
    const dialogViolations = await dialog.evaluate(async (el) => (await axe.run(el)).violations.map(({ id, impact, help, nodes }) => ({
      id, impact, help, targets: nodes.map((node) => node.target), failures: nodes.map((node) => node.failureSummary),
    })));
    expect(dialogViolations, `${theme} Customise Home dialog at 320px`).toEqual([]);
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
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
    poCompaniesBody: [],
    poVendorsBody: [],
  });
  await openHome(page);
  await expect(indicator(page, 'overdue')).toContainText('—');
  await expect(indicator(page, 'no-po')).toContainText('—');
  await expect(indicator(page, 'margin')).toContainText('—');
  await expect(indicator(page, 'supplier')).toContainText('—');
  const cards = finance(page).locator('.jo-moneycard');
  await expect(cards).toHaveCount(3);
  for (const card of await cards.all()) await expect(card.locator('b')).toHaveText(/—|…/);
  await expect(finance(page).getByText(/No activity in published data/).first()).toBeVisible();
  await expect(page.getByRole('region', { name: 'Business activity' })).toContainText('No fiscal-period rows were returned for this scope. Counts are unknown, not zero.');
  // Fiscal periods and PO counts returned no versioned rows, so checks are unavailable: never claim all clear.
  const attention = page.getByRole('region', { name: 'Needs attention' });
  await expect(attention).not.toContainText('No current issues');
  await expect(attention).toContainText('Some checks unavailable');
  await expect(attention).toContainText(/cannot confirm no issues/i);
  const details = await openExactDetails(page);
  await expect(details).toContainText('No data returned for this selection; amounts are unknown, not zero.');
  await expect(page.getByText('$0')).toHaveCount(0);
});

test('unpublished Paid, Committed and Open Commitment show Not published yet and never zero', async ({ page }) => {
  const unpublished = { status: 424, json: { error: { code: 'SourceNotPublished', message: 'Not published' } } };
  await routes(page, { paidBody: unpublished, committedBody: unpublished, openBody: unpublished });
  await openHome(page);
  const cards = finance(page).locator('.jo-moneycard');
  await expect(cards.filter({ hasText: 'Paid' })).toHaveCount(0);
  await expect(cards.filter({ hasText: 'Committed' })).toContainText('Not published yet');
  await expect(cards.filter({ hasText: 'Open commitment' })).toContainText('Not published yet');
  await expect(cards.filter({ hasText: 'Invoiced' })).toContainText('JPY (125.25)');
  const details = await openExactDetails(page);
  for (const name of ['Paid exact totals', 'Committed exact totals', 'Open Commitment exact totals']) {
    const region = details.getByRole('region', { name });
    await expect(region).toContainText('Not published yet');
    await expect(region).not.toContainText(/\b0\.00\b/);
  }
});

test('partial Invoiced coverage shows selected and published intervals', async ({ page }) => {
  await routes(page, { summary: { ...invoice, readiness: 'partial', covered_from: '2026-03-01', covered_to: '2026-03-31' } });
  await openHome(page, { to: '2026-03-15' });
  await expect(finance(page)).toContainText('Partial coverage');
  await expect(finance(page)).toContainText('Coverage 1 Mar 2026 to 31 Mar 2026');
  const details = await openExactDetails(page);
  await expect(details.getByRole('region', { name: 'Invoiced exact totals' })).toContainText('Version 21');
  await expect(details.getByRole('region', { name: 'Invoiced exact totals' })).toContainText('Coverage 1 Mar 2026 to 31 Mar 2026');
});

test('wrong-period Invoiced shows no figure for the selected dates', async ({ page }) => {
  await routes(page, {
    summary: { ...invoice, readiness: 'wrong-period', totals: [] },
    supplierSpend: { version: 21, not_published: [], groups: [] },
  });
  await openHome(page);
  await expect(finance(page)).toContainText('Outside published period');
  await expect(finance(page).locator('.jo-moneycard').filter({ hasText: 'Invoiced' }).locator('b')).toHaveText('—');
  await expect(page.getByText('1200.00')).toHaveCount(0);
  await expect(page.getByText(/JPY (-125\.25|\(125\.25\))/)).toHaveCount(0);
});

test('a supplier-class version conflict withholds Invoiced-derived panels only', async ({ page }) => {
  await routes(page, { onSupplier: async () => ({ status: 409, json: { error: { code: 'VersionChanged', message: 'Changed' } } }) });
  await openHome(page);
  await expect(finance(page).locator('.jo-moneycard').filter({ hasText: 'Invoiced' })).toContainText('Version changed');
  await expect(finance(page).locator('.jo-moneycard').filter({ hasText: 'Committed' })).toContainText('JPY 40.00K');
  await expect(page.getByText('1200.00')).toHaveCount(0);
  const details = await openExactDetails(page);
  await expect(details.getByRole('region', { name: 'Invoiced exact totals' })).toContainText('previous values are withheld');
  await expect(details.getByRole('region', { name: 'Paid exact totals' })).toContainText('-10.000');
});

test('TooManyRows keeps the Invoiced summary and explains how to narrow supplier classes', async ({ page }) => {
  await routes(page, { onSupplier: async () => ({ status: 422, json: { error: { code: 'TooManyRows', message: 'Supplier scope exceeds limit' } } }) });
  await openHome(page);
  await expect(finance(page).locator('.jo-moneycard').filter({ hasText: 'Invoiced' })).toContainText('JPY (125.25)');
  await expect(finance(page).getByRole('cell', { name: /JPY \(125\.25\)/ }).first()).toBeVisible();
  const details = await openExactDetails(page);
  await expect(details).toContainText(/supplier-class breakdown is too large/i);
  await expect(details).toContainText(/Narrow the supported Invoiced posting-date range and retry/i);
  await expect(details.getByRole('button', { name: /Narrow supplier classes to/ })).toBeVisible();
  await expect(details.locator('svg.jo-donut')).toHaveCount(0);
});

test('supplier breakdown 503 preserves the successful Invoiced summary', async ({ page }) => {
  await routes(page, { onSupplier: async () => ({ status: 503, json: { error: { message: 'Temporarily unavailable' } } }) });
  await openHome(page);
  await expect(finance(page).locator('.jo-moneycard').filter({ hasText: 'Invoiced' })).toContainText('JPY (125.25)');
  const details = await openExactDetails(page);
  await expect(details.getByRole('alert')).toContainText('Supplier-class breakdown could not be loaded');
  await expect(details.getByRole('alert')).toContainText('The Invoiced summary remains available.');
  await expect(details).toContainText('-125.2500');
});

test('a published-service error has a retry and does not hide the other figures', async ({ page }) => {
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
  await expect(finance(page).locator('.jo-moneycard').filter({ hasText: 'Invoiced' })).toContainText('JPY (125.25)');
  const details = await openExactDetails(page);
  const paidRegion = details.getByRole('region', { name: 'Paid exact totals' });
  const error = paidRegion.getByRole('alert');
  await expect(error).toContainText('Paid could not be loaded');
  await error.getByRole('button', { name: 'Refresh' }).click();
  await expect(paidRegion).toContainText('-10.000');
  await expect(finance(page).locator('.jo-moneycard').filter({ hasText: 'Invoiced' })).toContainText('JPY (125.25)');
});

test('multi-company and All scopes say Group EUR is not on this page and never pool currencies', async ({ page }) => {
  const multiInvoice = {
    readiness: 'ready', version: 21, covered_from: '2026-03-01', covered_to: '2026-03-31', not_published: [],
    totals: [
      { company_code: 'S001', basis: 'LOCAL', currency: 'EUR', origin: 'PO', total: '20.22', lines: 3 },
      { company_code: 'S002', basis: 'LOCAL', currency: 'AED', origin: 'PO', total: '30.00', lines: 4 },
      { company_code: 'S002', basis: 'DOCUMENT', currency: 'USD', origin: 'NON_PO', total: '1234567.895', lines: 2 },
    ],
  };
  const multiCompanies = [
    { code: 'S001', name: 'Synthetic Company 01', currency: 'EUR' },
    { code: 'S002', name: 'Synthetic Company 02', currency: 'AED' },
  ];
  await routes(page, { summary: multiInvoice, companyRows: multiCompanies });
  for (const scope of [{ companies: ['S001', 'S002'] }, { all: true }]) {
    await openHome(page, scope);
    const appliedScope = page.getByRole('region', { name: 'Applied scope and filters' });
    await expect(appliedScope).toContainText('Company currencies · 2 currencies kept separate');
    await expect(appliedScope).toContainText('Group EUR is not shown on this page');
    await expect(appliedScope).not.toContainText('Group EUR unavailable');
    await expect(finance(page)).toContainText('Financials by currency');
    await expect(finance(page)).toContainText('AED 1');
    await expect(finance(page)).toContainText('EUR 1');
    // Each selected ISO currency chip shows only its own companies' amounts,
    // never summed into 50.22, 300 or 1234618.115.
    await expect(finance(page)).toContainText('EUR 20.22');
    await expect(finance(page)).not.toContainText('AED 30.00');
    await finance(page).locator('.jo-moneytabs button').filter({ hasText: 'AED' }).click();
    await expect(finance(page)).toContainText('AED 30.00');
    await expect(finance(page)).not.toContainText('EUR 20.22');
    await expect(page.getByText('50.22')).toHaveCount(0);
    await expect(page.getByText(/\b300(?:\.00)?\b/)).toHaveCount(0);
    await expect(page.getByText('1234618.115')).toHaveCount(0);
    expect(await page.locator('.compare-page').count()).toBe(0);
  }
});

test('same-currency companies with one unpublished show 2 of 3 partial and never invent a total', async ({ page }) => {
  const summary = {
    readiness: 'partial', version: 21, covered_from: '2026-01-01', covered_to: '2026-02-28', not_published: ['EU04'],
    totals: [
      { company_code: 'EU02', basis: 'LOCAL', currency: 'EUR', origin: 'PO', total: '100.00', lines: 1 },
      { company_code: 'EU03', basis: 'LOCAL', currency: 'EUR', origin: 'NON_PO', total: '200.00', lines: 1 },
    ],
  };
  const companyRows = [
    { code: 'EU02', name: 'Synthetic Euro Publisher Two', currency: 'EUR' },
    { code: 'EU03', name: 'Synthetic Euro Publisher Three', currency: 'EUR' },
    { code: 'EU04', name: 'Synthetic Euro Publisher Four', currency: 'EUR' },
  ];
  const emptySimple = (version) => ({ readiness: 'partial', version, covered_from: '2026-01-01', covered_to: '2026-02-28', not_published: ['EU04'], totals: [] });
  await routes(page, {
    summary,
    companyRows,
    paidBody: emptySimple(32),
    committedBody: emptySimple(36),
    openBody: emptySimple(37),
    periods: [],
  });
  await openHome(page, { companies: ['EU02', 'EU03', 'EU04'], from: '2026-01-01', to: '2026-02-28' });
  const panel = finance(page);
  await expect(panel).toContainText('2 of 3 reporting · Partial coverage');
  await expect(panel).toContainText('EU04');
  await expect(panel).toContainText('EUR 100.00');
  await expect(panel).toContainText('EUR 200.00');
  await expect(page.getByText(/\b300(?:\.00)?\b/)).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Company performance' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Company performance' }).locator('tbody tr')).toHaveCount(3);
});

test('single-company Document fallback, separate LOCAL origins and exact compact rounding', async ({ page }) => {
  await routes(page, {
    summary: {
      ...invoice,
      totals: [
        { company_code: 'S001', basis: 'DOCUMENT', currency: 'BHD', origin: 'PO', total: '1200.00', lines: 2 },
      ],
    },
    companyRows: [{ code: 'S001', name: 'Synthetic Company 01', currency: 'BHD' }],
  });
  await openHome(page);
  const invoicedCard = finance(page).locator('.jo-moneycard').filter({ hasText: 'Invoiced' });
  await expect(invoicedCard.locator('b')).toHaveText('BHD 1.20K');
  await expect(invoicedCard.locator('b')).toHaveAttribute('title', 'Exact amount as returned: 1200.00 BHD');
  await expect(invoicedCard).toContainText('Document · BHD · posting dates');
  const details = await openExactDetails(page);
  await expect(details.getByRole('region', { name: 'Invoiced exact totals' })).toContainText('1200.00');

  await routes(page, {
    summary: {
      ...invoice,
      totals: [
        { company_code: 'S001', basis: 'LOCAL', currency: 'JPY', origin: 'PO', total: '100.0000', lines: 2 },
        { company_code: 'S001', basis: 'LOCAL', currency: 'JPY', origin: 'NON_PO', total: '50.0000', lines: 1 },
      ],
    },
    companyRows: [{ code: 'S001', name: 'Synthetic Company 01', currency: 'JPY' }],
  });
  await openHome(page);
  const localCard = finance(page).locator('.jo-moneycard').filter({ hasText: 'Invoiced' });
  await expect(localCard.locator('b')).toHaveText('JPY 100.00 (PO) · JPY 50.00 (No PO)');
  await expect(localCard.locator('b')).toHaveAttribute('title', 'Exact amounts as returned: 100.0000 JPY · 50.0000 JPY');
  await expect(finance(page)).not.toContainText('150');
});

test('compact figures round once at exact boundaries without Number coercion', async ({ page }) => {
  await routes(page, {
    companyRows: [{ code: 'S001', name: 'Synthetic Company 01', currency: 'BHD' }],
    summary: {
      ...invoice,
      totals: [{ company_code: 'S001', basis: 'LOCAL', currency: 'BHD', origin: 'PO', total: '9007199254740993.125000', lines: 2 }],
    },
    paidBody: { ...paid, totals: [{ company_code: 'S001', basis: 'LOCAL', currency: 'BHD', total: '1.005', lines: 1 }] },
    committedBody: { ...committed, totals: [{ company_code: 'S001', basis: 'LOCAL', currency: 'BHD', total: '-1.005', lines: 1 }] },
    openBody: { ...openSummary, totals: [{ company_code: 'S001', basis: 'LOCAL', currency: 'BHD', total: '-125.2500', lines: 1 }] },
  });
  await openHome(page);
  const cards = finance(page).locator('.jo-moneycard');
  await expect(cards.filter({ hasText: 'Invoiced' }).locator('b')).toHaveText('BHD 9007199.25B');
  await expect(cards.filter({ hasText: 'Committed' }).locator('b')).toHaveText('BHD (1.01)');
  await expect(cards.filter({ hasText: 'Open commitment' }).locator('b')).toHaveText('BHD (125.25)');
  await expect(cards.filter({ hasText: 'Invoiced' }).locator('b'))
    .toHaveAttribute('title', 'Exact amount as returned: 9007199254740993.125000 BHD');
  const details = await openExactDetails(page);
  await expect(details).toContainText('9007199254740993.125000');
  await expect(details).toContainText('1.005');
});

test('1440x900 keeps the Company First primary layout and indicator cards responsive at 1024/390 without page overflow', async ({ page }) => {
  await routes(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await openHome(page, { companies: ['S001', 'S002'] });
  const primary = page.getByRole('region', { name: 'Company overview' });
  await expect(primary).toBeVisible();
  const trendBox = await page.getByRole('region', { name: 'Invoice trend' }).boundingBox();
  const mixBox = await page.getByRole('region', { name: 'Invoice mix' }).boundingBox();
  expect(trendBox.x).toBeLessThan(mixBox.x);
  expect(Math.abs(trendBox.y - mixBox.y)).toBeLessThan(2);
  expect(trendBox.width).toBeGreaterThan(mixBox.width);
  expect(trendBox.y).toBeLessThan(900);
  const cards = page.locator('.jo-cards .jo-card');
  await expect(cards).toHaveCount(4);
  const boxes = await cards.evaluateAll((elements) => elements.map((element) => {
    const rect = element.getBoundingClientRect();
    return { x: rect.x, y: rect.y, width: rect.width, height: rect.height, right: rect.right, bottom: rect.bottom };
  }));
  expect(new Set(boxes.map((box) => Math.round(box.y))).size).toBe(1);
  for (const box of boxes) {
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.right).toBeLessThanOrEqual(1440);
  }
  expect(Math.max(...boxes.map((box) => Math.abs(box.width - boxes[0].width)))).toBeLessThan(1);
  const performance = page.getByRole('region', { name: 'Company performance' });
  await expect(performance.locator('tbody tr')).toHaveCount(2);
  await page.setViewportSize({ width: 1024, height: 768 });
  const twoByTwo = await cards.evaluateAll((elements) => elements.map((element) => {
    const rect = element.getBoundingClientRect();
    return { x: rect.x, y: rect.y };
  }));
  expect(Math.abs(twoByTwo[0].y - twoByTwo[1].y)).toBeLessThan(1);
  expect(Math.abs(twoByTwo[2].y - twoByTwo[3].y)).toBeLessThan(1);
  expect(twoByTwo[2].y).toBeGreaterThan(twoByTwo[0].y + 10);
  expect(await page.evaluate(() => globalThis.document.documentElement.scrollWidth <= globalThis.window.innerWidth)).toBe(true);
  await page.setViewportSize({ width: 390, height: 844 });
  const moneyCards = await finance(page).locator('.jo-moneycard').evaluateAll((elements) => elements.map((element) => {
    const rect = element.getBoundingClientRect();
    return { y: rect.y, right: rect.right };
  }));
  for (let index = 1; index < moneyCards.length; index += 1) expect(moneyCards[index].y).toBeGreaterThan(moneyCards[index - 1].y + 10);
  for (const card of moneyCards) expect(card.right).toBeLessThanOrEqual(390);
  expect(await page.evaluate(() => globalThis.document.documentElement.scrollWidth <= globalThis.window.innerWidth)).toBe(true);
});

test('Compare all expands the full inline comparison and Back restores the five-company view', async ({ page }) => {
  const manyCompanies = [
    { code: 'S001', name: 'Synthetic Company 01', currency: 'JPY' },
    { code: 'S002', name: 'Synthetic Company 02', currency: 'BHD' },
    { code: 'S003', name: 'Synthetic Company 03', currency: 'JPY' },
    { code: 'S004', name: 'Synthetic Company 04', currency: 'BHD' },
    { code: 'S005', name: 'Synthetic Company 05', currency: 'JPY' },
    { code: 'S006', name: 'Synthetic Company 06', currency: 'BHD' },
    { code: 'S007', name: 'Synthetic Company 07', currency: 'JPY' },
  ];
  await routes(page, { companyRows: manyCompanies });
  await openHome(page, { all: true });
  const performance = page.getByRole('region', { name: 'Company performance' });
  await expect(performance).toBeVisible();
  await expect(performance.locator('tbody tr')).toHaveCount(5);
  await performance.getByRole('button', { name: 'Compare all' }).click();
  // The comparison opens inline inside Home; it never dead-ends at not-found.
  const comparison = page.getByRole('region', { name: 'Compare companies' });
  await expect(comparison).toBeVisible();
  await expect(comparison.locator('tbody tr')).toHaveCount(7);
  await expect(comparison).toContainText('Comparison of all 7 selected companies');
  await expect(comparison).toContainText('Comparison view');
  await expect(page.getByRole('heading', { name: 'Page not found' })).toHaveCount(0);
  expect(await page.evaluate(() => globalThis.location.hash)).not.toContain('compare');
  await expect(page.getByRole('heading', { name: 'Home', level: 1 })).toBeVisible();
  const back = comparison.getByRole('button', { name: 'Back to five companies' });
  await expect(back).toBeVisible();
  await back.click();
  await expect(page.getByRole('region', { name: 'Company performance' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Company performance' }).locator('tbody tr')).toHaveCount(5);
  await expect(page.getByRole('region', { name: 'Compare companies' })).toHaveCount(0);
});

test('Fixed destinations and area links preserve working navigation', async ({ page }) => {
  await routes(page);
  await openHome(page);
  await finance(page).locator('.jo-moneycard').filter({ hasText: 'Invoiced' }).click();
  await expect(page.getByRole('heading', { name: 'Invoiced', exact: true })).toBeVisible();
  await page.goBack();
  await expect(page.getByRole('heading', { name: 'Home', exact: true })).toBeVisible();
  await page.getByRole('region', { name: 'Pinned reports' })
    .getByRole('button', { name: /^Procurement .*Open area overview$/ }).click();
  await expect(page.getByRole('heading', { name: 'Procurement', exact: true })).toBeVisible();
  await page.goBack();
  await expect(page.getByRole('heading', { name: 'Home', exact: true })).toBeVisible();
});

test('AUD-203: the old Home at #/home-classic says it is the old Home and links to the current Home', async ({ page }) => {
  await routes(page);
  await page.goto('/#/home-classic');
  const notice = page.getByRole('note', { name: 'Old Home notice' });
  await expect(notice).toBeVisible();
  await expect(notice).toContainText('This is the old Home.');
  await expect(notice).toContainText('The current Home is at');
  const link = notice.getByRole('link', { name: /current Home/i });
  await expect(link).toHaveAttribute('href', '#/home');
  await link.click();
  await expect(page).toHaveURL(/#\/home$/);
  await expect(page.getByRole('note', { name: 'Old Home notice' })).toHaveCount(0);
  await page.goto('/#/home-next');
  await expect(page.getByRole('note', { name: 'Old Home notice' })).toHaveCount(0);
});

test('Customise Home reorders sections with Save, restores defaults, announces moves and does not refetch', async ({ page }) => {
  await routes(page);
  await openHome(page);
  const sectionOrder = () => page.locator('[data-home-section]')
    .evaluateAll((elements) => elements.map((element) => element.dataset.homeSection));
  expect(await sectionOrder()).toEqual(['financials', 'activity', 'indicators', 'coverage', 'pinned']);
  const requests = [];
  page.on('request', (request) => { if (request.url().includes('/odata/v4/')) requests.push(request.url()); });
  const trigger = page.getByRole('button', { name: 'Customise Home' });
  await trigger.click();
  const dialog = page.getByRole('dialog', { name: 'Customise Home' });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('listitem')).toHaveCount(5);
  await expect(dialog.getByText('Saved in this browser only.')).toBeVisible();
  await expect(dialog.getByRole('button', { name: /Move Company performance up/ })).toBeDisabled();
  await expect(dialog.getByRole('button', { name: /Move Pinned reports down/ })).toBeDisabled();
  await expect(dialog.getByRole('status')).toHaveText('Changes apply only after Save layout.');
  await dialog.getByRole('button', { name: 'Move Activity and priorities up' }).click();
  await expect(dialog.getByRole('status')).toHaveText('Activity and priorities is now position 1 of 5');
  await expect(dialog.getByRole('button', { name: 'Move Activity and priorities up' })).toBeDisabled();
  const draftNames = await dialog.getByRole('listitem')
    .evaluateAll((elements) => elements.map((element) => element.querySelector('.jo-order-name').textContent));
  expect(draftNames[0]).toBe('1Activity and priorities');
  expect(await sectionOrder()).toEqual(['financials', 'activity', 'indicators', 'coverage', 'pinned']);
  await dialog.getByRole('button', { name: 'Save layout' }).click();
  await expect(dialog).toHaveCount(0);
  expect(await sectionOrder()).toEqual(['activity', 'financials', 'indicators', 'coverage', 'pinned']);
  expect(requests).toEqual([]);
  await page.reload();
  await openHome(page);
  expect(await sectionOrder()).toEqual(['activity', 'financials', 'indicators', 'coverage', 'pinned']);
  // Restore defaults changes the draft only until Save; Cancel discards it.
  await trigger.click();
  const dialog2 = page.getByRole('dialog', { name: 'Customise Home' });
  await dialog2.getByRole('button', { name: 'Restore defaults' }).click();
  await expect(dialog2.getByRole('status')).toHaveText('Default order restored in the draft.');
  await dialog2.getByRole('button', { name: 'Cancel', exact: true }).click();
  expect(await sectionOrder()).toEqual(['activity', 'financials', 'indicators', 'coverage', 'pinned']);
});
