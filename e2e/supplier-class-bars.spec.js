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

for (const theme of ['light', 'dark']) {
  for (const state of ['loaded', 'error']) {
    test(`supplier class panel passes axe in ${theme} theme (${state})`, async ({ page }) => {
      if (state === 'error') {
        await page.route(/\/odata\/v4\/invoiced\/supplierSpend\(/, (route) => route.fulfill({
          status: 503,
          contentType: 'application/json',
          body: JSON.stringify({ error: { message: 'Service temporarily unavailable', code: 'Unavailable' } }),
        }));
      }
      await page.goto('/');
      if (theme === 'dark') await page.getByRole('button', { name: 'Switch to dark theme' }).click();
      await page.getByRole('checkbox', { name: 'S001', exact: true }).check();
      await page.getByRole('button', { name: 'Show' }).click();
      const panel = page.getByRole('region', { name: 'Supplier classes' });
      if (state === 'loaded') await expect(panel.locator('.supplier-class-total').first()).toBeVisible();
      else await expect(panel.getByRole('alert')).toBeVisible();

      expect(await auditSupplierPanel(page)).toEqual([]);
    });
  }
}

test('supplier class chart uses the applied company scope and reloads on reapply', async ({ page }) => {
  const requests = [];
  page.on('request', (request) => {
    if (request.url().includes('/odata/v4/invoiced/supplierSpend(')) requests.push(request.url());
  });
  await page.goto('/');
  await expect(page.getByText('Unaudited management information')).toBeVisible();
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
  await expect(panel.getByRole('row', { name: 'Unclassified 80.000000' })).toBeVisible();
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
  await page.goto('/');
  await page.getByRole('checkbox', { name: 'S001', exact: true }).check();
  await page.getByRole('button', { name: 'Show' }).click();

  const panel = page.getByRole('region', { name: 'Supplier classes' });
  await expect(panel.getByRole('alert')).toContainText('Supplier classes could not be loaded: Service temporarily unavailable.');
  await expect(panel.getByRole('table')).toHaveCount(0);
  await expect(panel.getByText('No supplier class amounts in this scope.')).toHaveCount(0);
});
