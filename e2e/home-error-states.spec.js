import { expect, test } from '@playwright/test';
import axe from 'axe-core';

// Focused Home error-state coverage: a failed Financials source offers an
// accessible retry that re-requests only that source, and a revoked 401/403
// permission failure shows a role-safe access-denied state without stale data.
// All fixtures are synthetic; no SAP or real business data is used.

const invoice = {
  readiness: 'ready', version: 21, covered_from: '2026-01-01', covered_to: '2026-03-31', not_published: [],
  totals: [
    { company_code: 'S001', basis: 'LOCAL', currency: 'EUR', origin: 'PO', total: '100.00', lines: 1 },
  ],
};
const paid = {
  readiness: 'ready', version: 31, covered_from: '2026-01', covered_to: '2026-03', not_published: [],
  totals: [
    { company_code: 'S001', basis: 'LOCAL', currency: 'EUR', total: '10.000', lines: 1 },
  ],
};
const committed = {
  readiness: 'ready', version: 33, covered_from: '2026-01-01', covered_to: '2026-03-31', not_published: [],
  totals: [
    { company_code: 'S001', basis: 'LOCAL', currency: 'EUR', total: '40.000', lines: 1 },
  ],
};
const openSummary = {
  readiness: 'ready', version: 34, covered_from: null, covered_to: null, not_published: [],
  totals: [
    { company_code: 'S001', basis: 'LOCAL', currency: 'EUR', total: '30.000', lines: 1 },
  ],
};
const supplier = {
  version: 21,
  not_published: [],
  groups: [
    {
      company_code: 'S001', basis: 'LOCAL', currency: 'EUR', invoiced: '100.00',
      buckets: [{ bucket: 'CREDITOR', amount: '100.00' }],
    },
  ],
};
const fiscalRows = [
  {
    version: 7, company_code: 'S001', fiscal_year: '2026', fiscal_period: 1, basis: 'LOCAL',
    currency: 'EUR', origin: 'PO', total: '100.00', lines: 1,
  },
];
const companyRows = [
  { code: 'S001', name: 'Synthetic Company 01', currency: 'EUR' },
  { code: 'S002', name: 'Synthetic Company 02', currency: 'EUR' },
];
const poCompanies = [
  { version: 8, company_code: 'S001', date_from: '2026-01-01', date_to: '2026-03-31', po_headers: 10, po_lines: 25 },
];
const poVendors = [
  {
    version: 8, company_code: 'S001', date_from: '2026-01-01', date_to: '2026-03-31',
    vendor_code: '0001', vendor_name: 'Synthetic Supplier 01', currency: 'EUR', po_count: 7,
  },
];

async function serve(route, body) {
  if (body?.status) {
    await route.fulfill({ status: body.status, contentType: 'application/json', body: JSON.stringify(body.json) });
  } else {
    await route.fulfill({ json: body });
  }
}

async function installRoutes(page, options = {}) {
  const counts = {
    invoiceSummary: 0, supplierSpend: 0, paid: 0, committed: 0, open: 0,
    fiscal: 0, poCompanies: 0, poVendors: 0, companies: 0,
  };
  const handle = async (route) => (options.handle ? options.handle(route, counts) : false);
  await page.route('**/odata/v4/companies/myCompanies()', async (route) => {
    counts.companies += 1;
    if (await handle(route)) return;
    await route.fulfill({ json: { value: companyRows } });
  });
  await page.route('**/odata/v4/invoiced/summary**', async (route) => {
    counts.invoiceSummary += 1;
    if (await handle(route)) return;
    await serve(route, invoice);
  });
  await page.route('**/odata/v4/invoiced/supplierSpend**', async (route) => {
    counts.supplierSpend += 1;
    if (await handle(route)) return;
    await serve(route, supplier);
  });
  await page.route('**/odata/v4/paid/summary**', async (route) => {
    counts.paid += 1;
    if (await handle(route)) return;
    await serve(route, paid);
  });
  await page.route('**/odata/v4/committed/summary**', async (route) => {
    counts.committed += 1;
    if (await handle(route)) return;
    await serve(route, committed);
  });
  await page.route('**/odata/v4/open-commitment/summary**', async (route) => {
    counts.open += 1;
    if (await handle(route)) return;
    await serve(route, openSummary);
  });
  await page.route(/\/odata\/v4\/fiscal-periods\/Periods(?:\?|$)/, async (route) => {
    counts.fiscal += 1;
    if (await handle(route)) return;
    const url = new URL(route.request().url());
    const companies = url.searchParams.get('companies');
    const selected = !companies || companies === 'all'
      ? fiscalRows
      : fiscalRows.filter((row) => companies.split(',').includes(row.company_code));
    await route.fulfill({ json: { value: selected } });
  });
  await page.route(/\/odata\/v4\/po-counts\/Companies(?:\?|$)/, async (route) => {
    counts.poCompanies += 1;
    if (await handle(route)) return;
    await route.fulfill({ json: { value: poCompanies } });
  });
  await page.route(/\/odata\/v4\/po-counts\/Vendors(?:\?|$)/, async (route) => {
    counts.poVendors += 1;
    if (await handle(route)) return;
    await route.fulfill({ json: { value: poVendors } });
  });
  return counts;
}

function pathOf(route) {
  return decodeURIComponent(new URL(route.request().url()).pathname);
}

async function openHome(page) {
  await page.goto('/');
  await expect(page.getByText('Unaudited management information')).toBeVisible();
  const bar = page.getByRole('region', { name: 'Report filters' });
  await expect(bar).toBeVisible();
  await bar.getByRole('button', { name: 'Edit filters' }).click();
  const dialog = page.getByRole('dialog', { name: 'Dashboard filters' });
  await expect(dialog).toBeVisible();
  await dialog.getByRole('radio', { name: 'Selected companies' }).check();
  await dialog.getByRole('checkbox', { name: 'S001' }).check();
  await dialog.getByLabel('Period').selectOption('Custom');
  await dialog.getByLabel('Posted from').fill('2026-01-01');
  await dialog.getByLabel('Posted to').fill('2026-03-31');
  await dialog.getByRole('button', { name: 'Apply filters' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Business overview' })).toBeVisible();
}

async function reapplyScope(page) {
  const bar = page.getByRole('region', { name: 'Report filters' });
  await bar.getByRole('button', { name: 'Edit filters' }).click();
  const dialog = page.getByRole('dialog', { name: 'Dashboard filters' });
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: 'Apply filters' }).click();
  await expect(dialog).toHaveCount(0);
}

function finance(page) {
  return page.getByRole('region', { name: 'Financials', exact: true });
}

function moneyCard(page, label) {
  return finance(page).locator('.jo-moneycard').filter({ hasText: label });
}

test('Financials 503 offers an accessible retry that re-requests only the failed Invoiced source', async ({ page }) => {
  let failSummary = true;
  const counts = await installRoutes(page, {
    handle: async (route) => {
      if (!failSummary || !pathOf(route).includes('/invoiced/summary(')) return false;
      await serve(route, { status: 503, json: { error: { message: 'Synthetic temporary outage' } } });
      return true;
    },
  });
  await openHome(page);

  const invoicedCard = moneyCard(page, 'Invoiced');
  const committedCard = moneyCard(page, 'Committed');
  const notice = page.locator('[data-home-error="invoiced"]');
  await expect(notice).toBeVisible();
  await expect(notice).toContainText('Invoiced could not be loaded: Synthetic temporary outage.');
  await expect(notice).toContainText(/could not be loaded/i);
  // Honest error state: no fabricated figure, and unrelated panels stay usable.
  await expect(invoicedCard.locator('b')).toHaveText('—');
  await expect(invoicedCard).toContainText('Could not be loaded');
  await expect(committedCard).toContainText('EUR 40.00');
  await expect(finance(page)).not.toContainText(/EUR\s*0\.00/);

  const retry = notice.getByRole('button', { name: /retry/i });
  await expect(retry).toBeVisible();
  await page.addScriptTag({ content: axe.source });
  const home = page.getByRole('region', { name: 'Business overview' });
  const violations = await home.evaluate(async (el) => (await axe.run(el)).violations
    .map(({ id, impact, help }) => ({ id, impact, help })));
  expect(violations).toEqual([]);

  expect(counts.invoiceSummary).toBe(1);
  expect(counts.supplierSpend).toBe(0);
  expect(counts.paid).toBe(1);
  expect(counts.committed).toBe(1);
  expect(counts.open).toBe(1);
  expect(counts.fiscal).toBe(1);
  expect(counts.poCompanies).toBe(1);
  expect(counts.poVendors).toBe(1);
  const before = { ...counts };

  failSummary = false;
  await retry.click();
  await expect(invoicedCard).toContainText('EUR 100.00');
  await expect(notice).toHaveCount(0);
  // Only the failed Invoiced summary and its pinned supplier breakdown reload.
  expect(counts.invoiceSummary).toBe(before.invoiceSummary + 1);
  expect(counts.supplierSpend).toBe(before.supplierSpend + 1);
  expect(counts.paid).toBe(before.paid);
  expect(counts.committed).toBe(before.committed);
  expect(counts.open).toBe(before.open);
  expect(counts.fiscal).toBe(before.fiscal);
  expect(counts.poCompanies).toBe(before.poCompanies);
  expect(counts.poVendors).toBe(before.poVendors);
});

test('Financials 409 version conflict shows Refresh and reloads only Invoiced after the change', async ({ page }) => {
  let conflict = true;
  const counts = await installRoutes(page, {
    handle: async (route) => {
      if (!conflict || !pathOf(route).includes('/invoiced/summary(')) return false;
      await serve(route, { status: 409, json: { error: { code: 'VersionChanged', message: 'The published version changed' } } });
      return true;
    },
  });
  await openHome(page);

  const invoicedCard = moneyCard(page, 'Invoiced');
  const notice = page.locator('[data-home-error="invoiced"]');
  await expect(notice).toContainText(/version changed/i);
  await expect(notice).toContainText(/previous values are withheld/i);
  await expect(invoicedCard.locator('b')).toHaveText('—');
  await expect(finance(page)).not.toContainText('EUR 100.00');
  const refresh = notice.getByRole('button', { name: /refresh/i });
  await expect(refresh).toBeVisible();
  const before = { ...counts };

  conflict = false;
  await refresh.click();
  await expect(invoicedCard).toContainText('EUR 100.00');
  await expect(notice).toHaveCount(0);
  expect(counts.invoiceSummary).toBe(before.invoiceSummary + 1);
  expect(counts.supplierSpend).toBe(before.supplierSpend + 1);
  expect(counts.paid).toBe(before.paid);
  expect(counts.committed).toBe(before.committed);
  expect(counts.open).toBe(before.open);
  expect(counts.fiscal).toBe(before.fiscal);
  expect(counts.poCompanies).toBe(before.poCompanies);
  expect(counts.poVendors).toBe(before.poVendors);
});

test('403 access denial shows a role-safe denied state without stale values and recovers on retry', async ({ page }) => {
  let revoked = false;
  const counts = await installRoutes(page, {
    handle: async (route) => {
      if (!revoked || !pathOf(route).includes('/invoiced/')) return false;
      await serve(route, {
        status: 403,
        json: { error: { code: 'Forbidden', message: 'Restricted company Secret Client Ltd detail-secret-id' } },
      });
      return true;
    },
  });
  await openHome(page);
  const invoicedCard = moneyCard(page, 'Invoiced');
  const committedCard = moneyCard(page, 'Committed');
  await expect(invoicedCard).toContainText('EUR 100.00');

  revoked = true;
  await reapplyScope(page);
  const notice = page.locator('[data-home-error="invoiced"]');
  await expect(notice).toBeVisible();
  await expect(notice).toContainText(/access denied|not permitted|no access|forbidden|403/i);
  await expect(notice).toContainText('You do not have permission to view this data.');
  await expect(invoicedCard.locator('b')).toHaveText('—');
  await expect(finance(page)).not.toContainText('EUR 100.00');
  await expect(finance(page)).not.toContainText(/EUR\s*0\.00/);
  await expect(committedCard).toContainText('EUR 40.00');
  const main = page.locator('#main-content');
  await expect(main).not.toContainText('Secret Client Ltd');
  await expect(main).not.toContainText('detail-secret-id');
  await expect(main).not.toContainText('EUR 100.00');

  await page.addScriptTag({ content: axe.source });
  const deniedViolations = await page.getByRole('region', { name: 'Business overview' }).evaluate(async (el) => (
    await axe.run(el)
  ).violations.map(({ id, impact, help }) => ({ id, impact, help })));
  expect(deniedViolations).toEqual([]);

  const retry = notice.getByRole('button', { name: /retry/i });
  await expect(retry).toBeVisible();
  const afterDenied = { ...counts };
  await retry.click();
  await expect.poll(() => counts.invoiceSummary).toBe(afterDenied.invoiceSummary + 1);
  // Still denied: the state stays explicit and no cached amount returns.
  await expect(notice).toBeVisible();
  await expect(main).not.toContainText('EUR 100.00');
  expect(counts.committed).toBe(afterDenied.committed);
  const afterDeniedRetry = { ...counts };

  revoked = false;
  await retry.click();
  await expect(invoicedCard).toContainText('EUR 100.00');
  await expect(notice).toHaveCount(0);
  expect(counts.invoiceSummary).toBe(afterDeniedRetry.invoiceSummary + 1);
  expect(counts.supplierSpend).toBe(afterDeniedRetry.supplierSpend + 1);
  expect(counts.committed).toBe(afterDeniedRetry.committed);
  expect(counts.paid).toBe(afterDeniedRetry.paid);
});

// AUD-62: an ended session asks to sign in again; "Access denied" is kept for 403.
test('401 asks to sign in again and shows nothing restricted', async ({ page }) => {
  await installRoutes(page, {
    handle: async (route) => {
      if (!pathOf(route).includes('/invoiced/summary(')) return false;
      await serve(route, {
        status: 401,
        json: { error: { code: 'Unauthorized', message: 'Restricted company Secret Client Ltd detail-secret-id' } },
      });
      return true;
    },
  });
  await openHome(page);
  const notice = page.locator('[data-home-error="invoiced"]');
  await expect(notice).toBeVisible();
  await expect(notice).toContainText(/sign in again/i);
  await expect(notice).not.toContainText(/access denied|not permitted|no access|forbidden|403/i);
  await expect(page.getByRole('button', { name: 'Reload and sign in' })).toBeVisible();
  await expect(moneyCard(page, 'Committed')).toContainText('EUR 40.00');
  await expect(finance(page)).not.toContainText('EUR 100.00');
  await expect(finance(page)).not.toContainText(/EUR\s*0\.00/);
  const main = page.locator('#main-content');
  await expect(main).not.toContainText('Secret Client Ltd');
  await expect(main).not.toContainText('detail-secret-id');
});

test('unpublished 424 stays Not published yet and is not misreported as access denied', async ({ page }) => {
  await installRoutes(page, {
    handle: async (route) => {
      const path = pathOf(route);
      if (!path.includes('/invoiced/summary(') && !path.includes('/invoiced/supplierSpend(')) return false;
      await serve(route, { status: 424, json: { error: { code: 'SourceNotPublished', message: 'Not published' } } });
      return true;
    },
  });
  await openHome(page);
  const invoicedCard = moneyCard(page, 'Invoiced');
  await expect(invoicedCard).toContainText('Not published yet');
  await expect(invoicedCard.locator('b')).toHaveText('—');
  await expect(page.locator('[data-home-error]')).toHaveCount(0);
  const main = page.locator('#main-content');
  await expect(main).not.toContainText(/access denied|not permitted|forbidden/i);
  await expect(finance(page)).not.toContainText(/EUR\s*0\.00/);
});

test('403 on the company list replaces Home data with a role-safe Access denied panel', async ({ page }) => {
  let revoked = false;
  await installRoutes(page, {
    handle: async (route) => {
      if (!revoked) return false;
      const path = pathOf(route);
      const denied = path.includes('/invoiced/')
        || path.includes('/paid/')
        || path.includes('/committed/')
        || path.includes('/open-commitment/')
        || path.includes('/fiscal-periods/')
        || path.includes('/po-counts/')
        || path.endsWith('/companies/myCompanies()');
      if (!denied) return false;
      await serve(route, {
        status: 403,
        json: { error: { code: 'Forbidden', message: 'Restricted company Secret Client Ltd detail-secret-id' } },
      });
      return true;
    },
  });
  await openHome(page);
  await expect(moneyCard(page, 'Invoiced')).toContainText('EUR 100.00');

  revoked = true;
  await reapplyScope(page);
  const panel = page.locator('[data-home-access-denied="true"]');
  await expect(panel).toBeVisible();
  await expect(panel).toContainText('Access denied');
  await expect(panel).toContainText('You do not have permission to view this data.');
  await expect(finance(page)).toHaveCount(0);
  const main = page.locator('#main-content');
  await expect(main).not.toContainText('EUR 100.00');
  await expect(main).not.toContainText('Secret Client Ltd');
  await expect(main).not.toContainText('detail-secret-id');

  revoked = false;
  await panel.getByRole('button', { name: /retry/i }).click();
  await expect(moneyCard(page, 'Invoiced')).toContainText('EUR 100.00');
  await expect(panel).toHaveCount(0);
});
