import { expect, test } from '@playwright/test';
import axe from 'axe-core';
import { pageReadiness, partitionReports, readinessStatus } from '../app/dashboard/registry.js';
import { switchTheme } from './theme-readiness.js';

// UI-6: the Business areas page is retired and this spec now covers the Reports
// library (`#/reports`) that replaced it and the old flat Reports page. The
// behaviour assertions are the old directory ones adapted to the library DOM:
// areas present with their reports, coming-later items in the collapsed lists,
// keyboard navigation into a report, axe contrast and small-screen fit.
const escapeRegExp = (text) => String(text).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Library report buttons have no aria-label (UI-20D axe fix): their accessible
// name is the visible title followed by the definition text, so locators
// anchor on the title at the start of the name. A title that prefixes another
// (Invoiced / Invoiced by company) needs the guard so whole-library counts
// stay exact.
function reportName(title, titles = []) {
  const longer = titles
    .filter((other) => other.startsWith(`${title} `))
    .map((other) => escapeRegExp(other.slice(title.length + 1)));
  const guard = longer.length ? `(?!${longer.join('|')}(?:\\s|$))` : '';
  return new RegExp(`^${escapeRegExp(title)}(?=$|\\s${guard})`);
}

async function openReportsLibrary(page) {
  await page.goto('/');
  await expect(page.getByText('Unaudited management information')).toBeVisible();
  await page.evaluate(() => { globalThis.location.hash = '#/reports'; });
  return page.getByRole('region', { name: 'Reports library' });
}

async function openComingLater(card) {
  await card.locator('details > summary').click();
}

test('lists each area with its available reports and collapsed coming-later lists', async ({ page }) => {
  const serviceRequests = [];
  page.on('request', (request) => {
    if (request.url().includes('/odata/')) serviceRequests.push(request.url());
  });

  const library = await openReportsLibrary(page);
  await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1);
  await expect(page.getByRole('heading', { level: 1, name: 'Reports' })).toBeVisible();
  await expect(page.getByText('Report library', { exact: true })).toBeVisible();
  await expect(library.locator('.library-area-card')).toHaveCount(5);
  // Honest grouping labels: every area shows its Screen ready group (a working
  // screen, not a claim that data is live), and the intro says data status is shown
  // in the report and held and upcoming routes are kept out of this list.
  await expect(library.locator('.library-intro')).toContainText('Whether data is available for your selection is shown in the report.');
  await expect(library.locator('.library-intro')).toContainText('Held and upcoming routes are listed separately');
  for (const area of await library.locator('.library-area-card').all()) {
    await expect(area.getByRole('heading', { level: 3, name: 'Screen ready' })).toBeVisible();
    await expect(area.getByRole('heading', { level: 3, name: 'Published' })).toHaveCount(0);
    await expect(area.locator('.library-status-group')).toHaveCount(0);
  }

  // Membership follows the page registry (areas.js/page exports), not the old
  // directory's hard-coded title matching: People and the down-payment reports
  // sit in the areas their exports name, and Suppliers/Group finance publish.
  const expectedReports = {
    Procurement: ['PO Overview', 'PO counts', 'Committed', 'Open Commitment', 'Received', 'Commitment Ageing', 'People'],
    'Finance & Payables': ['Invoiced', 'Paid', 'Invoice Timing', 'Payables Ageing'],
    'Projects & Margins': ['Down Payment Chains', 'Down Payment Chain List', 'Project margin (draft)'],
    Suppliers: ['Spend by supplier class', 'Suppliers by PO count'],
    'Group finance': ['Fiscal Trend', 'Invoiced by company'],
  };
  const allTitles = Object.values(expectedReports).flat();
  for (const [name, titles] of Object.entries(expectedReports)) {
    const card = library.getByRole('article', { name, exact: true });
    await expect(card).toBeVisible();
    for (const title of titles) {
      await expect(card.getByRole('button', { name: reportName(title, allTitles) })).toBeVisible();
    }
    // No report is listed twice on this screen.
    for (const title of titles) {
      await expect(library.getByRole('button', { name: reportName(title, allTitles) })).toHaveCount(1);
    }
    // The card count is computed from the same registered list it renders.
    const rendered = await card.locator('.library-reports button').count();
    await expect(card.locator('.library-area-count'))
      .toHaveText(`${rendered} report${rendered === 1 ? '' : 's'}`);
  }

  // A report entry carries its one-line definition, not just its title.
  const payables = library.getByRole('article', { name: 'Finance & Payables', exact: true });
  await expect(payables.getByRole('button', { name: reportName('Invoiced', allTitles) }))
    .toContainText('Supplier invoices signed and net of tax');
  await expect(payables.getByRole('button', { name: reportName('Payables Ageing', allTitles) }))
    .toContainText('Open supplier invoice items aged by posting date into whole-day buckets');

  const initialServiceRequests = serviceRequests.length;

  // Coming-later destinations stay collapsed until opened, per area.
  const suppliers = library.getByRole('article', { name: 'Suppliers', exact: true });
  const vendors = suppliers.getByRole('button', { name: /Suppliers 360.*Upcoming/ });
  await expect(vendors).toBeHidden();
  await openComingLater(suppliers);
  await expect(vendors).toBeVisible();
  await expect(suppliers.locator('.upcoming-badge').first()).toHaveText('Upcoming');

  const finance = library.getByRole('article', { name: 'Group finance', exact: true });
  await openComingLater(finance);
  await expect(finance.getByRole('button', { name: /EUR group view.*Upcoming/ })).toBeVisible();

  const projects = library.getByRole('article', { name: 'Projects & Margins', exact: true });
  await openComingLater(projects);
  await expect(projects.getByRole('button', { name: /Project and WBS costs.*Upcoming/ })).toBeVisible();

  // The operations and reports groups have no area card: they collect in the
  // final collapsed section, and admin entries never appear in the library.
  await library.locator('.library-more > details > summary').click();
  await expect(library.getByRole('button', { name: /Process health.*Upcoming/ })).toBeVisible();
  await expect(library.getByRole('button', { name: /Explore.*Upcoming/ })).toBeVisible();
  for (const adminTitle of ['Alerts and runbook', 'Data Quality', 'Technical query access']) {
    await expect(library.getByRole('button', { name: new RegExp(adminTitle) })).toHaveCount(0);
  }

  // The library is navigation only: browsing it calls no service.
  expect(serviceRequests.length).toBe(initialServiceRequests);
});

test('held and upcoming routes are never grouped as available reports', () => {
  const pages = [
    { id: 'invoiced', title: 'Invoiced', kind: 'report', area: 'payables', order: 10 },
    { id: 'held-report', title: 'Held report', kind: 'report', area: 'payables', order: 11, reason: 'Documented hold' },
    { id: 'upcoming-report', title: 'Upcoming report', kind: 'report', area: 'payables', order: 12 },
    { id: 'data-feeds', title: 'Data Feeds', kind: 'admin', area: null, order: 90 },
  ];
  const readiness = { invoiced: 'ready', 'held-report': 'held', 'upcoming-report': 'upcoming' };
  const groups = partitionReports(pages, (page) => readiness[page.id] ?? pageReadiness(page));
  expect(groups.available.map((page) => page.id)).toEqual(['invoiced']);
  expect(groups.held.map((page) => page.id)).toEqual(['held-report']);
  expect(groups.upcoming.map((page) => page.id)).toEqual(['upcoming-report']);
  // Real registered reports use their registry readiness; unknown ids are never available.
  expect(pageReadiness('invoiced')).toBe('ready');
  expect(pageReadiness({ id: 'not-in-the-registry' })).toBe('upcoming');
  // Ready means the screen exists, labelled Screen ready, not data live/Published.
  expect(readinessStatus('ready')).toEqual({ key: 'available', label: 'Screen ready' });
  expect(readinessStatus('held')).toEqual({ key: 'held', label: 'Held' });
  expect(readinessStatus('upcoming')).toEqual({ key: 'upcoming', label: 'Upcoming' });
});

test('registered report actions work by keyboard and the library fits small screens', async ({ page }) => {
  const library = await openReportsLibrary(page);
  const invoiced = library.getByRole('article', { name: 'Finance & Payables', exact: true })
    .getByRole('button', { name: reportName('Invoiced') });
  await invoiced.focus();
  await expect(invoiced).toBeFocused();
  await page.keyboard.press('Enter');
  const invoicedHeading = page.getByRole('heading', { level: 1, name: 'Invoiced' });
  await expect(invoicedHeading).toBeVisible();
  await expect(invoicedHeading).toBeFocused();
  await expect(page).toHaveURL(/#\/report\/invoiced$/);

  await page.evaluate(() => { globalThis.location.hash = '#/reports'; });
  const reopenedLibrary = page.getByRole('region', { name: 'Reports library' });
  await page.addScriptTag({ content: axe.source });
  const contrastViolations = await reopenedLibrary.evaluate(async (element) => {
    const results = await element.ownerDocument.defaultView.axe.run(element, { runOnly: ['color-contrast'] });
    return results.violations.map(({ id, nodes }) => ({ id, targets: nodes.map(({ target }) => target) }));
  });
  expect(contrastViolations).toEqual([]);

  // The library also passes the full axe run (not contrast alone) in both themes.
  const libraryViolations = async () => reopenedLibrary.evaluate(async (element) => {
    const { violations: found } = await element.ownerDocument.defaultView.axe.run(element);
    return found.map(({ id, impact, help, nodes }) => ({ id, impact, help, targets: nodes.map((node) => node.target) }));
  });
  expect(await libraryViolations()).toEqual([]);

  for (const width of [680, 390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    expect(await reopenedLibrary.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
    expect(await page.evaluate(() => globalThis.document.documentElement.scrollWidth <= globalThis.window.innerWidth)).toBe(true);
    if (width === 320) {
      const procurement = reopenedLibrary.getByRole('article', { name: 'Procurement', exact: true });
      const geometry = await procurement.evaluate((card) => {
        const titleRange = globalThis.document.createRange();
        titleRange.selectNodeContents(card.querySelector('h2'));
        const textRects = [...titleRange.getClientRects()];
        const count = card.querySelector('.library-area-count').getBoundingClientRect();
        return {
          hasRenderedTitle: textRects.length > 0,
          overlaps: textRects.some((text) => text.left < count.right && text.right > count.left
            && text.top < count.bottom && text.bottom > count.top),
        };
      });
      expect(geometry.hasRenderedTitle).toBe(true);
      expect(geometry.overlaps).toBe(false);
    }
  }

  // Issue #346: axe must run after the theme swap and its CSS transitions
  // settle, not mid-transition where blended colors fail color-contrast.
  await switchTheme(page, 'dark');
  expect(await libraryViolations()).toEqual([]);
});

test('AUD-72: the menu marks a report with no published data differently, and Payables Ageing says so once', async ({ page }) => {
  await page.route(/\/odata\/v4\/information\/measures\(\)/, async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    await route.fulfill({ response, json: { ...body, value: body.value.map((row) => (
      row.measure === 'payables-ageing' ? { ...row, live_version: null }
        : row.measure === 'paid' ? { ...row, live_version: 1 } : row)) } });
  });
  await page.route(/\/odata\/v4\/payables-ageing\//, (route) => route.fulfill({ status: 424, contentType: 'application/json',
    body: JSON.stringify({ error: { code: 'SourceNotPublished', message: 'Not published for this selection' } }) }));
  await page.goto('/');
  await page.getByRole('region', { name: 'Report filters' }).getByRole('button', { name: /^(Edit filters|Companies:)/ }).click();
  await page.getByRole('radio', { name: 'All companies' }).check();
  await page.getByRole('button', { name: 'Apply filters' }).click();
  await page.goto('/#/report/payables-ageing');
  const main = page.locator('#main-content');
  await expect(main).toContainText('Not published for this selection');
  expect((await main.innerText()).match(/Not published/g)).toHaveLength(1);
  const menu = page.getByRole('navigation', { name: 'Primary' });
  await expect(menu.getByRole('img', { name: 'Not published yet: Payables Ageing' })).toBeVisible();
  await expect(menu.getByRole('img', { name: 'Screen ready: Paid' })).toBeVisible();
  await page.unrouteAll({ behavior: 'ignoreErrors' });
});
