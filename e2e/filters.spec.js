import { expect, test } from '@playwright/test';

// Synthetic company codes (fabricated fixtures; no real names or business data).
const COMPANIES = Array.from({ length: 24 }, (_, index) => {
  const number = String(index + 1).padStart(2, '0');
  return {
    code: `IE${number}`,
    name: `Synthetic Company ${number}`,
  };
});

const summary = (version = 1) => ({
  readiness: 'ready', version, covered_from: '2025-01-01', covered_to: '2025-12-31',
  not_published: [], totals: [],
});

async function mockServices(page, companies = COMPANIES) {
  const requests = {
    summary: [], paid: [], committed: [], open: [], supplier: [], periods: [],
  };
  await page.route(/\/odata\/v4\/companies\/myCompanies\(\)/, (route) => route.fulfill({
    json: { value: companies },
  }));
  await page.route(/\/odata\/v4\/companies\/myAccess\(\)/, (route) => route.fulfill({
    json: { roles: [] },
  }));
  await page.route(/\/odata\/v4\/incomplete-origin\//, (route) => route.fulfill({
    status: 424,
    contentType: 'application/json',
    body: JSON.stringify({
      error: { code: 'SourceNotPublished', message: 'Incomplete-origin is not published for this selection' },
    }),
  }));
  await page.route(/\/odata\/v4\/invoiced\/summary\(/, async (route) => {
    requests.summary.push(route.request().url());
    await route.fulfill({ json: summary(1) });
  });
  await page.route(/\/odata\/v4\/invoiced\/supplierSpend\(/, async (route) => {
    requests.supplier.push(route.request().url());
    await route.fulfill({ json: { version: 1, not_published: [], groups: [] } });
  });
  await page.route(/\/odata\/v4\/paid\/summary\(/, async (route) => {
    requests.paid.push(route.request().url());
    await route.fulfill({ json: summary(1) });
  });
  await page.route(/\/odata\/v4\/committed\/summary\(/, async (route) => {
    requests.committed.push(route.request().url());
    await route.fulfill({ json: summary(1) });
  });
  await page.route(/\/odata\/v4\/open-commitment\/summary\(/, async (route) => {
    requests.open.push(route.request().url());
    await route.fulfill({ json: summary(1) });
  });
  await page.route(/\/odata\/v4\/fiscal-periods\/Periods(?:\?|$)/, async (route) => {
    requests.periods.push(route.request().url());
    await route.fulfill({ json: { value: [] } });
  });
  return requests;
}

async function openHome(page) {
  await page.goto('/#/home-classic');
  await expect(page.getByRole('heading', { name: 'Home', exact: true })).toBeVisible();
  const bar = page.getByRole('region', { name: 'Report filters' });
  await expect(bar).toBeVisible();
  return bar;
}

async function openFilterDialog(page, bar) {
  await bar.getByRole('button', { name: 'Edit filters' }).click();
  const dialog = page.getByRole('dialog', { name: 'Dashboard filters' });
  await expect(dialog).toBeVisible();
  return dialog;
}

test('compact filter bar opens the compact V3 dialog and applies IE01 + FY2025 + Company currency', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const requests = await mockServices(page);
  const bar = await openHome(page);

  // Home has one filter entry: the compact bar, not a competing top-bar trigger.
  await expect(page.locator('.scope-summary')).toHaveCount(0);
  // The old inline expanding form is gone before the dialog is opened.
  await expect(bar.locator('.scope-form')).toHaveCount(0);
  await expect(bar.getByLabel('Posted from')).toHaveCount(0);
  await expect(bar.getByLabel('Posted to')).toHaveCount(0);
  const barBoxBefore = await bar.boundingBox();

  const dialog = await openFilterDialog(page, bar);
  const dialogBox = await dialog.boundingBox();
  expect(dialogBox.y).toBeGreaterThanOrEqual(0);
  expect(dialogBox.y + dialogBox.height).toBeLessThanOrEqual(900);
  expect(dialogBox.height).toBeLessThan(600);

  // The opaque modal does not push the bar, dates or Show down the page.
  const barBoxAfter = await bar.boundingBox();
  expect(Math.abs(barBoxAfter.y - barBoxBefore.y)).toBeLessThanOrEqual(1);
  expect(Math.abs(barBoxAfter.height - barBoxBefore.height)).toBeLessThanOrEqual(1);

  // The capped company list is the only element that actually scrolls in the
  // dialog and page at the supported viewports. The dialog body keeps an
  // overflow guard for very short screens, but at 1440x900 its content fits;
  // the dialog itself, html and body never become scroll containers.
  const scroll = await dialog.evaluate((node) => {
    const list = node.querySelector('.company-list');
    const form = node.querySelector('.filter-dialog-form');
    const listStyle = globalThis.getComputedStyle(list);
    const formStyle = globalThis.getComputedStyle(form);
    const dialogStyle = globalThis.getComputedStyle(node);
    const htmlStyle = globalThis.getComputedStyle(globalThis.document.documentElement);
    const bodyStyle = globalThis.getComputedStyle(globalThis.document.body);
    const actuallyOverflows = (element) => element.scrollHeight > element.clientHeight + 1
      || element.scrollWidth > element.clientWidth + 1;
    const others = [...node.querySelectorAll('*')]
      .filter((element) => element !== list && element.getClientRects().length)
      .filter((element) => {
        const style = globalThis.getComputedStyle(element);
        return (['auto', 'scroll'].includes(style.overflowY) && element.scrollHeight > element.clientHeight + 1)
          || (['auto', 'scroll'].includes(style.overflowX) && element.scrollWidth > element.clientWidth + 1);
      })
      .map((element) => element.className || element.tagName);
    return {
      listOverflowY: listStyle.overflowY,
      listOverflowX: listStyle.overflowX,
      listMaxHeight: listStyle.maxHeight,
      listScrollHeight: list.scrollHeight,
      listClientHeight: list.clientHeight,
      formOverflowY: formStyle.overflowY,
      formOverflows: actuallyOverflows(form),
      formScrollHeight: form.scrollHeight,
      formClientHeight: form.clientHeight,
      dialogOverflowY: dialogStyle.overflowY,
      dialogOverflowX: dialogStyle.overflowX,
      dialogOverflows: actuallyOverflows(node),
      htmlOverflowY: htmlStyle.overflowY,
      htmlOverflowX: htmlStyle.overflowX,
      htmlOverflows: actuallyOverflows(globalThis.document.documentElement),
      bodyOverflowY: bodyStyle.overflowY,
      bodyOverflowX: bodyStyle.overflowX,
      bodyOverflows: actuallyOverflows(globalThis.document.body),
      others,
    };
  });
  expect(['auto', 'scroll']).toContain(scroll.listOverflowY);
  expect(['auto', 'scroll']).not.toContain(scroll.listOverflowX);
  expect(scroll.listMaxHeight).not.toBe('none');
  expect(scroll.listScrollHeight).toBeGreaterThan(scroll.listClientHeight);
  expect(['auto', 'scroll']).toContain(scroll.formOverflowY);
  expect(scroll.formOverflows).toBe(false);
  expect(scroll.formScrollHeight).toBeLessThanOrEqual(scroll.formClientHeight + 1);
  expect(['auto', 'scroll']).not.toContain(scroll.dialogOverflowY);
  expect(['auto', 'scroll']).not.toContain(scroll.dialogOverflowX);
  expect(scroll.dialogOverflows).toBe(false);
  expect(['auto', 'scroll']).not.toContain(scroll.htmlOverflowY);
  expect(['auto', 'scroll']).not.toContain(scroll.htmlOverflowX);
  expect(scroll.htmlOverflows).toBe(false);
  expect(['auto', 'scroll']).not.toContain(scroll.bodyOverflowY);
  expect(['auto', 'scroll']).not.toContain(scroll.bodyOverflowX);
  expect(scroll.bodyOverflows).toBe(false);
  expect(scroll.others).toEqual([]);

  // Apply filters and Cancel stay visible without scrolling.
  const apply = dialog.getByRole('button', { name: 'Apply filters' });
  const cancel = dialog.getByRole('button', { name: 'Cancel' });
  await expect(apply).toBeInViewport();
  await expect(cancel).toBeInViewport();
  await expect(dialog.getByRole('button', { name: 'Close' })).toBeVisible();

  // Group EUR is disabled with the no-contract reason inside the dialog.
  const groupEur = dialog.getByRole('radio', { name: 'Group EUR' });
  await expect(groupEur).toBeDisabled();
  await expect(dialog.getByText(/no approved server-side conversion contract/).first()).toBeVisible();
  await expect(dialog.getByRole('radio', { name: 'Document currency' })).toHaveCount(0);

  // Search narrows the list; apply IE01 with the FY2025 preset and Company currency.
  await dialog.getByRole('radio', { name: 'Selected companies' }).check();
  const search = dialog.getByLabel('Search companies');
  await search.fill('ie01');
  await expect(dialog.getByRole('checkbox', { name: /IE01/ })).toBeVisible();
  await expect(dialog.getByRole('checkbox', { name: /IE02/ })).toHaveCount(0);
  await dialog.getByRole('checkbox', { name: /IE01/ }).check();
  await search.fill('no-such-company');
  await expect(dialog.getByText('No matching companies')).toBeVisible();
  await search.fill('');

  await dialog.getByLabel('Period').selectOption('FY2025');
  await expect(dialog.getByLabel('Posted from')).toHaveCount(0);
  await expect(dialog.getByLabel('Posted to')).toHaveCount(0);
  await dialog.getByRole('radio', { name: 'Company currency' }).check();
  await expect(dialog.getByText('1 Jan 2025 to 31 Dec 2025 (inclusive)')).toBeVisible();

  await apply.click();
  await expect(dialog).toHaveCount(0);
  await expect(bar).toContainText('IE01');
  await expect(bar).toContainText('1 Jan 2025 to 31 Dec 2025 (inclusive)');
  await expect(bar).toContainText('Company currency');
  await expect(bar.getByRole('button', { name: 'Edit filters' })).toBeFocused();
  await expect.poll(() => requests.summary.length).toBeGreaterThan(0);
  expect(requests.summary[0]).toContain("companies='IE01'");
  expect(requests.summary[0]).toContain('date_from=2025-01-01');
  expect(requests.summary[0]).toContain('date_to=2025-12-31');
});

test('Cancel, Close and Escape discard the dialog draft and leave the previous scope', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const requests = await mockServices(page);
  const bar = await openHome(page);

  // Apply an initial scope: IE01 + FY2025 + Company currency.
  let dialog = await openFilterDialog(page, bar);
  await dialog.getByRole('radio', { name: 'Selected companies' }).check();
  await dialog.getByLabel('Search companies').fill('IE01');
  await dialog.getByRole('checkbox', { name: /IE01/ }).check();
  await dialog.getByLabel('Period').selectOption('FY2025');
  await dialog.getByRole('button', { name: 'Apply filters' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(bar).toContainText('IE01');
  await expect(bar).toContainText('1 Jan 2025 to 31 Dec 2025 (inclusive)');
  const requestsAfterApply = requests.summary.length;
  expect(requestsAfterApply).toBeGreaterThan(0);

  // Cancel discards a changed company, period and currency.
  dialog = await openFilterDialog(page, bar);
  await dialog.getByLabel('Search companies').fill('IE02');
  await dialog.getByRole('checkbox', { name: /IE02/ }).check();
  await dialog.getByLabel('Period').selectOption('All dates');
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(bar).toContainText('IE01');
  await expect(bar).toContainText('1 Jan 2025 to 31 Dec 2025 (inclusive)');
  expect(requests.summary.length).toBe(requestsAfterApply);

  // Reopening shows the applied draft, not the cancelled edits.
  dialog = await openFilterDialog(page, bar);
  await dialog.getByLabel('Search companies').fill('IE01');
  await expect(dialog.getByRole('checkbox', { name: /IE01/ })).toBeChecked();
  await dialog.getByLabel('Search companies').fill('IE02');
  await expect(dialog.getByRole('checkbox', { name: /IE02/ })).not.toBeChecked();
  await expect(dialog.getByLabel('Period')).toHaveValue('FY2025');

  // Escape discards edits too and leaves the scope unchanged.
  await dialog.getByRole('checkbox', { name: /IE02/ }).check();
  await dialog.getByLabel('Period').selectOption('Custom');
  await dialog.getByLabel('Posted from').fill('2025-02-01');
  await dialog.getByLabel('Posted to').fill('2025-02-28');
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(bar).toContainText('IE01');
  await expect(bar).toContainText('1 Jan 2025 to 31 Dec 2025 (inclusive)');
  expect(requests.summary.length).toBe(requestsAfterApply);

  // Close discards edits as well.
  dialog = await openFilterDialog(page, bar);
  await dialog.getByLabel('Period').selectOption('All dates');
  await dialog.getByRole('button', { name: 'Close' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(bar).toContainText('1 Jan 2025 to 31 Dec 2025 (inclusive)');
  expect(requests.summary.length).toBe(requestsAfterApply);
});

test('validation stays inside the dialog and Custom shows paired dates', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await mockServices(page);
  const bar = await openHome(page);
  const dialog = await openFilterDialog(page, bar);

  // Apply is blocked with no company; the dialog keeps the selection empty.
  await dialog.getByRole('radio', { name: 'Selected companies' }).check();
  const apply = dialog.getByRole('button', { name: 'Apply filters' });
  await expect(apply).toBeDisabled();
  await expect(apply).toHaveAttribute('aria-disabled', 'true');
  await expect(bar.locator(':scope > [role="alert"]')).toHaveCount(0);

  await dialog.getByLabel('Search companies').fill('IE01');
  await dialog.getByRole('checkbox', { name: /IE01/ }).check();
  await expect(apply).toBeEnabled();
  await expect(dialog.getByRole('alert')).toHaveCount(0);

  // Custom reveals From/To and validates the paired range in the dialog.
  await dialog.getByLabel('Period').selectOption('Custom');
  const from = dialog.getByLabel('Posted from');
  const to = dialog.getByLabel('Posted to');
  await expect(from).toBeVisible();
  await expect(to).toBeVisible();
  await from.fill('2025-02-01');
  await expect(dialog.getByRole('alert')).toContainText('Enter both From and To dates');
  await to.fill('2025-01-31');
  await expect(dialog.getByRole('alert')).toContainText('From date must be on or before');
  await expect(bar.locator(':scope > [role="alert"]')).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(bar).toContainText('Not selected');
});

test('at 390x844 the filter dialog has no page-wide horizontal overflow', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await mockServices(page);
  const bar = await openHome(page);

  const noPageOverflow = async () => {
    const sizes = await page.evaluate(() => ({
      htmlClient: globalThis.document.documentElement.clientWidth,
      htmlScroll: globalThis.document.documentElement.scrollWidth,
      bodyClient: globalThis.document.body.clientWidth,
      bodyScroll: globalThis.document.body.scrollWidth,
      viewport: globalThis.window.innerWidth,
    }));
    expect(sizes.htmlScroll).toBeLessThanOrEqual(sizes.htmlClient);
    expect(sizes.htmlScroll).toBeLessThanOrEqual(sizes.viewport);
    expect(sizes.bodyScroll).toBeLessThanOrEqual(sizes.bodyClient);
  };

  await noPageOverflow();
  const dialog = await openFilterDialog(page, bar);
  await noPageOverflow();
  const box = await dialog.boundingBox();
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(390);
  await expect(dialog.getByRole('button', { name: 'Apply filters' })).toBeInViewport();
  await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeInViewport();

  // At the mobile viewport the dialog still fits without a second scroll:
  // only the capped company list actually scrolls, not the dialog body/page.
  const mobileScroll = await dialog.evaluate((node) => {
    const list = node.querySelector('.company-list');
    const form = node.querySelector('.filter-dialog-form');
    const scrolling = [...node.querySelectorAll('*')]
      .filter((element) => element.getClientRects().length)
      .filter((element) => {
        const style = globalThis.getComputedStyle(element);
        return (['auto', 'scroll'].includes(style.overflowY) && element.scrollHeight > element.clientHeight + 1)
          || (['auto', 'scroll'].includes(style.overflowX) && element.scrollWidth > element.clientWidth + 1);
      })
      .map((element) => (element === list ? 'company-list' : (element.className || element.tagName)));
    return {
      listScrolls: list.scrollHeight > list.clientHeight + 1,
      formScrolls: form.scrollHeight > form.clientHeight + 1,
      scrolling,
    };
  });
  expect(mobileScroll.listScrolls).toBe(true);
  expect(mobileScroll.formScrolls).toBe(false);
  expect(mobileScroll.scrolling).toEqual(['company-list']);

  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await noPageOverflow();
});
