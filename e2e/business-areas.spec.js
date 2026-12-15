import { expect, test } from '@playwright/test';
import axe from 'axe-core';

async function openBusinessAreas(page) {
  await page.goto('/');
  await expect(page.getByText('Unaudited management information')).toBeVisible();
  await page.getByRole('navigation', { name: 'Primary' }).getByRole('button', { name: 'Business areas' }).click();
  return page.getByRole('region', { name: 'Business areas directory' });
}

test('lists registered report routes and marks unimplemented coverage as planned', async ({ page }) => {
  const serviceRequests = [];
  page.on('request', (request) => {
    if (request.url().includes('/odata/')) serviceRequests.push(request.url());
  });

  const directory = await openBusinessAreas(page);
  await expect(page.getByRole('heading', { level: 1, name: 'Business areas' })).toBeVisible();
  await expect(directory.locator('.business-area-card')).toHaveCount(6);

  for (const name of ['Projects', 'Suppliers']) {
    const card = directory.getByRole('article', { name });
    await expect(card.locator('.business-area-status')).toHaveText('Upcoming');
    await expect(card.getByRole('button').first()).toBeVisible();
    await expect(card.locator('.upcoming-badge').first()).toHaveText('Upcoming');
  }

  const operations = directory.getByRole('article', { name: 'Operations' });
  await expect(operations.locator('.business-area-status')).toHaveText('Reports available');
  await expect(operations.getByRole('button', { name: 'Open People report' })).toBeVisible();
  await expect(operations.locator('.upcoming-badge').first()).toHaveText('Upcoming');

  const payables = directory.getByRole('article', { name: 'Payables' });
  await expect(payables.getByRole('button', { name: 'Open Invoiced report' })).toBeVisible();
  await expect(payables.getByRole('button', { name: 'Open Paid report' })).toBeVisible();
  await expect(payables.getByRole('button', { name: 'Open Invoice Timing report' })).toBeVisible();

  const procurement = directory.getByRole('article', { name: 'Procurement' });
  for (const title of ['PO Overview', 'PO counts', 'Committed', 'Open Commitment', 'Received', 'Commitment Ageing', 'Down Payment Chains', 'Down Payment Chain List']) {
    await expect(procurement.getByRole('button', { name: `Open ${title} report` })).toBeVisible();
  }

  const initialServiceRequests = serviceRequests.length;
  await expect(directory.getByRole('button', { name: /Vendors 360.*Upcoming/ })).toBeVisible();
  expect(serviceRequests.length).toBe(initialServiceRequests);
});

test('registered report actions work by keyboard and the directory fits small screens', async ({ page }) => {
  const directory = await openBusinessAreas(page);
  const invoiced = directory.getByRole('button', { name: 'Open Invoiced report' });
  await invoiced.focus();
  await expect(invoiced).toBeFocused();
  await page.keyboard.press('Enter');
  const invoicedHeading = page.getByRole('heading', { level: 1, name: 'Invoiced' });
  await expect(invoicedHeading).toBeVisible();
  await expect(invoicedHeading).toBeFocused();

  await page.getByRole('navigation', { name: 'Primary' }).getByRole('button', { name: 'Business areas' }).click();
  const reopenedDirectory = page.getByRole('region', { name: 'Business areas directory' });
  await page.addScriptTag({ content: axe.source });
  const contrastViolations = await reopenedDirectory.evaluate(async (element) => {
    const results = await element.ownerDocument.defaultView.axe.run(element, { runOnly: ['color-contrast'] });
    return results.violations.map(({ id, nodes }) => ({ id, targets: nodes.map(({ target }) => target) }));
  });
  expect(contrastViolations).toEqual([]);

  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    expect(await reopenedDirectory.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
    expect(await page.evaluate(() => globalThis.document.documentElement.scrollWidth <= globalThis.window.innerWidth)).toBe(true);
    if (width === 320) {
      const procurement = reopenedDirectory.getByRole('article', { name: 'Procurement' });
      const geometry = await procurement.evaluate((card) => {
        const titleRange = globalThis.document.createRange();
        titleRange.selectNodeContents(card.querySelector('h2'));
        const textRects = [...titleRange.getClientRects()];
        const status = card.querySelector('.business-area-status').getBoundingClientRect();
        return {
          hasRenderedTitle: textRects.length > 0,
          overlaps: textRects.some((text) => text.left < status.right && text.right > status.left
            && text.top < status.bottom && text.bottom > status.top),
        };
      });
      expect(geometry.hasRenderedTitle).toBe(true);
      expect(geometry.overlaps).toBe(false);
    }
  }
});
