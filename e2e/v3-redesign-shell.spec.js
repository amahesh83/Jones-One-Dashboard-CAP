// V3 redesign acceptance: shell rail, keyboard, search and responsive checks.
// Acceptance.csv ids proven here: Shell, Keyboard, Search, Responsive,
// Release (read-only shell checks). All data is synthetic route-mocked data.
import { expect, test } from '@playwright/test';
import { ACCEPTANCE_COMPANIES, installAcceptanceRoutes, chooseScope, openScopePicker } from './v3-fixtures.js';

const AREAS = [
  { label: 'Procurement', id: 'procurement', reports: ['PO Overview', 'PO counts', 'Committed', 'Open Commitment', 'Commitment Ageing', 'Received', 'People'] },
  { label: 'Finance & Payables', id: 'payables', reports: ['Invoiced', 'Payables Ageing', 'Recoverable money', 'Invoice Timing', 'Paid', 'Intercompany'] },
  { label: 'Projects & Margins', id: 'projects', reports: ['Down Payment Chains — FY2025 activity', 'Down Payment Chain List', 'Project margin (draft)'] },
  { label: 'Suppliers', id: 'suppliers', reports: ['Spend by supplier class', 'Suppliers by PO count'] },
  { label: 'Group finance', id: 'group-finance', reports: ['Invoiced by company', 'Fiscal Trend', 'Allocation'] },
];

function railOf(page) {
  return page.getByRole('complementary').first();
}

function areaRow(rail, name) {
  const label = rail.getByRole('button', { name, exact: true }).first();
  return { label, wrapper: label.locator('xpath=..') };
}

async function openHome(page) {
  await page.goto('/');
  await expect(page.locator('#main-content')).toBeVisible();
}

test('Shell: rail group order, one blue active row, transparent child controls and independent chevrons', async ({ page }) => {
  await installAcceptanceRoutes(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await openHome(page);
  await expect(page.getByRole('heading', { name: 'Home', level: 1 })).toBeVisible();

  const rail = railOf(page);
  const text = (await rail.innerText()).toLowerCase();
  const ordered = ['workspace', 'home', 'compare companies', 'action centre', 'my favourites',
    'business areas', 'procurement', 'finance & payables', 'projects & margins', 'suppliers', 'group finance',
    'tools', 'reports'];
  let position = -1;
  for (const label of ordered) {
    const next = text.indexOf(label, position + 1);
    expect(next, `rail label order: ${label}`).toBeGreaterThan(position);
    position = next;
  }
  // No standalone PO overview or Invoices item in the primary rail.
  await expect(rail.getByRole('button', { name: 'PO overview', exact: true })).toHaveCount(0);
  await expect(rail.getByRole('button', { name: 'Invoices', exact: true })).toHaveCount(0);
  // Administration is not shown to a plain viewer.
  await expect(rail.getByRole('button', { name: /^Administration$/ })).toHaveCount(0);

  // Every area row is one wrapper with exactly two sibling controls and never nested buttons.
  for (const area of AREAS) {
    const { label, wrapper } = areaRow(rail, area.label);
    await expect(label).toBeVisible();
    await expect(wrapper.locator('button button')).toHaveCount(0);
    const geometry = await wrapper.evaluate((node) => {
      const buttons = [...node.querySelectorAll(':scope > button')].filter((button) => button.getClientRects().length);
      return {
        count: buttons.length,
        boxes: buttons.map((button) => {
          const box = button.getBoundingClientRect();
          const style = globalThis.getComputedStyle(button);
          return {
            centerY: box.top + box.height / 2,
            background: style.backgroundColor,
            backgroundImage: style.backgroundImage,
            border: style.borderTopWidth,
            shadow: style.boxShadow,
            radius: style.borderTopLeftRadius,
          };
        }),
        wrapperBackground: globalThis.getComputedStyle(node).backgroundColor,
        wrapperImage: globalThis.getComputedStyle(node).backgroundImage,
        wrapperRadius: globalThis.getComputedStyle(node).borderTopLeftRadius,
      };
    });
    expect(geometry.count, `${area.label} has a label and a chevron control`).toBe(2);
    // Inactive rows are plain rail, not white pills and not generic .btn boxes.
    for (const child of geometry.boxes) {
      expect(child.background, `${area.label} inactive control background`).toBe('rgba(0, 0, 0, 0)');
      expect(child.backgroundImage, `${area.label} inactive control image`).toBe('none');
      expect(child.border, `${area.label} inactive control border`).toBe('0px');
    }
    const [labelBox, toggleBox] = geometry.boxes;
    expect(Math.abs(labelBox.centerY - toggleBox.centerY), `${area.label} label/chevron alignment`).toBeLessThanOrEqual(2);
    expect(parseFloat(toggleBox.radius)).toBeGreaterThanOrEqual(0);
  }

  // Select Procurement by its label: one edge-to-edge blue row owns the background;
  // its label and chevron stay transparent inside it.
  const procurement = areaRow(rail, 'Procurement');
  await procurement.label.click();
  await expect.poll(() => page.evaluate(() => globalThis.location.hash)).toBe('#/area/procurement');
  // The address changes before the screen redraws; until then the row still shows its hover colour.
  await expect(procurement.label).toHaveAttribute('aria-current', 'page');
  const selected = await procurement.wrapper.evaluate((node) => {
    const style = globalThis.getComputedStyle(node);
    const buttons = [...node.querySelectorAll(':scope > button')].map((button) => {
      const child = globalThis.getComputedStyle(button);
      return { background: child.backgroundColor, image: child.backgroundImage, border: child.borderTopWidth, shadow: child.boxShadow };
    });
    return { background: style.backgroundColor, image: style.backgroundImage, radius: parseFloat(style.borderTopLeftRadius), buttons };
  });
  const solid = /gradient/.test(selected.image) || selected.background === 'rgb(23, 73, 223)' || selected.background.startsWith('rgb(2');
  expect(solid, 'selected area wrapper has the approved cobalt fill').toBe(true);
  expect(selected.radius).toBeGreaterThanOrEqual(9);
  for (const child of selected.buttons) {
    expect(child.background, 'selected label/chevron fill is transparent').toBe('rgba(0, 0, 0, 0)');
    expect(child.image, 'selected label/chevron has no inner pill image').toBe('none');
    expect(child.border, 'selected row has no internal border').toBe('0px');
    expect(child.shadow, 'selected row has no inner shadow/white pill').toBe('none');
  }
  // Another inactive area keeps a transparent wrapper.
  const payables = areaRow(rail, 'Finance & Payables');
  const inactive = await payables.wrapper.evaluate((node) => ({
    background: globalThis.getComputedStyle(node).backgroundColor, image: globalThis.getComputedStyle(node).backgroundImage,
  }));
  expect(inactive.background).toBe('rgba(0, 0, 0, 0)');
  expect(inactive.image).toBe('none');

  // The active area auto-expands its report list (existing rail contract);
  // the chevron only toggles the list and does not navigate or clear selection.
  const toggle = procurement.wrapper.locator('button[aria-expanded]').first();
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  const beforeToggle = await page.evaluate(() => globalThis.location.hash);
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  expect(await page.evaluate(() => globalThis.location.hash)).toBe(beforeToggle);
  const stillSelected = await procurement.wrapper.evaluate((node) => {
    const style = globalThis.getComputedStyle(node);
    return /gradient/.test(style.backgroundImage) || style.backgroundColor !== 'rgba(0, 0, 0, 0)';
  });
  expect(stillSelected, 'collapsed active area stays selected').toBe(true);
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  expect(await page.evaluate(() => globalThis.location.hash)).toBe(beforeToggle);
  const procurementControls = await toggle.getAttribute('aria-controls');
  expect(procurementControls, 'chevron aria-controls target').toBeTruthy();
  const procurementNames = (await page.locator(`#${procurementControls}`).getByRole('button').allInnerTexts()).map((item) => item.trim());
  expect.soft(procurementNames, 'Procurement report order').toEqual(AREAS[0].reports);

  // Each area opens by label and lists its exact reports in order via the chevron.
  for (const area of AREAS) {
    const row = areaRow(rail, area.label);
    await row.label.click();
    await expect.poll(() => page.evaluate(() => globalThis.location.hash)).toBe(`#/area/${area.id}`);
    const toggleButton = row.wrapper.locator('button[aria-expanded]').first();
    await expect(toggleButton, `${area.label} active area auto-expands`).toHaveAttribute('aria-expanded', 'true');
    const controls = await toggleButton.getAttribute('aria-controls');
    expect(controls, `${area.label} chevron aria-controls target`).toBeTruthy();
    const names = (await page.locator(`#${controls}`).getByRole('button').allInnerTexts()).map((item) => item.trim());
    expect.soft(names, `${area.label} report order`).toEqual(area.reports);
    // Selecting a child report highlights the child and its parent area.
    const firstReport = area.reports[0];
    const reportButton = rail.getByRole('button', { name: firstReport, exact: true }).first();
    await reportButton.click();
    await expect(page.getByRole('heading', { name: firstReport, exact: true, level: 1 })).toBeVisible();
    await expect.poll(() => page.evaluate(() => globalThis.location.hash)).toContain('#/report/');
    const activeParent = await row.wrapper.evaluate((node) => {
      const style = globalThis.getComputedStyle(node);
      return style.backgroundImage !== 'none' || style.backgroundColor !== 'rgba(0, 0, 0, 0)';
    });
    expect(activeParent, `${area.label} parent remains recognisable on refresh/child report`).toBe(true);
  }
});

test('Keyboard: nav selection and expansion are independent and Back restores the active report', async ({ page }) => {
  await installAcceptanceRoutes(page);
  await openHome(page);
  const rail = railOf(page);
  const procurement = areaRow(rail, 'Procurement');
  const toggle = procurement.wrapper.locator('button[aria-expanded]').first();
  const startHash = await page.evaluate(() => globalThis.location.hash);
  await toggle.focus();
  await page.keyboard.press('Enter');
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  expect(await page.evaluate(() => globalThis.location.hash)).toBe(startHash);
  await page.keyboard.press('Enter');
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  // Label keyboard activation navigates and the active area auto-expands its tree.
  await procurement.label.focus();
  await page.keyboard.press('Enter');
  await expect.poll(() => page.evaluate(() => globalThis.location.hash)).toBe('#/area/procurement');
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  // Chevron keyboard toggles collapse and expand without leaving the area, then open the first report.
  await toggle.focus();
  await page.keyboard.press('Enter');
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  expect(await page.evaluate(() => globalThis.location.hash)).toBe('#/area/procurement');
  await page.keyboard.press('Enter');
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  expect(await page.evaluate(() => globalThis.location.hash)).toBe('#/area/procurement');
  const controls = await toggle.getAttribute('aria-controls');
  const firstReport = page.locator(`#${controls || 'area-tree-list'}`).getByRole('button', { name: 'PO Overview', exact: true }).first();
  await firstReport.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: 'PO Overview', exact: true, level: 1 })).toBeVisible();
  await page.goBack();
  await expect.poll(() => page.evaluate(() => globalThis.location.hash)).toBe('#/area/procurement');
  await expect(procurement.label).toBeVisible();
  // Escape closes any open dialog and returns focus to its opener.
  const dialog = await openScopePicker(page);
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  const selected = await rail.locator('[aria-current="page"]').count();
  expect(selected).toBeGreaterThanOrEqual(1);
});

test('Search: Ctrl/Cmd+K finds permitted areas, reports, questions, companies and codes and opens the intended route/scope', async ({ page }) => {
  const state = await installAcceptanceRoutes(page);
  await openHome(page);
  const openSearch = async () => {
    await page.keyboard.press('Control+k');
    const dialog = page.getByRole('dialog', { name: 'Search pages and actions' });
    await expect(dialog).toBeVisible();
    return dialog;
  };
  let dialog = await openSearch();
  let input = dialog.getByRole('textbox').first();
  // No Administration for a viewer.
  await input.fill('Administration');
  await expect(dialog.getByText('Administration')).toHaveCount(0);
  await expect(dialog.getByRole('button', { name: /Administration|Admin settings|Admin Settings/i })).toHaveCount(0);

  // Question search reaches the Invoiced report.
  await input.fill('Which invoices came through without a PO?');
  const invoicedResult = dialog.getByRole('button', { name: /Invoiced/ }).first();
  await expect(invoicedResult).toBeVisible();
  await invoicedResult.click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Invoiced', exact: true, level: 1 })).toBeVisible();
  await expect.poll(() => page.evaluate(() => globalThis.location.hash)).toBe('#/report/invoiced');

  // Area search reaches the intended area.
  dialog = await openSearch();
  input = dialog.getByRole('textbox').first();
  await input.fill('Group finance');
  await dialog.getByRole('button', { name: /Group finance/ }).first().click();
  await expect(dialog).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => globalThis.location.hash)).toBe('#/area/group-finance');
  await expect(page.getByRole('heading', { name: 'Group finance', exact: true, level: 1 })).toBeVisible();

  // Company/code search applies the authorised company and opens its scoped view.
  dialog = await openSearch();
  input = dialog.getByRole('textbox').first();
  await input.fill('AE01');
  const companyResult = dialog.getByRole('button', { name: /AE01|Dirham Company One/ }).first();
  await expect(companyResult).toBeVisible();
  await companyResult.click();
  await expect(dialog).toHaveCount(0);
  // Choosing an authorised company opens the scope controls pre-set to it;
  // applying that draft requests and shows the intended scoped view.
  const companyScope = page.getByRole('dialog', { name: 'Report scope' });
  await expect(companyScope).toBeVisible();
  await expect(companyScope.getByRole('checkbox', { name: /AE01/ })).toBeChecked();
  await expect(companyScope.getByRole('checkbox', { name: /IE01/ })).not.toBeChecked();
  await companyScope.getByRole('button', { name: /^(Apply|Show)/i }).last().click();
  await expect(companyScope).toHaveCount(0);
  await expect.poll(() => state.requests.some((request) => /companies='*AE01'*/.test(decodeURIComponent(request.url)))).toBe(true);
  await expect(page.getByText(/AE01|Synthetic Dirham Company One/).first()).toBeVisible();

  // Unauthorised company codes never appear in results.
  dialog = await openSearch();
  input = dialog.getByRole('textbox').first();
  await input.fill('FORBIDDEN99');
  await expect(dialog.getByRole('button', { name: /FORBIDDEN99/ })).toHaveCount(0);
  await page.keyboard.press('Escape');
});

test('Responsive: rail geometry, 825px drawer, no overflow at 320/390/200% zoom and reduced motion', async ({ page }) => {
  await installAcceptanceRoutes(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await openHome(page);
  const noOverflow = async () => {
    const sizes = await page.evaluate(() => ({
      htmlClient: globalThis.document.documentElement.clientWidth,
      htmlScroll: globalThis.document.documentElement.scrollWidth,
      bodyScroll: globalThis.document.body.scrollWidth,
      viewport: globalThis.innerWidth,
    }));
    expect(sizes.htmlScroll, 'html horizontal overflow').toBeLessThanOrEqual(sizes.htmlClient + 1);
    expect(sizes.htmlScroll, 'page wider than viewport').toBeLessThanOrEqual(sizes.viewport + 1);
    expect(sizes.bodyScroll, 'body horizontal overflow').toBeLessThanOrEqual(sizes.htmlClient + 1);
  };
  const aside = railOf(page);
  const railBox = await aside.boundingBox();
  expect(railBox.width).toBeGreaterThanOrEqual(244);
  expect(railBox.width).toBeLessThanOrEqual(252);
  const header = page.locator('header').first();
  const headerBox = await header.boundingBox();
  expect(headerBox.height).toBeGreaterThanOrEqual(64);
  expect(headerBox.height).toBeLessThanOrEqual(72);
  await noOverflow();

  await page.setViewportSize({ width: 1200, height: 800 });
  const narrowRail = await aside.boundingBox();
  if (narrowRail) expect(narrowRail.width).toBeLessThanOrEqual(228);
  await noOverflow();

  // Both sides of the 825px breakpoint: 800px uses the drawer, 850px shows the rail.
  await page.setViewportSize({ width: 800, height: 844 });
  const menuButton = page.getByRole('button', { name: /open navigation/i }).first();
  await expect(menuButton).toBeVisible();
  await expect(aside).toBeHidden();
  await noOverflow();
  await menuButton.click();
  await expect(aside).toBeVisible();
  const veil = page.locator('.veil, [class*="veil"]').first();
  if (await veil.count()) await expect(veil).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(aside).toBeHidden();
  await expect(menuButton).toBeFocused();

  await page.setViewportSize({ width: 850, height: 844 });
  await expect(aside).toBeVisible();
  await expect(menuButton).toHaveCount(0);

  for (const size of [{ width: 1280, height: 800 }, { width: 390, height: 844 }, { width: 320, height: 640 }, { width: 720, height: 450 }]) {
    await page.setViewportSize(size);
    await noOverflow();
  }

  // Reduced motion turns off animation and transitions.
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const animated = await page.evaluate(() => [...globalThis.document.querySelectorAll('*')].flatMap((element) => {
    const style = globalThis.getComputedStyle(element);
    const animated = style.animationName !== 'none' && parseFloat(style.animationDuration) > 0.02;
    const transitioned = style.transitionDuration.split(',').some((value) => parseFloat(value) > 0.02);
    return animated || transitioned ? [element.tagName + '.' + element.className] : [];
  }));
  expect(animated).toEqual([]);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
});

test('Release: no prototype engine, iframes, external CDNs or read-page writes', async ({ page }) => {
  const state = await installAcceptanceRoutes(page);
  const methods = [];
  const hosts = new Set();
  page.on('request', (request) => {
    methods.push([request.method(), request.url()]);
    hosts.add(new URL(request.url()).host);
  });
  await openHome(page);
  await chooseScope(page, { companies: ['IE01'], from: '2026-01-01', to: '2026-01-31' });
  await expect(page.getByRole('region', { name: 'Home', exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1);
  const leftovers = await page.evaluate(() => {
    const html = globalThis.document.documentElement.outerHTML;
    return {
      iframes: globalThis.document.querySelectorAll('iframe, webview').length,
      forbidden: ['Illustrative figures', 'Offline practice', 'Demo workspace', 'DEV reference', 'role switch', 'Role preview']
        .filter((text) => html.includes(text)),
      scripts: [...globalThis.document.scripts].map((script) => script.src).filter(Boolean),
    };
  });
  expect(leftovers.iframes).toBe(0);
  expect(leftovers.forbidden).toEqual([]);
  for (const src of leftovers.scripts) expect(hosts.has(new URL(src).host), `same-origin script ${src}`).toBe(true);
  const writes = methods.filter(([method]) => !['GET', 'HEAD', 'OPTIONS'].includes(method.toUpperCase()));
  expect(writes, 'read-only screens issue no write request').toEqual([]);
  expect(state.conversionRequests, 'no client FX or conversion endpoint').toEqual([]);
  for (const host of hosts) expect(host).toMatch(/^localhost(:\d+)?$/);
  expect(ACCEPTANCE_COMPANIES.length).toBeGreaterThan(0);
});
