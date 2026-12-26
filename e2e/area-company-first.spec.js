// Company First area pages (lane H / package 3B): Procurement reference screen,
// all five business areas, Group finance Live Allocation, honest states,
// keyboard operation and 320/1440 overflow. Synthetic route fixtures only.
import { expect, test } from '@playwright/test';
import { AREAS } from '../app/dashboard/areas.js';
import { entries } from '../app/dashboard/registry.js';
import { chooseScope, installAcceptanceRoutes } from './v3-fixtures.js';

test.describe.configure({ timeout: 180_000 });

const escapeRegExp = (text) => String(text).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const reportLinksFor = (areaId) => entries
  .filter((entry) => entry.kind === 'report' && entry.area === areaId)
  .map((entry) => entry.label);

async function waitSettled(page) {
  await expect(page.locator('.area-state').filter({ hasText: /^Loading / })).toHaveCount(0);
}

async function openArea(page, areaId, scope = { companies: ['IE01'] }) {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Home', level: 1 })).toBeVisible();
  await chooseScope(page, scope);
  await page.evaluate((hash) => { globalThis.location.hash = hash; }, `#/area/${areaId}`);
  await expect(page.locator('.area-page')).toBeVisible();
  await waitSettled(page);
}

async function pageOverflow(page) {
  return page.evaluate(() => {
    const doc = globalThis.document;
    const root = doc.documentElement;
    return Math.max(root.scrollWidth - root.clientWidth, doc.body.scrollWidth - doc.body.clientWidth);
  });
}

test('Procurement Company First reference: table, coverage dates, all seven links and keyboard disclosure', async ({ page }) => {
  await installAcceptanceRoutes(page);
  await openArea(page, 'procurement');

  await expect(page.locator('.area-page .jo-cf')).toBeVisible();
  await expect(page.getByRole('heading', { level: 1, name: 'Procurement', exact: true })).toBeVisible();
  await expect(page.locator('.area-page').getByRole('heading', { level: 1 })).toHaveCount(1);
  await expect(page.locator('.area-question')).toContainText('Where are orders getting stuck');
  const scopeBand = page.locator('.area-scope-band');
  await expect(scopeBand).toContainText('IE01');
  await expect(scopeBand).toContainText('Date basis');
  await expect(scopeBand).toContainText('Reporting:');
  await expect(scopeBand).toContainText('Company currency');
  await expect(page.locator('.area-scope-band .area-scope-eur')).toHaveCount(1);
  await expect(page.locator('.area-scope-band .area-scope-eur')).not.toContainText('Group EUR unavailable');
  await expect(page.locator('.area-scope-eur').getByRole('button', { name: 'Group EUR' })).toBeEnabled();

  // Reference table: Company, Currency, PO count, Committed, Open commitment, Coverage.
  await expect(page.getByRole('heading', { level: 2, name: 'Purchase commitments' })).toBeVisible();
  const table = page.getByRole('region', { name: 'Purchase commitments table' });
  for (const header of ['Company', 'Currency', 'PO count', 'Committed', 'Open commitment', 'Coverage']) {
    await expect(table.getByRole('columnheader', { name: new RegExp(`^(?:Sort by )?${escapeRegExp(header)}`) })).toBeVisible();
  }
  const row = table.getByRole('row', { name: /IE01/ });
  await expect(row).toContainText('EUR');
  await expect(row).toContainText('10');
  await expect(row).toContainText('EUR 50.00');
  await expect(row).toContainText('EUR 30.00');
  await expect(row).toContainText('Reported · 1 Jan 2026 to 28 Feb 2026');
  await expect(page.getByText(/No cross-currency total or ranking/)).toBeVisible();
  await expect(page.getByText(/no monthly PO history is published/i).first()).toBeVisible();

  // Keyboard Enter/Space toggles the disclosure with aria-expanded/controls.
  const toggle = table.getByRole('button', { name: /Expand details for IE01/ });
  await toggle.focus();
  await expect(toggle).toBeFocused();
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await page.keyboard.press('Enter');
  await expect(table.getByRole('button', { name: /Collapse details for IE01/ })).toHaveAttribute('aria-expanded', 'true');
  await expect(table.getByRole('region', { name: /Details for IE01/ })).toContainText('PO counts coverage 1 Jan 2026 to 28 Feb 2026');
  const collapse = table.getByRole('button', { name: /Collapse details for IE01/ });
  await collapse.focus();
  await page.keyboard.press('Space');
  await expect(table.getByRole('button', { name: /Expand details for IE01/ })).toHaveAttribute('aria-expanded', 'false');

  // Unavailable measures stay clearly labelled, never fake charts.
  await expect(page.getByRole('group', { name: 'Monthly PO activity: Unavailable' })).toContainText('No monthly purchase-order series is published');
  await expect(page.getByRole('group', { name: 'PO status mix: Unavailable' })).toContainText('Mutually exclusive Closed, Open on track and Overdue');
  await expect(page.getByRole('article', { name: 'Overdue orders' })).toContainText('No published overdue-order count');

  // All seven procurement routes remain linked once in area order.
  const expected = ['PO Overview', 'PO counts', 'Committed', 'Open Commitment', 'Commitment Ageing', 'Received', 'People'];
  expect(reportLinksFor('procurement')).toHaveLength(expected.length);
  const reports = page.getByRole('region', { name: 'Procurement reports' });
  for (const title of expected) {
    await expect(reports.getByRole('button', { name: new RegExp(`Open ${escapeRegExp(title)} report`) })).toBeVisible();
  }
});

test('all five areas show title, question, applied summary, Company First surface and report links', async ({ page }) => {
  await installAcceptanceRoutes(page);
  await openArea(page, 'procurement');
  const areaSpecs = [
    ['procurement', 'Procurement', 'Where are orders getting stuck'],
    ['payables', 'Finance & Payables', 'Which invoices came through without a PO'],
    ['projects', 'Projects & Margins', 'Which projects are losing margin'],
    ['suppliers', 'Suppliers', 'Which suppliers receive the most orders'],
    ['group-finance', 'Group finance', 'How much was invoiced in each company'],
  ];
  for (const [id, title, question] of areaSpecs) {
    await page.evaluate((hash) => { globalThis.location.hash = hash; }, `#/area/${id}`);
    await expect(page.getByRole('heading', { level: 1, name: title, exact: true })).toBeVisible();
    await waitSettled(page);
    await expect(page.locator('.area-page').getByRole('heading', { level: 1 })).toHaveCount(1);
    await expect(page.locator('.area-page .jo-cf')).toBeVisible();
    await expect(page.locator('.area-question')).toContainText(question);
    await expect(page.locator('.area-scope-band')).toContainText('Scope:');
    await expect(page.locator('.area-scope-band')).toContainText('Date basis:');
    await expect(page.locator('.area-scope-band .area-scope-eur')).toHaveCount(1);
    const reports = page.getByRole('region', { name: `${title} reports` });
    const labels = reportLinksFor(id);
    expect(labels.length).toBeGreaterThan(0);
    for (const label of labels) {
      await expect(reports.getByRole('button', { name: new RegExp(`Open ${escapeRegExp(label)} report`) })).toBeVisible();
    }
  }

  // Honest unavailable states remain per area (no empty decorative charts).
  await page.evaluate(() => { globalThis.location.hash = '#/area/projects'; });
  await expect(page.getByRole('group', { name: 'Project margin forecast: Unavailable' })).toBeVisible();
  await expect(page.getByRole('group', { name: 'Projects to review: Unavailable' })).toBeVisible();
  await page.evaluate(() => { globalThis.location.hash = '#/area/suppliers'; });
  await expect(page.getByRole('group', { name: 'Top three suppliers: Unavailable' })).toBeVisible();
  await page.evaluate(() => { globalThis.location.hash = '#/area/group-finance'; });
  await expect(page.getByRole('group', { name: 'Consolidated Group EUR: Unavailable' })).toHaveCount(0);
  await expect(page.locator('.area-scope-eur').getByRole('button', { name: 'Group EUR' })).toBeEnabled();
});

test('Group finance Live Allocation reads summary and Coverage, handles unavailable states and links to the report', async ({ page }) => {
  await installAcceptanceRoutes(page);
  await openArea(page, 'group-finance');

  const allocation = page.getByRole('region', { name: 'Live Allocation' });
  await expect(allocation.getByRole('heading', { name: 'Live Allocation' })).toBeVisible();
  await expect(allocation).toContainText('Synthetic calculation, not reconciled to SAP');
  const totals = allocation.getByRole('region', { name: 'Allocation summary totals' });
  await expect(totals).toContainText('IE01');
  await expect(totals).toContainText('DOCUMENT');
  await expect(totals).toContainText('LOCAL');
  await expect(totals).toContainText('EUR 160.00');
  await expect(allocation).toContainText('Data version 8');
  await expect(allocation).toContainText('Source: published allocation ·');
  const coverage = allocation.getByRole('region', { name: 'Allocation coverage' });
  await expect(coverage).toContainText('IE01');
  await expect(allocation).toContainText('Source: published allocation coverage');
  await expect(allocation.getByRole('button', { name: 'Open report — the Allocation report' })).toBeVisible();

  await allocation.getByRole('button', { name: 'Open report — the Allocation report' }).click();
  await expect(page).toHaveURL(/#\/report\/allocation$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Allocation', exact: true })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Allocation summary totals table' })).toContainText('IE01');
});

test('Group finance Live Allocation shows unpublished and empty states without invented totals', async ({ page }) => {
  await installAcceptanceRoutes(page, {
    handle: async (route) => {
      const path = decodeURIComponent(new URL(route.request().url()).pathname);
      if (path.includes('/allocation/summary(')) {
        await route.fulfill({
          status: 424, contentType: 'application/json',
          body: JSON.stringify({ error: { code: 'SourceNotPublished', message: 'Allocation summary has not been published' } }),
        });
        return true;
      }
      if (path.endsWith('/allocation/Coverage')) {
        await route.fulfill({ json: { value: [] } });
        return true;
      }
      return false;
    },
  });
  await openArea(page, 'group-finance');
  const allocation = page.getByRole('region', { name: 'Live Allocation' });
  await expect(allocation).toContainText('— Not published yet.');
  await expect(allocation).toContainText('— No matching rows.');
  await expect(allocation).not.toContainText('EUR 160.00');
  await expect(allocation.getByRole('button', { name: 'Open report — the Allocation report' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Group finance reports' })
    .getByRole('button', { name: 'Open Allocation report' })).toBeVisible();
});

test('partial data shows one concise warning with Review coverage, and all five areas fit 320 and 1440', async ({ page }) => {
  await installAcceptanceRoutes(page);
  await openArea(page, 'payables', { companies: ['IE01'], from: '2025-12-01', to: '2026-02-28' });

  const warning = page.locator('.area-partial-warning');
  await expect(warning).toHaveCount(1);
  await expect(warning).toContainText('Partial data.');
  await warning.getByRole('button', { name: 'Review coverage' }).click();
  await expect(page.locator('#area-coverage')).toBeFocused();

  for (const [id, title] of [
    ['procurement', 'Procurement'],
    ['payables', 'Finance & Payables'],
    ['projects', 'Projects & Margins'],
    ['suppliers', 'Suppliers'],
    ['group-finance', 'Group finance'],
  ]) {
    for (const viewport of [{ width: 1440, height: 900 }, { width: 320, height: 844 }]) {
      await page.setViewportSize(viewport);
      await page.evaluate((hash) => { globalThis.location.hash = hash; }, `#/area/${id}`);
      await expect(page.getByRole('heading', { level: 1, name: title, exact: true })).toBeVisible();
      await waitSettled(page);
      expect(await pageOverflow(page), `${id} page overflow at ${viewport.width}`).toBeLessThanOrEqual(0);
      const panelOverflow = await page.evaluate(() => {
        const root = globalThis.document.querySelector('.area-page');
        if (!root) return -1;
        return [...root.querySelectorAll('.area-panel, .area-card, .cf-panel')]
          .filter((el) => el.scrollWidth > el.clientWidth + 1).length;
      });
      expect(panelOverflow, `${id} panel overflow at ${viewport.width}`).toBe(0);
    }
  }
  expect(AREAS.map((area) => area.id)).toEqual(['procurement', 'payables', 'projects', 'suppliers', 'group-finance']);
});

test('AUD-202: all five areas fit a 390px phone in company currency and Group EUR, with the head and scope band inside the viewport', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await installAcceptanceRoutes(page);
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Home', level: 1 })).toBeVisible();
  await chooseScope(page, { companies: ['IE01', 'AE01', 'EU02', 'EU03'] });
  const areas = [
    ['procurement', 'Procurement'],
    ['payables', 'Finance & Payables'],
    ['projects', 'Projects & Margins'],
    ['suppliers', 'Suppliers'],
    ['group-finance', 'Group finance'],
  ];
  for (const [id, title] of areas) {
    await page.evaluate((hash) => { globalThis.location.hash = hash; }, `#/area/${id}`);
    await expect(page.getByRole('heading', { level: 1, name: title, exact: true })).toBeVisible();
    await waitSettled(page);
    for (const currency of ['Company currency', 'Group EUR']) {
      if (currency === 'Group EUR') {
        const eurButton = page.locator('.area-scope-eur').getByRole('button', { name: 'Group EUR' });
        await expect(eurButton).toBeEnabled();
        await eurButton.click();
        await waitSettled(page);
      }
      const dims = await page.evaluate(() => {
        const root = globalThis.document.documentElement;
        const box = (selector) => {
          const el = globalThis.document.querySelector(selector);
          const rect = el.getBoundingClientRect();
          return { left: rect.left, right: rect.right, scrollWidth: el.scrollWidth, clientWidth: el.clientWidth };
        };
        return {
          viewport: globalThis.innerWidth,
          document: root.scrollWidth,
          body: globalThis.document.body.scrollWidth,
          head: box('.area-head'),
          band: box('.area-scope-band'),
        };
      });
      expect(dims.document, `${id} ${currency} page overflow at 390px`).toBeLessThanOrEqual(dims.viewport);
      expect(dims.body, `${id} ${currency} body overflow at 390px`).toBeLessThanOrEqual(dims.viewport);
      for (const [name, part] of [['head', dims.head], ['scope band', dims.band]]) {
        expect(part.left, `${id} ${currency} ${name} starts inside the viewport`).toBeGreaterThanOrEqual(-1);
        expect(part.right, `${id} ${currency} ${name} ends inside the viewport`).toBeLessThanOrEqual(dims.viewport + 1);
        expect(part.scrollWidth, `${id} ${currency} ${name} wraps without clipping`).toBeLessThanOrEqual(part.clientWidth + 1);
      }
    }
    await page.locator('.area-scope-eur').getByRole('button', { name: 'Company currency' }).click();
    await waitSettled(page);
  }
});
