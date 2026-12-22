// Regression coverage for the shared report-frame modal focus trap.
// The dialog container receives initial focus (tabIndex=-1); an immediate
// Shift+Tab or Tab must stay inside [role="dialog"], repeated cycles must not
// escape, and Escape must close and return focus to the invoker. Uses the
// synthetic e2e server only; no SAP or business data.
import { expect, test } from '@playwright/test';

async function openInvoicedAll(page) {
  await page.goto('/');
  await expect(page.getByText('Unaudited management information')).toBeVisible();
  await page.evaluate(() => { globalThis.location.hash = '#/report/invoiced'; });
  await expect(page.getByRole('heading', { name: 'Invoiced', exact: true })).toBeVisible();
  await page.locator('.scope-summary').click();
  const scopeDialog = page.getByRole('dialog', { name: 'Report scope' });
  await expect(scopeDialog).toBeVisible();
  await page.getByLabel('All companies I can access').check();
  await page.getByRole('button', { name: 'Show' }).click();
  await expect(scopeDialog).toHaveCount(0);
  return page.getByRole('region', { name: 'Invoiced', exact: true });
}

async function activeInside(dialog) {
  return dialog.evaluate((node) => {
    const active = globalThis.document.activeElement;
    return active === node || node.contains(active);
  });
}

async function expectStaysInside(page, dialog) {
  await expect.poll(() => activeInside(dialog)).toBe(true);
}

test('definition dialog traps immediate Shift+Tab/Tab from the container and Escape restores focus', async ({ page }) => {
  const panel = await openInvoicedAll(page);
  const definitionButton = panel.getByRole('button', { name: 'Definition' });
  await expect(definitionButton).toBeVisible();
  await definitionButton.click();

  const dialog = page.getByRole('dialog', { name: 'Invoiced', exact: true });
  await expect(dialog).toBeVisible();
  await expect(dialog).toBeFocused();
  const close = dialog.getByRole('button', { name: 'Close definition' });

  // The container is the initial focus stop: Shift+Tab must wrap to the only
  // control inside, never to the page behind the dialog.
  await page.keyboard.press('Shift+Tab');
  await expect(close).toBeFocused();
  await expectStaysInside(page, dialog);

  await page.keyboard.press('Tab');
  await expect(close).toBeFocused();
  for (const key of ['Tab', 'Shift+Tab', 'Tab', 'Shift+Tab']) {
    await page.keyboard.press(key);
    await expectStaysInside(page, dialog);
  }

  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(definitionButton).toBeFocused();
});

test('coverage dialog cycles between first/last controls and Escape restores the invoker', async ({ page }) => {
  const panel = await openInvoicedAll(page);
  const coverageButton = panel.locator('.report-frame-coverage-button');
  await expect(coverageButton).toBeVisible();
  await coverageButton.click();

  const dialog = page.getByRole('dialog', { name: 'Report coverage' });
  await expect(dialog).toBeVisible();
  await expect(dialog).toBeFocused();
  const close = dialog.getByRole('button', { name: 'Close report coverage' });
  const selectCompanies = dialog.getByRole('button', { name: 'Select companies' });

  // Immediate Shift+Tab from the container lands on the last control.
  await page.keyboard.press('Shift+Tab');
  await expect(selectCompanies).toBeFocused();
  await expectStaysInside(page, dialog);

  // Tab from the last control wraps to the first.
  await page.keyboard.press('Tab');
  await expect(close).toBeFocused();

  // Shift+Tab from the first control wraps back to the last.
  await page.keyboard.press('Shift+Tab');
  await expect(selectCompanies).toBeFocused();

  for (const key of ['Tab', 'Tab', 'Shift+Tab', 'Shift+Tab', 'Tab']) {
    await page.keyboard.press(key);
    await expectStaysInside(page, dialog);
  }

  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(coverageButton).toBeFocused();
});

test('drawer dialog keeps immediate Shift+Tab/Tab inside and returns focus on Escape', async ({ page }) => {
  const panel = await openInvoicedAll(page);

  await panel.getByRole('tab', { name: 'Rows', exact: true }).click();
  const rows = panel.getByRole('region', { name: 'Rows' });
  const drill = rows.getByRole('button', { name: /View details for document/ }).first();
  await expect(drill).toBeVisible();
  await drill.click();
  const drawer = page.getByRole('dialog', { name: 'Invoice line details' });
  await expect(drawer).toBeVisible();
  await expect(drawer).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expectStaysInside(page, drawer);
  for (const key of ['Tab', 'Shift+Tab', 'Tab']) {
    await page.keyboard.press(key);
    await expectStaysInside(page, drawer);
  }
  await page.keyboard.press('Escape');
  await expect(drawer).toHaveCount(0);
  await expect(drill).toBeFocused();
});
