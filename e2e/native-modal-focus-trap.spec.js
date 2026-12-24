// Regression coverage for native <dialog> modals in the shared ui.jsx shell
// (ExportDialog, My workspace) and the report-frame coverage/definition
// dialogs. Native showModal() alone lets Chromium move focus to document.body
// on Shift+Tab from the first control; every opened modal must keep immediate
// Tab/Shift+Tab cycles inside [role="dialog"], never focus the background, and
// close on Escape returning focus to the invoker. Uses only the synthetic e2e
// server; no SAP or business data.
import { expect, test } from '@playwright/test';

async function activeInside(dialog) {
  return dialog.evaluate((node) => {
    const active = globalThis.document.activeElement;
    return Boolean(active && (active === node || node.contains(active)));
  });
}

async function expectStaysInside(dialog) {
  await expect.poll(() => activeInside(dialog)).toBe(true);
  const onRoot = await dialog.evaluate((node) => {
    const active = globalThis.document.activeElement;
    return active === globalThis.document.body || active === globalThis.document.documentElement
      || !active || !(active === node || node.contains(active));
  });
  expect(onRoot).toBe(false);
}

async function openInvoicedWithAll(page) {
  await page.goto('/');
  await expect(page.getByText('Unaudited management information')).toBeVisible();
  await page.evaluate(() => { globalThis.location.hash = '#/report/invoiced'; });
  await expect(page.getByRole('heading', { name: 'Invoiced', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Choose scope' }).click();
  const scopeDialog = page.getByRole('dialog', { name: 'Report scope' });
  await expect(scopeDialog).toBeVisible();
  await page.getByLabel('All companies I can access').check();
  await page.getByRole('button', { name: 'Show' }).click();
  await expect(scopeDialog).toHaveCount(0);
  return page.getByRole('region', { name: 'Invoiced', exact: true });
}

test('ExportDialog native Modal traps immediate Shift+Tab/Tab cycles and Escape returns focus to Export CSV', async ({ page }) => {
  const panel = await openInvoicedWithAll(page);
  await panel.getByRole('tab', { name: 'Exports' }).click();
  const exportCsv = page.getByRole('button', { name: 'Export CSV' });
  await expect(exportCsv).toBeVisible();
  await exportCsv.click();

  const dialog = page.getByRole('dialog', { name: 'Export Invoiced' });
  await expect(dialog).toBeVisible();
  const close = dialog.getByRole('button', { name: 'Close', exact: true });
  const download = dialog.getByRole('button', { name: 'Download CSV' });

  // Native showModal focuses the first control. Shift+Tab from it must wrap to
  // the last control instead of document.body; Tab from the last wraps back.
  await expect(close).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(download).toBeFocused();
  await expectStaysInside(dialog);
  await page.keyboard.press('Tab');
  await expect(close).toBeFocused();
  await expectStaysInside(dialog);
  await expect(dialog).toHaveAttribute('aria-modal', 'true');
  await expect(dialog).toHaveAttribute('tabindex', '-1');

  // The dialog container is focusable (tabIndex=-1) and also wraps both ways.
  await dialog.evaluate((node) => node.focus());
  await expect(dialog).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(close).toBeFocused();
  await dialog.evaluate((node) => node.focus());
  await page.keyboard.press('Shift+Tab');
  await expect(download).toBeFocused();

  // Repeated cycles never land on the page behind the modal.
  for (const key of ['Tab', 'Shift+Tab', 'Shift+Tab', 'Tab', 'Tab', 'Shift+Tab']) {
    await page.keyboard.press(key);
    await expectStaysInside(dialog);
  }

  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(exportCsv).toBeFocused();
});

test('My workspace native Modal wraps and returns focus to its opener on Escape', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByText('Unaudited management information')).toBeVisible();
  const profileButton = page.getByRole('button', { name: /Profile and preferences/ });
  await profileButton.click();

  const dialog = page.getByRole('dialog', { name: 'My workspace' });
  await expect(dialog).toBeVisible();
  const close = dialog.getByRole('button', { name: 'Close', exact: true });
  // AUD-46 added Sign out as the last entry of the menu.
  const lastItem = dialog.getByRole('link', { name: /^Sign out/ });
  await expect(close).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(lastItem).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(close).toBeFocused();
  for (const key of ['Shift+Tab', 'Tab', 'Tab', 'Shift+Tab']) {
    await page.keyboard.press(key);
    await expectStaysInside(dialog);
  }

  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(profileButton).toBeFocused();
});

test('report-frame definition and coverage dialogs keep immediate Shift+Tab inside and restore focus', async ({ page }) => {
  const panel = await openInvoicedWithAll(page);

  const definitionButton = panel.getByRole('button', { name: 'Definition' });
  await expect(definitionButton).toBeVisible();
  await definitionButton.click();
  const definition = page.getByRole('dialog', { name: 'Invoiced', exact: true });
  await expect(definition).toBeVisible();
  await page.keyboard.press('Shift+Tab');
  await expect(definition.getByRole('button', { name: 'Close definition' })).toBeFocused();
  await expectStaysInside(definition);
  await page.keyboard.press('Escape');
  await expect(definition).toHaveCount(0);
  await expect(definitionButton).toBeFocused();

  const coverageButton = panel.locator('.report-frame-coverage-button');
  await expect(coverageButton).toBeVisible();
  await coverageButton.click();
  const coverage = page.getByRole('dialog', { name: 'Report coverage' });
  await expect(coverage).toBeVisible();
  await page.keyboard.press('Shift+Tab');
  await expect(coverage.getByRole('button', { name: 'Select companies' })).toBeFocused();
  await expectStaysInside(coverage);
  await page.keyboard.press('Escape');
  await expect(coverage).toHaveCount(0);
  await expect(coverageButton).toBeFocused();
});
