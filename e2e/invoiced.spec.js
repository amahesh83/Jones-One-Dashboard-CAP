// Smoke test: choose companies, see the card, its explanation and the rows, and export them.
import { expect, test } from '@playwright/test';
import axe from 'axe-core';

async function violations(panel) {
  return panel.evaluate(async (element) => {
    const result = await element.ownerDocument.defaultView.axe.run(element);
    return result.violations.map(({ id, impact, help, nodes }) => ({
      id, impact, help, targets: nodes.map((node) => node.target),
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

test('card, explanation, rows and export', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByText('Unaudited management information')).toBeVisible();
  await page.evaluate(() => { globalThis.location.hash = '#/report/invoiced'; });

  // Nothing is chosen until the user chooses.
  await openScope(page);
  await expect(page.getByRole('button', { name: 'Show' })).toBeDisabled();
  await page.getByLabel('All companies I can access').check();
  await page.getByRole('button', { name: 'Show' }).click();

  const card = page.getByRole('region', { name: 'Invoiced', exact: true });
  await expect(card.getByRole('cell', { name: 'BHD' }).first()).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Invoiced', level: 1 })).toBeVisible();
  await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1);
  await card.getByText('How is this calculated?').click();
  await expect(card.getByText(/Data version 1,/)).toBeVisible();

  const rows = page.getByRole('region', { name: 'Rows' });
  await expect(rows.getByRole('row')).toHaveCount(6); // the heading and five lines

  // The rows wrapper is a keyboard-focusable scroll region at narrow widths.
  const rowsTable = page.getByRole('region', { name: 'Invoiced rows table' });
  for (const width of [680, 320]) {
    await page.setViewportSize({ width, height: 844 });
    await rowsTable.evaluate((element) => { element.scrollLeft = 0; });
    await rowsTable.focus();
    await expect(rowsTable).toBeFocused();
    await rowsTable.press('ArrowRight');
    const dimensions = await rowsTable.evaluate((element) => ({
      scrollWidth: element.scrollWidth,
      clientWidth: element.clientWidth,
      scrollLeft: element.scrollLeft,
    }));
    if (width === 320) expect(dimensions.scrollWidth).toBeGreaterThan(dimensions.clientWidth);
    if (dimensions.scrollWidth > dimensions.clientWidth) {
      expect(dimensions.scrollLeft, `invoiced rows scroll at ${width}px`).toBeGreaterThan(0);
    }
  }
  await page.setViewportSize({ width: 1280, height: 720 });

  // Exports live only on the Exports tab, not on Overview.
  await expect(page.getByRole('button', { name: 'Export CSV' })).toHaveCount(0);
  await page.getByRole('tab', { name: 'Exports' }).click();
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export CSV' }).click();
  expect((await download).suggestedFilename()).toBe('jod_invoiced_v1.csv');
  await expect(page.getByRole('alert')).toHaveCount(0);
});

test('tabs switch panels, a bar slice filters rows on the server, and the drawer closes with Esc', async ({ page }) => {
  await page.goto('/');
  await page.evaluate(() => { globalThis.location.hash = '#/report/invoiced'; });
  await openScope(page);
  await page.getByLabel('All companies I can access').check();
  await page.getByRole('button', { name: 'Show' }).click();

  const card = page.getByRole('region', { name: 'Invoiced', exact: true });
  await expect(card.getByRole('heading', { name: 'Invoiced by company' })).toBeVisible();
  await expect(page.getByRole('tab', { name: 'Overview' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('button', { name: 'Export CSV' })).toHaveCount(0);

  // Only the mounted (active) panel is referenced by its tab.
  const overviewPanelId = await page.getByRole('tab', { name: 'Overview' }).getAttribute('aria-controls');
  expect(overviewPanelId).toBeTruthy();
  await expect(page.locator(`#${overviewPanelId}`)).toBeVisible();
  for (const name of ['Rows', 'Exports']) {
    await expect(page.getByRole('tab', { name })).not.toHaveAttribute('aria-controls', /.+/);
  }

  // A company bar sets a slice and re-queries Lines on the server with $filter.
  // Predicate on the sliced $filter (GET, company + currency + origin) so the
  // still-in-flight initial unfiltered Overview Lines response cannot satisfy it.
  const slicedResponse = page.waitForResponse((response) => {
    if (response.request().method() !== 'GET' || !response.url().includes('/odata/v4/invoiced/Lines?')) return false;
    const filter = new URL(response.url()).searchParams.get('$filter') ?? '';
    return filter.includes('company_code eq')
      && /currency_(document|local) eq '[A-Z]{3}'/.test(filter)
      && filter.includes('origin eq');
  });
  await card.locator('button.company-bar-row').first().click();
  const filter = new URL((await slicedResponse).url()).searchParams.get('$filter');
  expect(filter).toContain('company_code eq');
  expect(filter).toMatch(/currency_(document|local) eq '[A-Z]{3}'/);
  expect(filter).toContain('origin eq');
  await expect(page.getByRole('tab', { name: 'Rows' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('tab', { name: 'Rows' })).toHaveAttribute('aria-controls', /-panel-rows$/);
  await expect(page.getByRole('tab', { name: 'Overview' })).not.toHaveAttribute('aria-controls', /.+/);
  await expect(page.getByRole('button', { name: 'Clear slice filter' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Rows' }).getByRole('row').first()).toBeVisible();

  // Keyboard: a row button opens the drawer; Tab cycles inside it (never
  // behind the backdrop), Esc closes it and returns focus to the row.
  const rowButton = page.getByRole('region', { name: 'Rows' })
    .getByRole('button', { name: /Details for document/ }).first();
  await rowButton.click();
  const dialog = page.getByRole('dialog', { name: 'Invoice line details' });
  await expect(dialog).toBeVisible();
  await expect(dialog).toBeFocused();
  const closeButton = dialog.getByRole('button', { name: 'Close row details' });
  await page.keyboard.press('Tab');
  await expect(closeButton).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(closeButton).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(closeButton).toBeFocused();

  // The open drawer passes axe in both themes.
  await page.addScriptTag({ content: axe.source });
  expect(await violations(dialog)).toEqual([]);
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(rowButton).toBeFocused();
  await page.getByRole('button', { name: 'Switch to dark theme' }).click();
  await rowButton.click();
  await expect(dialog).toBeVisible();
  expect(await violations(dialog)).toEqual([]);
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(rowButton).toBeFocused();

  // Clearing the slice restores the unfiltered Lines query. Predicate on the
  // absence of the slice predicates so it cannot match a sliced response.
  const clearedResponse = page.waitForResponse((response) => {
    if (response.request().method() !== 'GET' || !response.url().includes('/odata/v4/invoiced/Lines?')) return false;
    const filter = new URL(response.url()).searchParams.get('$filter') ?? '';
    return !filter.includes('company_code eq') && !filter.includes('origin eq');
  });
  await page.getByRole('button', { name: 'Clear slice filter' }).click();
  expect(new URL((await clearedResponse).url()).searchParams.get('$filter')).toBeNull();
  await expect(page.getByRole('button', { name: 'Clear slice filter' })).toHaveCount(0);

  await page.getByRole('tab', { name: 'Exports' }).click();
  await expect(page.getByRole('button', { name: 'Export CSV' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Export Excel' })).toBeVisible();
  await page.getByRole('tab', { name: 'Overview' }).click();
  await expect(card.getByRole('heading', { name: 'Invoiced by company' })).toBeVisible();
});
