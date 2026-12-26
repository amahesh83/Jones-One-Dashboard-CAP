import { expect, test } from '@playwright/test';
import axe from 'axe-core';
import { sayOriginPublished, stopRoutes } from './origin-published.js';

test.afterEach(stopRoutes);

// Phase 1 state-truth regressions. All fixtures are synthetic; no SAP or real
// business data is used. Each assertion targets the old misleading state:
// Home claiming no gaps/issues while checking or while checks failed, Compare
// contradicting its selection, PO Overview showing 0 / 4 during loading, and
// People / Payables Ageing / Down Payment Chains / Chain List saying
// "Not loaded yet / No published data" on a settled 424 or showing raw parser
// errors on HTML/500 failures.

const COMPANIES = [
  { code: 'C001', name: 'Synthetic Company One', currency: 'EUR' },
  { code: 'C002', name: 'Synthetic Company Two', currency: 'EUR' },
  { code: 'C003', name: 'Synthetic Company Three', currency: 'EUR' },
];

function deferred() {
  let release;
  const wait = new Promise((resolve) => { release = resolve; });
  return { wait, release };
}

function json(route, body, status = 200) {
  return route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
}

function html(route, body, status = 200) {
  return route.fulfill({ status, contentType: 'text/html; charset=utf-8', body });
}

async function openFilters(page) {
  const bar = page.getByRole('region', { name: 'Report filters' });
  await expect(bar).toBeVisible();
  await bar.getByRole('button', { name: 'Edit filters' }).click();
  const dialog = page.getByRole('dialog', { name: 'Dashboard filters' });
  await expect(dialog).toBeVisible();
  return dialog;
}

async function applyScope(page, { codes = [], all = false } = {}) {
  await page.goto('/#/home-classic');
  await expect(page.getByText('Unaudited management information')).toBeVisible();
  const dialog = await openFilters(page);
  if (all) await dialog.getByRole('radio', { name: 'All companies' }).check();
  else for (const code of codes) await dialog.getByRole('checkbox', { name: code }).check();
  await dialog.getByRole('button', { name: 'Apply filters' }).click();
  await expect(dialog).toHaveCount(0);
}

async function shellRoutes(page, companyRows = COMPANIES) {
  await page.route('**/odata/v4/companies/myAccess()', (route) => json(route, { roles: ['DASH_Viewer'] }));
  await page.route('**/odata/v4/incomplete-origin/Coverage**', (route) => json(route, {
    error: { code: 'SourceNotPublished', message: 'Synthetic not published' },
  }, 424));
  await page.route('**/odata/v4/incomplete-origin/Groups**', (route) => json(route, {
    error: { code: 'SourceNotPublished', message: 'Synthetic not published' },
  }, 424));
  await page.route('**/odata/v4/companies/myCompanies()', (route) => json(route, { value: companyRows }));
}

// --- Home -----------------------------------------------------------------

async function installHomeRoutes(page, options = {}) {
  const companies = options.companies ?? COMPANIES;
  const missing = options.missing ?? [];
  const invoiceGate = options.gate ?? null;
  let invoiceCalls = 0;
  await page.route('**/odata/v4/companies/myAccess()', (route) => json(route, { roles: ['DASH_Viewer'] }));
  await page.route('**/odata/v4/companies/myCompanies()', (route) => json(route, { value: companies }));
  if (!options.incompleteUnpublished) await sayOriginPublished(page);
  await page.route('**/odata/v4/incomplete-origin/Coverage**', (route) => options.incompleteUnpublished
    ? json(route, { error: { code: 'SourceNotPublished', message: 'Synthetic not published' } }, 424)
    : json(route, {
      value: [{
        version: 3, company_code: companies[0].code, basis: 'DOCUMENT', currency: companies[0].currency,
        metric_revision: 'incomplete-origin-v1', expected_origins: 'PO,NON_PO', source_rows: 1, source_total_text: '0.00',
      }],
    }));
  await page.route('**/odata/v4/incomplete-origin/Groups**', (route) => options.incompleteUnpublished
    ? json(route, { error: { code: 'SourceNotPublished', message: 'Synthetic not published' } }, 424)
    : json(route, { value: [] }));
  await page.route('**/odata/v4/invoiced/summary**', async (route) => {
    invoiceCalls += 1;
    if (invoiceGate && invoiceCalls === 1) await invoiceGate.wait;
    if (options.fail === 'invoiced') {
      await json(route, { error: { message: 'Synthetic invoiced outage' } }, 503);
      return;
    }
    await json(route, {
      readiness: missing.length > 0 ? 'partial' : 'ready',
      version: 21, covered_from: '2026-01-01', covered_to: '2026-03-31', not_published: missing,
      totals: [{ company_code: companies[0].code, basis: 'LOCAL', currency: companies[0].currency, origin: 'PO', total: '100.00', lines: 2 }],
    });
  });
  await page.route('**/odata/v4/invoiced/supplierSpend**', (route) => json(route, {
    version: 21, not_published: [],
    groups: [{ company_code: companies[0].code, basis: 'LOCAL', currency: companies[0].currency, invoiced: '100.00', buckets: [{ bucket: 'CREDITOR', amount: '100.00' }] }],
  }));
  await page.route('**/odata/v4/paid/summary**', (route) => options.fail === 'paid'
    ? json(route, { error: { message: 'Synthetic paid outage' } }, 503)
    : json(route, {
      readiness: 'ready', version: 31, covered_from: '2026-01', covered_to: '2026-03', not_published: [],
      totals: [{ company_code: companies[0].code, basis: 'LOCAL', currency: companies[0].currency, total: '10.000', lines: 1 }],
    }));
  await page.route('**/odata/v4/committed/summary**', (route) => json(route, {
    readiness: 'ready', version: 33, covered_from: '2026-01-01', covered_to: '2026-03-31', not_published: [],
    totals: [{ company_code: companies[0].code, basis: 'LOCAL', currency: companies[0].currency, total: '40.000', lines: 1 }],
  }));
  await page.route('**/odata/v4/open-commitment/summary**', (route) => json(route, {
    readiness: 'ready', version: 34, covered_from: null, covered_to: null, not_published: [],
    totals: [{ company_code: companies[0].code, basis: 'LOCAL', currency: companies[0].currency, total: '30.000', lines: 1 }],
  }));
  await page.route(/\/odata\/v4\/fiscal-periods\/Periods(?:\?|$)/, (route) => json(route, {
    value: [{ version: 7, company_code: companies[0].code, fiscal_year: '2026', fiscal_period: 1, basis: 'LOCAL', currency: companies[0].currency, origin: 'PO', total: '100.00', lines: 1 }],
  }));
  await page.route(/\/odata\/v4\/po-counts\/Companies(?:\?|$)/, (route) => json(route, {
    value: companies.map((company) => ({
      version: 8, company_code: company.code, date_from: '2026-01-01', date_to: '2026-03-31', po_headers: 2, po_lines: 5,
    })),
  }));
  await page.route(/\/odata\/v4\/po-counts\/Vendors(?:\?|$)/, (route) => json(route, {
    value: companies.map((company, index) => ({
      version: 8, company_code: company.code, date_from: '2026-01-01', date_to: '2026-03-31',
      vendor_code: `V00${index + 1}`, vendor_name: `Synthetic Supplier ${index + 1}`, currency: company.currency, po_count: 2,
    })),
  }));
}

test('Home stays Checking while sources are unsettled, then reports settled publication gaps', async ({ page }) => {
  const gate = deferred();
  const missingCode = COMPANIES[1].code;
  await installHomeRoutes(page, { gate, missing: [missingCode] });
  await applyScope(page, { all: true });
  await expect(page.getByRole('region', { name: 'Home' })).toBeVisible();
  const attention = page.getByRole('region', { name: 'Needs attention' });
  const exceptions = page.getByRole('region', { name: 'Top business exceptions' });
  try {
    await expect(attention).toContainText('Checking publication coverage');
    await expect(attention).toContainText('Checking…');
    await expect(attention).not.toContainText('No current issues');
    await expect(exceptions).toContainText('Checking publication gaps');
    await expect(exceptions).not.toContainText('No publication gaps');
  } finally {
    gate.release();
  }
  await expect(attention).toContainText('Publication gaps');
  await expect(attention).toContainText(`${missingCode}`);
  await expect(attention).toContainText(/\b1\b\s+companies/);
  await expect(attention).not.toContainText('No current issues');
  await expect(exceptions).toContainText(`1 company missing at least one published measure: ${missingCode}`);
  await expect(exceptions).not.toContainText('Checking publication gaps');
});

test('Home combines failed and successful panels and never claims all clear', async ({ page }) => {
  const missingCode = COMPANIES[2].code;
  await installHomeRoutes(page, { fail: 'paid', missing: [missingCode] });
  await applyScope(page, { all: true });
  const attention = page.getByRole('region', { name: 'Needs attention' });
  const exceptions = page.getByRole('region', { name: 'Top business exceptions' });
  const finance = page.getByRole('region', { name: 'Financials', exact: true });
  await expect(finance).toContainText('EUR 100.00');
  await expect(finance).toContainText('EUR 40.00');
  await expect(finance.locator('.jo-moneycard').filter({ hasText: 'Invoiced' })).toContainText('2 of 3 reporting');
  await expect(page.locator('[data-home-error="paid"]')).toContainText('Synthetic paid outage');
  await expect(attention).toContainText('Publication gaps');
  await expect(attention).toContainText(missingCode);
  await expect(attention).toContainText('Some checks unavailable');
  await expect(attention).toContainText(/Some checks unavailable: Paid could not be confirmed|Some checks unavailable/);
  await expect(attention).not.toContainText('No current issues');
  await expect(exceptions).toContainText(`1 company missing at least one published measure: ${missingCode}`);
  await expect(exceptions).toContainText('Some checks unavailable — cannot confirm no issues: Paid could not be confirmed');
});

test('Home claims no current issues only when every required check succeeds', async ({ page }) => {
  await installHomeRoutes(page);
  await applyScope(page, { all: true });
  const attention = page.getByRole('region', { name: 'Needs attention' });
  await expect(attention).toContainText('No current issues in the published data for this selection.');
  await expect(attention).not.toContainText('Some checks unavailable');

  const fresh = await page.context().newPage();
  await installHomeRoutes(fresh, { incompleteUnpublished: true });
  await applyScope(fresh, { all: true });
  const freshAttention = fresh.getByRole('region', { name: 'Needs attention' });
  await expect(freshAttention).not.toContainText('No current issues');
  await expect(freshAttention).toContainText('Some checks unavailable');
  await expect(freshAttention).toContainText('cannot confirm no issues');
  await fresh.close();
});

// --- Compare companies ----------------------------------------------------

async function installCompareRoutes(page, options = {}) {
  const companies = options.companies ?? COMPANIES;
  await page.route('**/odata/v4/companies/myAccess()', (route) => json(route, { roles: ['DASH_Viewer'] }));
  await page.route('**/odata/v4/incomplete-origin/Coverage**', (route) => json(route, {
    error: { code: 'SourceNotPublished', message: 'Synthetic not published' },
  }, 424));
  await page.route('**/odata/v4/incomplete-origin/Groups**', (route) => json(route, {
    error: { code: 'SourceNotPublished', message: 'Synthetic not published' },
  }, 424));
  await page.route('**/odata/v4/companies/myCompanies()', async (route) => {
    if (options.hold?.active) await options.hold.wait;
    const rows = options.emptyAfter?.active ? [] : companies;
    await json(route, { value: rows });
  });
  await page.route('**/odata/v4/invoiced/summary**', (route) => json(route, {
    readiness: 'ready', version: 5, covered_from: '2026-01-01', covered_to: '2026-03-31', not_published: [],
    totals: [{ company_code: companies[0].code, basis: 'LOCAL', currency: companies[0].currency, origin: 'PO', total: '100.00', lines: 1 }],
  }));
  await page.route('**/odata/v4/invoiced/supplierSpend**', (route) => json(route, { version: 5, not_published: [], groups: [] }));
  await page.route('**/odata/v4/paid/summary**', (route) => json(route, {
    readiness: 'no-data', version: 6, covered_from: null, covered_to: null, not_published: [], totals: [],
  }));
  await page.route('**/odata/v4/committed/summary**', (route) => json(route, {
    readiness: 'no-data', version: 7, covered_from: null, covered_to: null, not_published: [], totals: [],
  }));
  await page.route('**/odata/v4/open-commitment/summary**', (route) => json(route, {
    readiness: 'no-data', version: 8, covered_from: null, covered_to: null, not_published: [], totals: [],
  }));
  await page.route(/\/odata\/v4\/fiscal-periods\/Periods(?:\?|$)/, (route) => json(route, { value: [] }));
  await page.route(/\/odata\/v4\/po-counts\/Companies(?:\?|$)/, (route) => json(route, { value: [] }));
  await page.route(/\/odata\/v4\/po-counts\/Vendors(?:\?|$)/, (route) => json(route, { value: [] }));
}

test('Compare scope text matches All, specific and empty selections without "No company selected"', async ({ page }) => {
  // All companies while the authorised list is still loading.
  const gate = { ...deferred(), active: false };
  await installCompareRoutes(page, { hold: gate });
  await applyScope(page, { all: true });
  gate.active = true;
  await page.evaluate(() => { globalThis.location.hash = '#/compare'; });
  await expect(page.getByRole('heading', { name: 'Compare companies', level: 1 })).toBeVisible();
  const band = page.locator('.scopeband');
  try {
    await expect(page.locator('.jo-title .jo-btn')).toContainText('All companies');
    await expect(band).toContainText('All companies · checking authorised companies…');
    await expect(band).not.toContainText('No company selected');
    await expect(page.getByRole('region', { name: 'Authorised companies' })).toContainText('Checking authorised companies…');
  } finally {
    gate.release();
  }
  await expect(band).toContainText(`All companies (${COMPANIES.length})`);
  await expect(band).not.toContainText('No company selected');

  // Specific multi-company selection with currency not settled yet.
  const explicit = await page.context().newPage();
  const explicitGate = { ...deferred(), active: false };
  await installCompareRoutes(explicit, { hold: explicitGate });
  await applyScope(explicit, { codes: [COMPANIES[0].code, COMPANIES[1].code] });
  explicitGate.active = true;
  // The published figures arrive while the company list is still held. One company's currency is then
  // known from its invoices and the other's is not, which must not read as two currencies. Waiting for
  // the last figures request makes that order certain instead of leaving it to timing.
  const figures = explicit.waitForResponse('**/odata/v4/invoiced/supplierSpend**');
  await explicit.evaluate(() => { globalThis.location.hash = '#/compare'; });
  try {
    await (await figures).finished();
    await explicit.evaluate(() => new Promise((done) => {
      globalThis.requestAnimationFrame(() => globalThis.requestAnimationFrame(done));
    }));
    await expect(explicit.getByRole('heading', { name: 'Compare companies', level: 1 })).toBeVisible();
    await expect(explicit.locator('.jo-title .jo-btn')).toContainText('2 companies');
    await expect(explicit.locator('.scopeband')).toContainText('2 companies selected · checking currency…');
    await expect(explicit.locator('.scopeband')).not.toContainText('No company selected');
  } finally {
    explicitGate.release();
  }
  await expect(explicit.locator('.scopeband')).toContainText('2 companies selected · EUR · same currency');
  await expect(explicit.locator('.scopeband')).not.toContainText('No company selected');
  await explicit.close();

  // No authorised companies for All: explicit empty/action, never a contradiction.
  const empty = await page.context().newPage();
  const emptyAfter = { active: false };
  await installCompareRoutes(empty, { emptyAfter });
  await applyScope(empty, { all: true });
  emptyAfter.active = true;
  await empty.evaluate(() => { globalThis.location.hash = '#/compare'; });
  await expect(empty.getByRole('heading', { name: 'Compare companies', level: 1 })).toBeVisible();
  const emptyBand = empty.locator('.scopeband');
  await expect(emptyBand).toContainText('All companies · no authorised companies');
  await expect(emptyBand).not.toContainText('No company selected');
  const noCompanies = empty.getByRole('region', { name: 'No authorised companies' });
  await expect(noCompanies).toContainText('No authorised companies for this selection');
  await expect(noCompanies).not.toContainText('No company selected');
  await expect(noCompanies.getByRole('button', { name: /Open company scope/ })).toBeVisible();
  await empty.close();
});

// --- PO Overview ----------------------------------------------------------

const PO_DATA = {
  counts: [{ version: 7, company_code: 'S001', date_from: '2026-01-01', date_to: '2026-03-31', po_headers: 2, po_lines: 5 }],
  commitment: [{ version: 11, company_code: 'S001', category: 'PO', basis: 'DOCUMENT', currency: 'EUR', open_commitment: '1.000000', line_count: 1 }],
  ageCoverage: [{ version: 12, company_code: 'S001', business_date: '2026-12-10', time_zone: 'Europe/London', metric_revision: 'open-ageing-v1', max_lookback_days: 730, categories: 'PO', included_states: 'OPEN', included_lines: 1, lines_outside_window: 0, lines_truncated: false }],
  ageGroups: [{ version: 12, company_code: 'S001', basis: 'DOCUMENT', currency: 'EUR', category: 'PO', bucket: '0-30', open_commitment: '1.000000', lines: 1 }],
  lifecycle: [{ version: 17, company_code: 'S001', group_kind: 'PO_LINE', category: 'PO', dimension: 'DELIVERY', status: 'DELIVERED', currency: 'EUR', line_count: 1, document_net: '1.000000000' }],
};

const REPORT_COMPANIES = [
  { code: 'S001', name: 'Synthetic Company 01', currency: 'EUR' },
  { code: 'S002', name: 'Synthetic Company 02', currency: 'EUR' },
];

async function installPoOverviewRoutes(page, handler) {
  await shellRoutes(page, [REPORT_COMPANIES[0]]);
  await page.route(/\/odata\/v4\/(po-counts|open-commitment|commitment-ageing|lifecycle)\//, async (route) => {
    const url = new URL(route.request().url());
    const segments = url.pathname.split('/').filter(Boolean);
    const entity = decodeURIComponent(segments.at(-1)).split('(')[0];
    const key = `${segments.at(-2)}/${entity}`;
    const handled = await handler({ route, key, url });
    if (handled) return;
    const map = {
      'po-counts/Companies': PO_DATA.counts,
      'open-commitment/Groups': PO_DATA.commitment,
      'commitment-ageing/Coverage': PO_DATA.ageCoverage,
      'commitment-ageing/Groups': PO_DATA.ageGroups,
      'lifecycle/Statuses': PO_DATA.lifecycle,
    };
    await json(route, { value: map[key] ?? [] });
  });
}

async function openPoOverview(page) {
  await applyScope(page, { codes: ['S001'] });
  await page.evaluate(() => { globalThis.location.hash = '#/report/po-overview'; });
  await expect(page.getByRole('region', { name: 'PO Overview' })).toBeVisible();
}

test('PO Overview shows Checking services instead of 0 / 4 until all four services settle', async ({ page }) => {
  const gate = deferred();
  let held = false;
  let released = false;
  await installPoOverviewRoutes(page, async ({ route, key }) => {
    if (key === 'po-counts/Companies') {
      if (!released) {
        held = true;
        await gate.wait;
        released = true;
      }
      await json(route, { value: PO_DATA.counts });
      return true;
    }
    return false;
  });
  await openPoOverview(page);
  await expect.poll(() => held).toBe(true);
  const panel = page.getByRole('region', { name: 'PO Overview' });
  const figure = panel.getByRole('figure', { name: 'PO Overview figure' });
  try {
    await expect(figure.getByRole('status').first()).toContainText('Checking services…');
    await expect(figure).not.toContainText('0 / 4');
    await expect(figure.locator('.po-overview-figure-state[data-service-state="loading"]')).toHaveCount(1);
  } finally {
    gate.release();
  }
  await expect(figure.locator('.po-overview-figure-value')).toHaveText('4 / 4');
  await expect(figure.locator('.po-overview-figure-state[data-service-state="ready"]')).toContainText('Ready: all four services published under known versions.');
  await expect(figure).toContainText('Version 7');
  await expect(figure).toContainText('Version 17');
});

test('PO Overview settled states distinguish ready, partial, failed and unpublished', async ({ page }) => {
  // Partial: one service failed, three ready; exports stay independent.
  await installPoOverviewRoutes(page, async ({ route, key }) => {
    if (key === 'open-commitment/Groups') {
      await json(route, { error: { message: 'Synthetic open commitment outage' } }, 503);
      return true;
    }
    return false;
  });
  await openPoOverview(page);
  let panel = page.getByRole('region', { name: 'PO Overview' });
  let figure = panel.getByRole('figure', { name: 'PO Overview figure' });
  await expect(figure.locator('.po-overview-figure-value')).toHaveText('3 / 4');
  await expect(figure.locator('.po-overview-figure-state')).toContainText('Partial: 3 of 4 published');
  await expect(figure.locator('.po-overview-figure-state')).toHaveAttribute('data-service-state', 'partial');
  await expect(figure).toContainText('1 failed');
  await expect(figure.locator('.po-overview-figure-facts')).toContainText('Failed');
  await expect(panel.getByRole('region', { name: 'Open Commitment' }).getByRole('alert')).toContainText('Synthetic open commitment outage');
  await expect(panel.getByRole('region', { name: 'PO count coverage' }).getByText(/^Service version 7/)).toBeVisible();

  // All failed: counts returns HTML 200 (malformed), the other three return 503 JSON.
  const failed = await page.context().newPage();
  await installPoOverviewRoutes(failed, async ({ route, key }) => {
    if (key === 'po-counts/Companies') {
      await html(route, '<!doctype html><html><body>Synthetic gateway page</body></html>', 200);
      return true;
    }
    if (['open-commitment/Groups', 'commitment-ageing/Coverage', 'lifecycle/Statuses'].includes(key)) {
      await json(route, { error: { message: 'Synthetic service failure' } }, 503);
      return true;
    }
    return false;
  });
  await openPoOverview(failed);
  panel = failed.getByRole('region', { name: 'PO Overview' });
  figure = panel.getByRole('figure', { name: 'PO Overview figure' });
  await expect(figure.locator('.po-overview-figure-value')).toHaveText('0 / 4');
  await expect(figure.locator('.po-overview-figure-state')).toContainText('Failed:');
  await expect(figure.locator('.po-overview-figure-state')).toHaveAttribute('data-service-state', 'failed');
  await expect(figure.locator('.po-overview-figure-facts')).toContainText('Failed');
  const countsCard = panel.getByRole('region', { name: 'PO count coverage' });
  await expect(countsCard.getByRole('alert')).toContainText('unexpected response instead of JSON');
  await expect(countsCard).not.toContainText('Unexpected token');
  await expect(countsCard).not.toContainText('doctype');
  await failed.close();

  // All unpublished: 0 / 4 is valid after all four settled as not published.
  const unpublished = await page.context().newPage();
  await installPoOverviewRoutes(unpublished, async ({ route }) => {
    await json(route, { error: { code: 'SourceNotPublished', message: 'Not published for this selection' } }, 424);
    return true;
  });
  await openPoOverview(unpublished);
  panel = unpublished.getByRole('region', { name: 'PO Overview' });
  figure = panel.getByRole('figure', { name: 'PO Overview figure' });
  await expect(figure.locator('.po-overview-figure-value')).toHaveText('0 / 4');
  await expect(figure.locator('.po-overview-figure-state')).toContainText('Not published:');
  await expect(figure.locator('.po-overview-figure-state')).toHaveAttribute('data-service-state', 'unpublished');
  for (const cardName of ['PO count coverage', 'Open Commitment', 'Age of open POs', 'Lifecycle statuses']) {
    const card = panel.getByRole('region', { name: cardName });
    await expect(card.getByText('Not published for this selection', { exact: true })).toBeVisible();
    await expect(card).not.toContainText('Not loaded yet');
    await expect(card.getByRole('alert')).toHaveCount(0);
  }
  await expect(panel.getByRole('button', { name: 'CSV' })).toHaveCount(0);
  await unpublished.close();
});

// --- People / Payables Ageing / Down Payment Chains / Chain List ----------

async function reportModeRoutes(page, paths, mode, bodies) {
  await shellRoutes(page, REPORT_COMPANIES);
  for (const path of paths) {
    await page.route(new RegExp(`/odata/v4/${path}(?:\\?|$)`), async (route) => {
      if (mode() === 'unpublished') {
        await json(route, { error: { code: 'SourceNotPublished', message: 'Not published for this selection' } }, 424);
        return;
      }
      if (mode() === 'empty') {
        const url = new URL(route.request().url());
        const body = { value: [] };
        if (url.searchParams.get('$count') === 'true') body['@odata.count'] = 0;
        await json(route, body);
        return;
      }
      if (mode() === 'zero') {
        await json(route, { value: bodies.zero(route) });
        return;
      }
      if (mode() === 'server') {
        await json(route, { error: { message: 'Synthetic outage' } }, 503);
        return;
      }
      if (mode() === 'html') {
        await html(route, '<!doctype html><html><body>Synthetic gateway sign-in page</body></html>', 200);
        return;
      }
      await json(route, { value: [] });
    });
  }
}

async function openReport(page, hash, codes = ['S001', 'S002']) {
  await applyScope(page, { codes });
  await page.evaluate((value) => { globalThis.location.hash = value; }, hash);
}

test('People distinguishes 424 unpublished, empty, real zero, 500 outage and HTML response', async ({ page }) => {
  let mode = 'unpublished';
  await reportModeRoutes(page, ['people/Coverage', 'people/Groups'], () => mode, {
    zero: (route) => {
      const url = new URL(route.request().url());
      if (url.pathname.endsWith('/Coverage')) {
        return [{
          version: 7, company_code: 'S001', date_from: '2026-01-01', date_to: '2026-01-31',
          state: 'available', documents: 0, unclassified_documents: 0, reason: '',
        }];
      }
      return [{
        version: 7, company_code: 'S001', document_kind: 'PO', classification: 'BUSINESS',
        currency_code: 'EUR', amount_text: '0.00', documents: 0,
      }];
    },
  });
  await openReport(page, '#/report/people');
  const panel = page.getByRole('region', { name: 'People report' });
  await expect(panel.getByText('Not published for this selection', { exact: true })).toBeVisible();
  await expect(panel.getByText(/SourceNotPublished/)).toHaveCount(0);
  // AUD-26: plain wording; no code or status on a business screen.
  await expect(panel).toContainText('Ask your dashboard administrator');
  await expect(panel).not.toContainText('HTTP 424');
  await expect(panel).not.toContainText('Not loaded yet');
  await expect(panel).not.toContainText('No published data is available');
  await expect(panel.getByRole('table')).toHaveCount(0);
  await expect(panel.getByRole('alert')).toHaveCount(0);

  mode = 'empty';
  await page.goto('/#/home-classic');
  await openReport(page, '#/report/people');
  await expect(panel.getByText('No row version was returned for this company scope. Publication state is unknown.')).toBeVisible();
  await expect(panel.getByText('No coverage rows were returned for this company scope. Publication state is unknown.')).toBeVisible();
  await expect(panel.getByText('Not published for this selection', { exact: true })).toHaveCount(0);

  mode = 'zero';
  await page.goto('/#/home-classic');
  await openReport(page, '#/report/people');
  const coverage = panel.getByRole('region', { name: 'People coverage table' });
  await expect(panel.getByText('Data version 7')).toBeVisible();
  await expect(coverage.getByRole('row', { name: /S001.*available.*0.*0/ })).toBeVisible();
  await panel.getByRole('tab', { name: 'Rows' }).click();
  const groups = panel.getByRole('region', { name: 'People groups table' });
  await expect(groups.getByRole('row', { name: /S001 PO BUSINESS EUR .*: EUR 0\.00;.*exact source 0\.00 0$/ })).toBeVisible();
  await expect(panel.getByText('Not published for this selection', { exact: true })).toHaveCount(0);

  mode = 'server';
  await page.goto('/#/home-classic');
  await openReport(page, '#/report/people');
  const error = panel.getByRole('alert');
  await expect(error).toContainText('People could not be loaded: Synthetic outage.');
  await expect(error.getByRole('button', { name: 'Refresh report' })).toBeVisible();
  await expect(error).not.toContainText('Not published');
  await expect(panel.getByText('Not published for this selection', { exact: true })).toHaveCount(0);

  mode = 'html';
  await page.goto('/#/home-classic');
  await openReport(page, '#/report/people');
  const htmlError = panel.getByRole('alert');
  await expect(htmlError).toContainText('unexpected response instead of JSON');
  await expect(htmlError).not.toContainText('Unexpected token');
  await expect(htmlError).not.toContainText('doctype');
  await expect(panel.getByText('Not published for this selection', { exact: true })).toHaveCount(0);
});

test('Payables Ageing distinguishes 424 unpublished, empty, real zero, 500 outage and HTML response', async ({ page }) => {
  let mode = 'unpublished';
  await reportModeRoutes(page, ['payables-ageing/Coverage', 'payables-ageing/Groups'], () => mode, {
    zero: (route) => {
      const url = new URL(route.request().url());
      if (url.pathname.endsWith('/Coverage')) {
        return [{
          version: 12, company_code: 'S001', basis: 'DOCUMENT', currency: 'EUR', age_basis: 'posting_date', as_of: '2026-06-30',
          source_rows: 0, open_rows: 0, cleared_rows: 0, eligible_rows: 0, zero_open_rows: 0,
        }];
      }
      return [{
        version: 12, company_code: 'S001', basis: 'DOCUMENT', currency: 'EUR', bucket: '0-30',
        age_basis: 'posting_date', as_of: '2026-06-30', total_text: '0.00', line_count: 0,
      }];
    },
  });
  await openReport(page, '#/report/payables-ageing');
  const panel = page.getByRole('region', { name: 'Payables Ageing report' });
  await expect(panel.getByText('Not published for this selection', { exact: true })).toBeVisible();
  await expect(panel.getByText(/SourceNotPublished/)).toHaveCount(0);
  // AUD-26: plain wording; no code or status on a business screen.
  await expect(panel).toContainText('Ask your dashboard administrator');
  await expect(panel).not.toContainText('HTTP 424');
  await expect(panel).not.toContainText('Not loaded yet');
  await expect(panel).not.toContainText('No published data is available');
  await expect(panel.getByRole('table')).toHaveCount(0);
  await expect(panel.getByRole('alert')).toHaveCount(0);
  await panel.getByRole('tab', { name: 'Exports' }).click();
  await expect(panel.getByText('Not published for this selection', { exact: true }).last()).toBeVisible();
  await expect(panel.getByText(/Exports are not available for Payables Ageing/)).toBeVisible();
  await expect(panel.getByRole('button', { name: /CSV|Excel/ })).toHaveCount(0);

  mode = 'empty';
  await page.goto('/#/home-classic');
  await openReport(page, '#/report/payables-ageing');
  await expect(panel.getByText(/No row version was returned/).first()).toBeVisible();
  await expect(panel.getByText(/No coverage rows were returned for this company scope/)).toBeVisible();
  await expect(panel.getByText('Not published for this selection', { exact: true })).toHaveCount(0);

  mode = 'zero';
  await page.goto('/#/home-classic');
  await openReport(page, '#/report/payables-ageing');
  await expect(panel.getByText('Data version 12', { exact: true })).toBeVisible();
  await expect(panel.getByRole('region', { name: 'Payables Ageing coverage table' })
    .getByRole('row', {
      name: /S001 DOCUMENT EUR posting_date 30 Jun 2026 Source rows: 0;.*Open rows: 0;.*Cleared rows: 0;.*Eligible rows: 0;.*Zero open rows: 0;/,
    })).toBeVisible();
  await panel.getByRole('tab', { name: 'Rows' }).click();
  await expect(panel.getByRole('region', { name: 'Payables Ageing groups table' })
    .getByRole('row', {
      name: /S001 DOCUMENT EUR 0-30 posting_date 30 Jun 2026 Open amount: EUR 0\.00;.*exact source 0\.00 Lines: 0;.*exact source 0$/,
    })).toBeVisible();
  await expect(panel.getByText(/Empty rows do not establish/)).toHaveCount(0);

  mode = 'server';
  await page.goto('/#/home-classic');
  await openReport(page, '#/report/payables-ageing');
  const error = panel.getByRole('alert');
  await expect(error).toContainText('Payables Ageing could not be loaded: Synthetic outage.');
  await expect(error.getByRole('button', { name: 'Retry report' })).toBeVisible();
  await expect(error).not.toContainText('Not published');
  await expect(panel.getByText('Not published for this selection', { exact: true })).toHaveCount(0);

  mode = 'html';
  await page.goto('/#/home-classic');
  await openReport(page, '#/report/payables-ageing');
  const htmlError = panel.getByRole('alert');
  await expect(htmlError).toContainText('unexpected response instead of JSON');
  await expect(htmlError).not.toContainText('Unexpected token');
  await expect(htmlError).not.toContainText('doctype');
  await expect(panel.getByText('Not published for this selection', { exact: true })).toHaveCount(0);
});

test('Down Payment Chains distinguishes 424 unpublished, empty, real zero, 500 outage and HTML response', async ({ page }) => {
  let mode = 'unpublished';
  await reportModeRoutes(page, ['down-payment-chains/Coverage', 'down-payment-chains/Groups'], () => mode, {
    zero: (route) => {
      const url = new URL(route.request().url());
      if (url.pathname.endsWith('/Coverage')) {
        return [{
          version: 11, company_code: 'S001', period_from: '2026-01-01', period_through: '2026-03-31',
          running_from: '2026-01-01', running_through: '2026-03-31', chain_rows: 0, document_rows: 0, segment_rows: 0,
        }];
      }
      return [{
        version: 11, company_code: 'S001', currency: 'EUR', certified_period: '0.000000', certified_running_total: '0.000000',
        awaiting_release: '0.000000', released: '0.000000', payable: '0.000000', retention_held: '0.000000',
        paid: '0.000000', still_to_pay: '0.000000', reconciliation_verdict: 'matched',
        awaiting_ledger: '0.000000', awaiting_control: '0.000000', awaiting_difference: '0.000000', awaiting_verdict: 'matched',
        retention_ledger: '0.000000', retention_control: '0.000000', retention_difference: '0.000000', retention_verdict: 'matched',
        contributing_row_keys: '[]',
      }];
    },
  });
  await openReport(page, '#/report/down-payment-summary');
  const panel = page.getByRole('region', { name: 'Down Payment Chains summary' });
  await expect(panel.getByText('Not published for this selection', { exact: true })).toBeVisible();
  // AUD-26: the summary gives the reason in plain words, without the service code.
  await expect(panel.getByText(/shared with the Down Payment Chain List/)).toBeVisible();
  await expect(panel).not.toContainText('Not loaded yet');
  await expect(panel).not.toContainText('No published data is available');
  await expect(panel.getByRole('table')).toHaveCount(0);
  await expect(panel.getByRole('alert')).toHaveCount(0);
  await expect(panel.getByRole('group', { name: /Export Down Payment Chains/ })).toHaveCount(0);

  mode = 'empty';
  await page.goto('/#/home-classic');
  await openReport(page, '#/report/down-payment-summary');
  await expect(panel.getByText(/No row version was returned/)).toBeVisible();
  await expect(panel.getByText(/No coverage rows were returned/)).toBeVisible();
  await expect(panel.getByText(/No group rows were returned/)).toBeVisible();
  await expect(panel.getByText('Not published for this selection', { exact: true })).toHaveCount(0);

  mode = 'zero';
  await page.goto('/#/home-classic');
  await openReport(page, '#/report/down-payment-summary');
  await expect(panel.getByText('Data version 11', { exact: true })).toBeVisible();
  await expect(panel.getByRole('region', { name: 'Down Payment Chains coverage table' })
    .getByRole('row', {
      name: /S001 1 Jan 2026 31 Mar 2026 1 Jan 2026 31 Mar 2026 Chains: 0;.*exact source 0 Documents: 0;.*exact source 0 Segments: 0;.*exact source 0$/,
    })).toBeVisible();
  await expect(panel.getByRole('region', { name: 'Down Payment Chains amounts table' })
    .getByRole('row', {
      name: /S001 EUR Certified this period: EUR 0\.00;.*exact source 0\.000000 Certified running total: EUR 0\.00;.*exact source 0\.000000 Awaiting release: EUR 0\.00;.*exact source 0\.000000 /,
    })).toBeVisible();
  await expect(panel.getByText(/No group rows were returned/)).toHaveCount(0);

  mode = 'server';
  await page.goto('/#/home-classic');
  await openReport(page, '#/report/down-payment-summary');
  const error = panel.getByRole('alert');
  await expect(error).toContainText('Down Payment Chains summary could not be loaded: Synthetic outage.');
  await expect(error).not.toContainText('could not be loaded or exported');
  await expect(error.getByRole('button', { name: 'Retry summary' })).toBeVisible();
  await expect(panel.getByText('Not published for this selection', { exact: true })).toHaveCount(0);

  mode = 'html';
  await page.goto('/#/home-classic');
  await openReport(page, '#/report/down-payment-summary');
  const htmlError = panel.getByRole('alert');
  await expect(htmlError).toContainText('unexpected response instead of JSON');
  await expect(htmlError).not.toContainText('Unexpected token');
  await expect(htmlError).not.toContainText('doctype');
  await expect(panel.getByText('Not published for this selection', { exact: true })).toHaveCount(0);
});

test('Down Payment Chain List distinguishes 424 unpublished, empty, real zero, 500 outage and HTML response', async ({ page }) => {
  let mode = 'unpublished';
  await reportModeRoutes(page, ['down-payment-chains/Chains'], () => mode, {
    zero: () => [{
      version: 11, company_code: 'S001', currency: 'EUR', chain_id: 'C100',
      purchase_order: '4500001', purchase_order_item: '10', vendor_code: 'V001', flags: '[]',
      certified_period: '0.000000', certified_running_total: '0.000000', awaiting_release: '0.000000',
      released: '0.000000', payable: '0.000000', retention_held: '0.000000', paid: '0.000000',
      still_to_pay: '0.000000', contributing_row_keys: '[]',
    }],
  });
  await openReport(page, '#/report/dpc-chain-list');
  const panel = page.getByRole('region', { name: 'Down Payment Chain List', exact: true });
  await expect(panel.getByText('Not published for this selection', { exact: true })).toBeVisible();
  await expect(panel.getByText(/SourceNotPublished/)).toHaveCount(0);
  await expect(panel.getByText(/shared with the Down Payment Chains summary/)).toBeVisible();
  await expect(panel).not.toContainText('Not loaded yet');
  await expect(panel).not.toContainText('No published data is available');
  await expect(panel.getByRole('table')).toHaveCount(0);
  await expect(panel.getByRole('group', { name: 'Export Down Payment Chain List' })).toHaveCount(0);
  await expect(panel.getByRole('alert')).toHaveCount(0);
  await expect(panel.getByRole('button', { name: 'Refresh list' })).toHaveCount(0);

  mode = 'empty';
  await page.goto('/#/home-classic');
  await openReport(page, '#/report/dpc-chain-list');
  await expect(panel.getByText(/No row version was returned/)).toBeVisible();
  await expect(panel.getByText('No rows currently loaded; absence does not establish zero.')).toBeVisible();
  await expect(panel.getByText(/No chain rows were returned/)).toBeVisible();
  await expect(panel.getByText('Not published for this selection', { exact: true })).toHaveCount(0);

  mode = 'zero';
  await page.goto('/#/home-classic');
  await openReport(page, '#/report/dpc-chain-list');
  await expect(panel.locator('.dpcl-version')).toHaveText('Data version 11 · first page bounded to 200 rows');
  await expect(panel.getByRole('row', {
    name: /S001 EUR C100 4500001 10 V001 Certified this period: EUR 0\.00;.*exact source 0\.000000 Certified running total: EUR 0\.00;.*exact source 0\.000000 /,
  })).toBeVisible();
  await expect(panel.getByText(/No chain rows were returned/)).toHaveCount(0);

  mode = 'server';
  await page.goto('/#/home-classic');
  await openReport(page, '#/report/dpc-chain-list');
  const error = panel.getByRole('alert');
  await expect(error).toContainText('The chain list could not be loaded: Synthetic outage.');
  await expect(error.getByRole('button', { name: 'Retry list' })).toBeVisible();
  await expect(panel.getByText('Not published for this selection', { exact: true })).toHaveCount(0);

  mode = 'html';
  await page.goto('/#/home-classic');
  await openReport(page, '#/report/dpc-chain-list');
  const htmlError = panel.getByRole('alert');
  await expect(htmlError).toContainText('unexpected response instead of JSON');
  await expect(htmlError).not.toContainText('Unexpected token');
  await expect(htmlError).not.toContainText('doctype');
  await expect(panel.getByText('Not published for this selection', { exact: true })).toHaveCount(0);
});

test('home and touched report states pass axe while showing partial and unavailable states', async ({ page }) => {
  await installHomeRoutes(page, { fail: 'paid', missing: [COMPANIES[1].code] });
  await applyScope(page, { all: true });
  await page.addScriptTag({ content: axe.source });
  const home = page.getByRole('region', { name: 'Home' });
  const homeViolations = await home.evaluate(async (element) => (await element.ownerDocument.defaultView.axe.run(element))
    .violations.map(({ id, impact, help }) => ({ id, impact, help })));
  expect(homeViolations).toEqual([]);

  let mode = 'unpublished';
  await reportModeRoutes(page, ['people/Coverage', 'people/Groups'], () => mode, { zero: () => [] });
  await page.goto('/#/home-classic');
  await openReport(page, '#/report/people', ['C001', 'C002']);
  mode = 'unpublished';
  const people = page.getByRole('region', { name: 'People report' });
  await page.addScriptTag({ content: axe.source });
  const violations = await people.evaluate(async (element) => (await element.ownerDocument.defaultView.axe.run(element))
    .violations.map(({ id, impact, help }) => ({ id, impact, help })));
  expect(violations).toEqual([]);
});
