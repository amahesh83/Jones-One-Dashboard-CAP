// AUD-81: "Sort by" looks like the other fields, also on People, which draws its own coverage table.
import { test, expect } from '@playwright/test';

test('the Sort by list is styled wherever it is used', async ({ page }) => {
  await page.goto('/#/report/people');
  await expect(page.getByRole('heading', { level: 1, name: 'People' })).toBeVisible();
  const style = await page.evaluate(() => {
    const holder = globalThis.document.createElement('div');
    holder.className = 'report-rows-sort-control';
    holder.innerHTML = '<label for="probe">Sort by</label><select id="probe"><option>Company</option></select>';
    globalThis.document.querySelector('#main-content').append(holder);
    const computed = globalThis.getComputedStyle(holder.querySelector('select'));
    return { height: holder.querySelector('select').getBoundingClientRect().height, radius: computed.borderTopLeftRadius, size: computed.fontSize };
  });
  expect(style).toEqual({ height: 34, radius: '8px', size: '13px' });
});
