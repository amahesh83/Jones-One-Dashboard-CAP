// AUD-73: the company breakdown still shows its Coverage column at common laptop widths.
import { test, expect } from '@playwright/test';
import { installManyCompanies, openHomeForAll } from './many-companies.js';

for (const [width, height] of [[1280, 720], [1366, 768], [1440, 900]]) {
  test(`the company breakdown fits its panel at ${width} px`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    const { release } = await installManyCompanies(page);
    release();
    await openHomeForAll(page);
    const table = page.locator('section.cf-short .cf-company-table');
    await expect(table.getByText('4 of 4 measures published')).toHaveCount(8);
    const sizes = await table.evaluate((element) => {
      const holder = element.parentElement;
      const edge = holder.getBoundingClientRect().right;
      return {
        table: element.scrollWidth,
        room: holder.clientWidth,
        outside: [...element.querySelectorAll('tbody td:last-child *')].filter((part) => part.getBoundingClientRect().right > edge + 1).length,
      };
    });
    expect(sizes.table, JSON.stringify(sizes)).toBeLessThanOrEqual(sizes.room + 1);
    expect(sizes.outside, JSON.stringify(sizes)).toBe(0);

    // A company name wraps between its words, never inside one.
    const split = await table.locator('.cf-name').evaluateAll((names) => names.flatMap((name) => {
      const text = name.firstChild;
      return [...text.textContent.matchAll(/\S+/g)].filter((word) => {
        const range = name.ownerDocument.createRange();
        range.setStart(text, word.index);
        range.setEnd(text, word.index + word[0].length);
        return range.getClientRects().length > 1;
      }).map((word) => word[0]);
    }));
    expect(split).toEqual([]);
  });
}
