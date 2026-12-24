// AUD-73, AUD-85: Home lists the first companies of a large group and holds its place while it loads.
import { test, expect } from '@playwright/test';
import { installManyCompanies, openHomeForAll } from './many-companies.js';

const breakdown = (page) => page.locator('section.cf-short');
const financials = (page) => page.getByRole('region', { name: 'Financials' });
const companyRows = (page) => breakdown(page).getByRole('button', { name: /^(Expand|Collapse) details for Z0/ });
const top = (page, section) => page.locator(`[data-home-section="${section}"]`).evaluate((el) => el.getBoundingClientRect().top + el.ownerDocument.defaultView.scrollY);

test('the company breakdown shows eight of the companies until all are asked for', async ({ page }) => {
  const { release } = await installManyCompanies(page);
  release();
  await openHomeForAll(page);
  await expect(companyRows(page)).toHaveCount(8);
  await expect(breakdown(page).getByText('8 of 25 companies')).toBeVisible();

  // A search still looks through every company.
  await breakdown(page).getByRole('searchbox').fill('Made-up company 25');
  await expect(companyRows(page)).toHaveCount(1);
  await breakdown(page).getByRole('searchbox').fill('');

  await breakdown(page).getByRole('button', { name: 'Show all 25 companies' }).click();
  await expect(companyRows(page)).toHaveCount(25);
  await breakdown(page).getByRole('button', { name: 'Show fewer companies' }).click();
  await expect(companyRows(page)).toHaveCount(8);
});

test('the company the chart is focused on stays in the short list, at the top', async ({ page }) => {
  const { release } = await installManyCompanies(page);
  release();
  await openHomeForAll(page);
  await breakdown(page).getByRole('button', { name: 'Show all 25 companies' }).click();
  await breakdown(page).getByRole('button', { name: /^Expand details for Z009/ }).click();
  await breakdown(page).getByRole('button', { name: /^Focus chart on Z009/ }).click();
  await breakdown(page).getByRole('button', { name: 'Show fewer companies' }).click();
  await expect(companyRows(page)).toHaveCount(8);
  await expect(companyRows(page).first()).toHaveAccessibleName(/Z009/);
});

test('Financials lists the eight largest bars and eight table rows', async ({ page }) => {
  const { release } = await installManyCompanies(page);
  release();
  await openHomeForAll(page);
  const panel = financials(page);
  await expect(panel.locator('.jo-rank')).toHaveCount(8);
  await expect(panel.locator('.jo-rank').first()).toContainText('Z015');
  await expect(panel.locator('.jo-company-table tbody tr')).toHaveCount(8);
  await panel.getByRole('button', { name: 'Show all 15 companies' }).first().click();
  await expect(panel.locator('.jo-rank')).toHaveCount(15);
  await expect(panel.locator('.jo-company-table tbody tr')).toHaveCount(15);
});

test('the sections below stay where they are when the figures arrive', async ({ page }) => {
  const { release } = await installManyCompanies(page);
  await openHomeForAll(page);
  await expect(companyRows(page)).toHaveCount(8);
  await expect(financials(page).locator('.jo-company-table tbody tr')).toHaveCount(8);
  const sections = ['activity', 'financials'];
  const before = [];
  for (const section of sections) before.push(await top(page, section));
  const height = (await financials(page).boundingBox()).height;

  release();
  await expect(financials(page).locator('.jo-rank')).toHaveCount(8);
  await page.waitForLoadState('networkidle');

  for (const [index, section] of sections.entries()) {
    expect(Math.abs(await top(page, section) - before[index]), section).toBeLessThan(150);
  }
  expect(Math.abs((await financials(page).boundingBox()).height - height), 'Financials height').toBeLessThan(350);
});

// The placeholder shows only while Home has no company rows yet, which a browser test cannot hold on to. Its size is
// therefore read by putting one into the loaded panel and comparing it with the rows it stands for.
for (const [count, rows] of [[1, 1], [2, 2], [25, 8]]) {
  test(`the room held for ${count} chosen companies fits ${rows} rows`, async ({ page }) => {
    const { release } = await installManyCompanies(page, count);
    release();
    await openHomeForAll(page);
    await expect(companyRows(page)).toHaveCount(rows);
    const sizes = await breakdown(page).evaluate((panel) => {
      const table = panel.querySelector('.cf-company-table').getBoundingClientRect().height;
      const more = panel.querySelector('.short-list-more')?.getBoundingClientRect().height ?? 0;
      const placeholder = panel.ownerDocument.createElement('div');
      placeholder.className = 'cf-state-loading';
      panel.append(placeholder);
      const held = placeholder.getBoundingClientRect().height;
      placeholder.remove();
      return { held, shown: table + more };
    });
    expect(Math.abs(sizes.held - sizes.shown), JSON.stringify(sizes)).toBeLessThan(80);
  });
}
