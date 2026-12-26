// Regression coverage for two responsive/accessibility defects found by the
// V3 responsive audit: Home card hover lift under reduced motion, and the
// Invoiced Rows sticky header covering the first row at phone widths.
// Synthetic e2e server fixtures only; semantic selectors and computed styles.
import { expect, test } from '@playwright/test';

test.describe.configure({ timeout: 180_000 });

async function openOverview(page) {
  await page.goto('/#/home-classic', { waitUntil: 'domcontentloaded' });
  await expect(page.getByText('Unaudited management information')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Home', exact: true, level: 1 })).toBeVisible();
  const bar = page.getByRole('region', { name: 'Report filters' });
  await expect(bar).toBeVisible();
  await bar.getByRole('button', { name: 'Edit filters' }).click();
  const dialog = page.getByRole('dialog', { name: 'Dashboard filters' });
  await expect(dialog).toBeVisible();
  await dialog.getByRole('radio', { name: 'Selected companies' }).check();
  await dialog.getByRole('checkbox', { name: /\bS001\b/ }).check();
  await dialog.getByRole('button', { name: 'Apply filters' }).click();
  await expect(dialog).toHaveCount(0);
}

test('Home cards keep their hover lift normally and drop it under reduced motion', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await openOverview(page);

  const card = page.locator('.jo-cards .jo-card').first();
  await expect(card).toBeVisible();
  await card.scrollIntoViewIfNeeded();
  await card.hover();
  await expect.poll(
    () => card.evaluate((element) => globalThis.getComputedStyle(element).transform),
    { message: 'normal hover transitions to the -3px lift' },
  ).toContain('-3');

  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.mouse.move(0, 0);
  await card.hover();
  const reduced = await card.evaluate((element) => {
    const style = globalThis.getComputedStyle(element);
    return {
      mediaMatches: globalThis.matchMedia('(prefers-reduced-motion: reduce)').matches,
      transform: style.transform,
      transitionDuration: style.transitionDuration,
      animationName: style.animationName,
    };
  });
  expect(reduced.mediaMatches).toBe(true);
  expect(reduced.transform).toBe('none');
  expect(reduced.transitionDuration.split(',').every((part) => part.trim() === '0s')).toBe(true);
  expect(reduced.animationName).toBe('none');
});

test('Invoiced Rows header does not cover the first row at phone widths', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openOverview(page);
  await page.evaluate(() => { globalThis.location.hash = '#/report/invoiced'; });
  await expect(page.getByRole('heading', { name: 'Invoiced', exact: true, level: 1 })).toBeVisible();
  await page.getByRole('tab', { name: 'Rows' }).click();

  const rows = page.getByRole('region', { name: 'Rows', exact: true });
  const tableRegion = page.getByRole('region', { name: 'Invoiced rows table' });
  const firstButton = rows.getByRole('button', { name: /View details for document/i }).first();
  await expect(tableRegion).toBeVisible();
  await expect(firstButton).toBeVisible();

  // Desktop baseline: the header is sticky to the top bar and stays above the rows.
  const desktop = await tableRegion.evaluate((wrap) => {
    const header = wrap.querySelector('thead th');
    const row = wrap.querySelector('tbody tr');
    const style = globalThis.getComputedStyle(header);
    return {
      position: style.position,
      top: style.top,
      headerBottom: header.getBoundingClientRect().bottom,
      rowTop: row.getBoundingClientRect().top,
    };
  });
  expect(desktop.position).toBe('sticky');
  expect(desktop.top).not.toBe('auto');
  expect(desktop.headerBottom).toBeLessThanOrEqual(desktop.rowTop + 1);

  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    await expect(tableRegion).toHaveClass(/report-rows-scroll-x/);

    const geometry = await tableRegion.evaluate((wrap) => {
      const header = wrap.querySelector('thead th');
      const row = wrap.querySelector('tbody tr');
      const rowCell = row.querySelector('td');
      const headerStyle = globalThis.getComputedStyle(header);
      const wrapStyle = globalThis.getComputedStyle(wrap);
      return {
        position: headerStyle.position,
        top: headerStyle.top,
        overflowX: wrapStyle.overflowX,
        scrollWidth: wrap.scrollWidth,
        clientWidth: wrap.clientWidth,
        headerBottom: header.getBoundingClientRect().bottom,
        rowTop: rowCell.getBoundingClientRect().top,
      };
    });
    expect(['auto', 'scroll'], `${width}px wrapper scrolls sideways`).toContain(geometry.overflowX);
    expect(geometry.scrollWidth, `${width}px table overflows wrapper`).toBeGreaterThan(geometry.clientWidth);
    expect(geometry.top, `${width}px header has no vertical offset inside scrollport`).toBe('auto');
    expect(
      geometry.headerBottom,
      `${width}px header should not overlap the first row (header ${geometry.headerBottom}, row ${geometry.rowTop})`,
    ).toBeLessThanOrEqual(geometry.rowTop + 1);

    // Clicking must reach the row button, not be intercepted by the sticky header.
    await firstButton.click({ timeout: 10_000 });
    const dialog = page.getByRole('dialog', { name: 'Invoice line details' });
    await expect(dialog).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(firstButton).toBeFocused();
    expect(await page.evaluate(() => globalThis.document.documentElement.scrollWidth
      <= globalThis.window.innerWidth), `${width}px page has no horizontal overflow`).toBe(true);
  }

  // Keyboard activation still opens the drawer at the narrowest width.
  await firstButton.focus();
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog', { name: 'Invoice line details' });
  await expect(dialog).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(firstButton).toBeFocused();
});
