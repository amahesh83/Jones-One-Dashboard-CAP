import { expect, test } from '@playwright/test';
import axe from 'axe-core';

async function auditSupplierPanel(page) {
  await page.addScriptTag({ content: axe.source });
  return page.locator('.supplier-class-panel').evaluate(async (panel) => {
    const { violations } = await panel.ownerDocument.defaultView.axe.run(panel);
    return violations.map(({ id, impact, help, nodes }) => ({
      id,
      impact,
      help,
      targets: nodes.map((node) => node.target),
    }));
  });
}

async function openScope(page) {
  const scopeButton = page.locator('.scope-summary');
  const scopePopover = page.getByRole('dialog', { name: 'Report scope' });
  await scopeButton.click();
  await expect(scopePopover).toBeVisible();
  await expect(scopePopover.locator('.scope-form')).toHaveCount(1);
}

// The service answers with the version it was asked for. The panel treats any other version as stale, and the shared test
// server's version goes up whenever an earlier spec publishes, so a fixed number passes only on a fresh server (AUD-25).
function emptyResult(route, notPublished = []) {
  const version = Number(/expected_version=(\d+)/.exec(decodeURIComponent(route.request().url()))[1]);
  return JSON.stringify({ version, groups: [], not_published: notPublished });
}

async function openInvoiced(page) {
  await page.goto('/');
  await page.evaluate(() => { globalThis.location.hash = '#/report/invoiced'; });
}

for (const theme of ['light', 'dark']) {
  for (const state of ['loaded', 'error', 'loading', 'empty', 'not-published']) {
    test(`supplier class panel passes axe in ${theme} theme (${state})`, async ({ page }) => {
      let releaseSupplierResponse;
      let requestIntercepted = false;
      if (state === 'error') {
        await page.route(/\/odata\/v4\/invoiced\/supplierSpend\(/, (route) => route.fulfill({
          status: 503,
          contentType: 'application/json',
          body: JSON.stringify({ error: { message: 'Service temporarily unavailable', code: 'Unavailable' } }),
        }));
      }
      if (state === 'loading') {
        const responseGate = new Promise((resolve) => { releaseSupplierResponse = resolve; });
        await page.route(/\/odata\/v4\/invoiced\/supplierSpend\(/, async (route) => {
          requestIntercepted = true;
          await responseGate;
          await route.fulfill({ status: 200, contentType: 'application/json', body: emptyResult(route) });
        });
      }
      if (state === 'empty' || state === 'not-published') {
        const notPublished = state === 'empty' ? [] : ['S002'];
        await page.route(/\/odata\/v4\/invoiced\/supplierSpend\(/, (route) => route.fulfill({
          status: 200, contentType: 'application/json', body: emptyResult(route, notPublished),
        }));
      }
      await openInvoiced(page);
      if (theme === 'dark') await page.getByRole('button', { name: 'Switch to dark theme' }).click();
      await openScope(page);
      await page.getByRole('checkbox', { name: 'S001', exact: true }).check();
      if (state === 'not-published') await page.getByRole('checkbox', { name: 'S002', exact: true }).check();
      await page.getByRole('button', { name: 'Show' }).click();
      const panel = page.getByRole('region', { name: 'Supplier classes' });
      if (state === 'loaded') await expect(panel.locator('.supplier-class-total').first()).toBeVisible();
      if (state === 'error') await expect(panel.getByRole('alert')).toBeVisible();
      if (state === 'loading') {
        await expect(panel.locator('.report-state-panel[data-state="loading"]')).toBeVisible();
        await expect.poll(() => requestIntercepted).toBe(true);
      }
      if (state === 'empty') await expect(panel.getByText('No supplier class amounts in this scope.')).toBeVisible();
      if (state === 'not-published') await expect(panel.getByText('Not published for: S002.')).toBeVisible();

      try {
        expect(await auditSupplierPanel(page)).toEqual([]);
      } finally {
        releaseSupplierResponse?.();
      }
      if (state === 'loading') await expect(panel.getByText('No supplier class amounts in this scope.')).toBeVisible();
    });
  }
}

test('supplier class chart uses the applied company scope and reloads on reapply', async ({ page }) => {
  const requests = [];
  page.on('request', (request) => {
    if (request.url().includes('/odata/v4/invoiced/supplierSpend(')) requests.push(request.url());
  });
  await openInvoiced(page);
  await expect(page.getByText('Unaudited management information')).toBeVisible();
  await openScope(page);
  await page.getByRole('checkbox', { name: 'S001', exact: true }).check();
  await page.getByLabel('Posted from').fill('2026-01-01');
  await page.getByLabel('Posted to').fill('2026-01-31');
  const summaryResponse = page.waitForResponse((response) => response.url().includes('/odata/v4/invoiced/summary('));
  await page.getByRole('button', { name: 'Show' }).click();
  const { version } = await summaryResponse.then((response) => response.json());

  const panel = page.getByRole('region', { name: 'Supplier classes' });
  await expect(panel.getByRole('heading', { name: /S001.*Document.*BHD/ })).toBeVisible();
  await expect(panel.getByRole('heading', { name: /S001.*Local.*JPY/ })).toBeVisible();
  await expect(panel.getByText('Supplier-key mapping is not certified or reconciled to SAP. Amounts stay separate by company, basis and currency.')).toBeVisible();
  await expect(panel.getByRole('table').first().getByRole('row')).toHaveCount(7);
  await expect(panel.getByRole('row', { name: /Unclassified Unclassified: BHD 80\.00; currency BHD; company S001; basis DOCUMENT; status Partial data: Coverage is partial for this figure\.; effective 1 Jan 2026 to 31 Jan 2026; exact source 80\.000000$/ })).toBeVisible();
  const unclassifiedBar = panel.getByRole('button', { name: /^Unclassified BHD 80\.00, supplier class, S001, Document basis\. Unclassified: BHD 80\.00; currency BHD; company S001; basis DOCUMENT; status Partial data: Coverage is partial for this figure\.; effective 1 Jan 2026 to 31 Jan 2026; exact source 80\.000000 Filter rows by this company and currency\.$/ });
  await expect(unclassifiedBar).toBeVisible();
  await unclassifiedBar.focus();
  await expect(unclassifiedBar).toBeFocused();
  await expect.poll(() => requests.length).toBe(1);
  expect(requests[0]).toContain("companies='S001'");
  expect(requests[0]).toContain('date_from=2026-01-01');
  expect(requests[0]).toContain('date_to=2026-01-31');
  expect(requests[0]).toContain(`expected_version=${version}`);

  await page.getByRole('button', { name: 'S001', exact: false }).first().click();
  await page.getByRole('checkbox', { name: 'S001', exact: true }).uncheck();
  await page.getByRole('checkbox', { name: 'S002', exact: true }).check();
  await page.getByRole('button', { name: 'Show' }).click();
  await expect(panel.getByRole('heading', { name: /S002.*Document.*JPY/ })).toBeVisible();
  await expect(panel.getByRole('heading', { name: /S002.*Local.*BHD/ })).toBeVisible();
  await expect(panel.getByRole('heading', { name: /S001/ })).toHaveCount(0);
  await expect.poll(() => requests.length).toBe(2);
  expect(requests[1]).toContain("companies='S002'");

  await page.getByRole('button', { name: 'S002', exact: false }).first().click();
  await expect(page.getByRole('checkbox', { name: 'S002', exact: true })).toBeChecked();
  await page.getByRole('button', { name: 'Show' }).click();
  await expect(panel.getByRole('heading', { name: /S002.*Document.*JPY/ })).toBeVisible();
  await expect.poll(() => requests.length).toBe(3);
  expect(requests[2]).toContain("companies='S002'");
});

test('supplier class panel reports an unavailable service response without inventing zeros', async ({ page }) => {
  await page.route(/\/odata\/v4\/invoiced\/supplierSpend\(/, (route) => route.fulfill({
    status: 503,
    contentType: 'application/json',
    body: JSON.stringify({ error: { message: 'Service temporarily unavailable', code: 'Unavailable' } }),
  }));
  await openInvoiced(page);
  await openScope(page);
  await page.getByRole('checkbox', { name: 'S001', exact: true }).check();
  await page.getByRole('button', { name: 'Show' }).click();

  const panel = page.getByRole('region', { name: 'Supplier classes' });
  await expect(panel.getByRole('alert')).toContainText('Supplier classes could not be loaded: The service is temporarily unavailable. Try again.');
  await expect(panel.getByRole('table')).toHaveCount(0);
  await expect(panel.getByText('No supplier class amounts in this scope.')).toHaveCount(0);
});
