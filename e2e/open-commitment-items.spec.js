// Pilot U3: "View items" beside a PO group and the list of its order lines. The detail service is answered by the
// test, as docs/drill-down-pilot-contract.md describes it. Synthetic values only.
import { expect, test } from '@playwright/test';
import axe from 'axe-core';

const group = (category, extra = {}) => ({
  version: 8, company_code: 'S001', category, basis: 'DOCUMENT', currency: 'BHD', open_commitment: '90.125000', line_count: 9,
  ...extra,
});
const GROUPS = [group('PO'), group('SCHEDULING_AGREEMENT', { open_commitment: '5.000000' })];

const line = (index) => ({
  row_key: `S001/SYNORDER${index}/00010`, document_key: `SYNORDER${index}`, line_key: '00010',
  document_date: '2026-01-05', age_days: 40, bucket: '31-60', currency: 'BHD', open: '1.500', ordered: '2.000',
  received: '1.000', invoiced: '0.500', supplier_code: `VEND${index}`, purchasing_group: 'G01',
  delivery_completed: false, final_invoice: false, invoice_expected: true, return_item: false, row_check: true,
});

const answer = (body, extra = {}) => ({
  state: 'READY', version: 8, detail_version: 3, published_at: '2026-01-06T10:00:00Z', parent_total: '90.125',
  population_total: '90.125', population_rows: 60, filtered_total: '90.125', filtered_rows: 60, ties: true,
  rows: [line(body.marker ? 51 : 1), line(body.marker ? 52 : 2)], next_marker: body.marker ? '' : 'MARKER1', ...extra,
});

// `reply(body)` gives the next answer: an object for 200, or [status, code] for a refusal.
async function open(page, reply = (body) => answer(body)) {
  const asked = [];
  await page.route(/\/odata\/v4\/open-commitment\//, async (route) => {
    const path = decodeURIComponent(new URL(route.request().url()).pathname);
    if (path.includes('/summary(')) return route.fulfill({ json: { version: 8, totals: [], not_published: [] } });
    return route.fulfill({ json: { '@odata.count': GROUPS.length, value: GROUPS } });
  });
  await page.route(/\/odata\/v4\/open-commitment-detail\//, async (route) => {
    const request = route.request();
    if (request.method() === 'GET') return route.fulfill({ json: {}, headers: { 'x-csrf-token': 'synthetic-token' } });
    const body = request.postDataJSON();
    asked.push({ ...body, token: request.headers()['x-csrf-token'] });
    const given = reply(body);
    if (!Array.isArray(given)) return route.fulfill({ json: given });
    return route.fulfill({ status: given[0], json: { error: { code: given[1], message: 'SYNTHETIC SERVER TEXT' } } });
  });
  await page.goto('/');
  await expect(page.getByText('Unaudited management information')).toBeVisible();
  await page.evaluate(() => { globalThis.location.hash = '#/report/open-commitment/rows'; });
  await page.locator('.scope-summary').click();
  const scope = page.getByRole('dialog', { name: 'Report scope' });
  await scope.getByRole('checkbox', { name: 'S001', exact: true }).check();
  await scope.getByRole('button', { name: 'Show' }).click();
  await expect(page.getByRole('region', { name: 'Open Commitment report' })).toBeVisible();
  return asked;
}

const viewItems = (page) => page.getByRole('button', { name: 'View items: S001, DOCUMENT basis, BHD' });
const list = (page) => page.getByRole('region', { name: 'Order lines', exact: true });

test('View items on a PO group lists its order lines and pages by the service\'s marker', async ({ page }) => {
  const asked = await open(page);
  // Only the PO group offers it.
  await expect(viewItems(page)).toHaveCount(1);
  await viewItems(page).click();
  await expect(list(page).getByRole('heading', { name: 'Order lines · S001 · Document · BHD' })).toBeFocused();
  await expect(list(page).getByRole('cell', { name: 'SYNORDER1', exact: true })).toBeVisible();
  await expect(list(page)).toContainText('Published total BHD 90.13. 60 order lines open, BHD 90.13. Published 6 Jan 2026.');
  await expect(list(page)).toContainText('Export of these rows is not available yet.');
  expect(asked[0]).toEqual({
    companies: expect.any(String), company_code: 'S001', basis: 'DOCUMENT', currency: 'BHD', category: 'PO',
    expected_version: 8, sort: 'document_key asc', top: 50, token: 'synthetic-token',
  });
  expect(new URL(page.url()).hash).toBe('#/report/open-commitment/rows?slice=company%3DS001%3Bbasis%3DDOCUMENT%3Bcurrency%3DBHD');

  await list(page).getByRole('button', { name: 'Next page' }).click();
  await expect(list(page).getByRole('cell', { name: 'SYNORDER51', exact: true })).toBeVisible();
  expect(asked.at(-1)).toMatchObject({ marker: 'MARKER1', expected_version: 8, expected_detail_version: 3 });
  // A new order starts at the first page again, still on the versions of the first answer.
  await list(page).getByRole('button', { name: /^Open/ }).click();
  await expect.poll(() => asked.at(-1).sort).toMatch(/^open (asc|desc)$/);
  expect(asked.at(-1).marker).toBeUndefined();
  expect(asked.at(-1).expected_detail_version).toBe(3);

  await page.addScriptTag({ content: axe.source });
  expect(await list(page).evaluate(async (element) => (await element.ownerDocument.defaultView.axe.run(element))
    .violations.map(({ id, nodes }) => ({ id, targets: nodes.map((node) => node.target) })))).toEqual([]);

  await list(page).getByRole('button', { name: 'Back to totals' }).click();
  await expect(list(page)).toHaveCount(0);
});

test('what is typed stays in memory; only the company, basis, currency and age band reach the address', async ({ page }) => {
  const console = [];
  page.on('console', (message) => console.push(message.text()));
  const asked = await open(page);
  await viewItems(page).click();
  await expect(list(page).getByRole('cell', { name: 'SYNORDER1', exact: true })).toBeVisible();
  const before = asked.length;
  await list(page).getByLabel('Order or supplier code starts with').fill('two words');
  await list(page).getByRole('button', { name: 'Apply' }).click();
  await expect(list(page).getByRole('alert')).toContainText('letters and digits only');
  expect(asked).toHaveLength(before);
  await list(page).getByLabel('Order or supplier code starts with').fill('SECRETSEARCH');
  await list(page).getByLabel('Supplier code', { exact: true }).fill('SECRETSUP');
  await list(page).getByRole('button', { name: 'Apply' }).click();
  await expect.poll(() => asked.at(-1).search).toBe('SECRETSEARCH');
  expect(asked.at(-1).supplier_code).toBe('SECRETSUP');
  await list(page).getByLabel('Age band').selectOption('91-plus');
  await expect.poll(() => asked.at(-1).bucket).toBe('91+');
  expect(new URL(page.url()).hash).toContain('ageGroup%3D91-plus');

  const kept = await page.evaluate(() => JSON.stringify([
    globalThis.location.href, globalThis.history.state, { ...globalThis.localStorage }, { ...globalThis.sessionStorage },
  ]));
  for (const value of ['SECRETSEARCH', 'SECRETSUP', 'SYNORDER', 'MARKER1']) {
    expect(kept).not.toContain(value);
    expect(console.join('\n')).not.toContain(value);
  }
  // After a reload only the address remains: the list opens again without the typed filters.
  await page.reload();
  await expect(list(page).getByRole('cell', { name: 'SYNORDER1', exact: true })).toBeVisible();
  expect(asked.at(-1)).toMatchObject({ bucket: '91+' });
  expect(asked.at(-1).search).toBeUndefined();
  await expect(list(page).getByLabel('Order or supplier code starts with')).toHaveValue('');
});

test('each answer is said in its own words, never as an empty or zero list', async ({ page }) => {
  let next;
  const asked = await open(page, (body) => next(body));
  const waiting = () => ({ state: 'WAITING', version: 8, detail_version: null, parent_total: '90.125', ties: false, rows: [] });
  next = waiting;
  await viewItems(page).click();
  await expect(list(page)).toContainText('Transactions not available yet');
  await expect(list(page)).toContainText('Published total BHD 90.13.');
  await expect(list(page)).not.toContainText(/0 rows|order lines open/);
  next = (body) => answer(body);
  await list(page).getByRole('button', { name: 'Check again' }).click();
  await expect(list(page).getByRole('cell', { name: 'SYNORDER1', exact: true })).toBeVisible();

  const search = async (value) => {
    await list(page).getByLabel('Order or supplier code starts with').fill(value);
    await list(page).getByRole('button', { name: 'Apply' }).click();
  };
  next = (body) => answer(body, { filtered_rows: 0, filtered_total: '0.000', rows: [], next_marker: '' });
  await search('NONE');
  await expect(list(page)).toContainText('No match.');
  next = (body) => answer(body);
  await list(page).getByRole('button', { name: 'Clear filters' }).click();
  await expect(list(page).getByRole('cell', { name: 'SYNORDER1', exact: true })).toBeVisible();
  expect(asked.at(-1).search).toBeUndefined();

  next = (body) => answer(body, { state: 'NO_ROWS', filtered_rows: 0, population_rows: 0, rows: [], next_marker: '' });
  await search('A1');
  await expect(list(page)).toContainText('Nothing open here.');

  for (const [status, code, words] of [
    [400, 'Bad', 'Could not show this. Start again from the total.'],
    [404, 'NotFound', 'This item is not available.'],
    [424, 'SourceNotPublished', 'Not published.'],
    [503, 'Unavailable', 'Could not load. Try again.'],
  ]) {
    next = () => [status, code];
    await search(`S${status}`);
    await expect(list(page).getByRole('alert')).toContainText(words);
    await expect(list(page)).not.toContainText('SYNTHETIC SERVER TEXT');
    await expect(list(page).getByRole('cell')).toHaveCount(0);
  }
});

for (const [status, code, words] of [
  [401, 'Unauthenticated', 'Sign in again.'],
  [403, 'Forbidden', 'You do not have access.'],
  [409, 'VersionChanged', 'The data has changed. Refresh.'],
]) {
  test(`after a ${status} what was typed and shown is cleared`, async ({ page }) => {
    let refuse = false;
    const asked = await open(page, (body) => (refuse ? [status, code] : answer(body)));
    await viewItems(page).click();
    await expect(list(page).getByRole('cell', { name: 'SYNORDER1', exact: true })).toBeVisible();
    const fields = ['Order or supplier code starts with', 'Supplier code', 'Purchasing group', 'Ordered from', 'Ordered to',
      'Open from', 'Open to'].map((label) => list(page).getByLabel(label, { exact: true }));
    const typed = ['SECRETSEARCH', 'SECRETSUP', 'G01', '2026-01-01', '2026-01-31', '1', '2'];
    for (const [i, field] of fields.entries()) await field.fill(typed[i]);
    refuse = true;
    await list(page).getByRole('button', { name: 'Apply' }).click();
    await expect(list(page).getByRole('alert')).toContainText(words);
    for (const field of fields) {
      await expect(field).toHaveValue('');
      await expect(field).toBeDisabled();
    }
    await expect(list(page)).not.toContainText(/SECRET|SYNORDER|Published total/);
    // Nothing is asked again by itself.
    const count = asked.length;
    await page.waitForTimeout(500);
    expect(asked).toHaveLength(count);
    if (status === 409) {
      // Refresh goes back to the totals.
      refuse = false;
      await list(page).getByRole('button', { name: 'Refresh' }).click();
      await expect(list(page)).toHaveCount(0);
      await viewItems(page).click();
      await expect(list(page).getByLabel('Supplier code', { exact: true })).toHaveValue('');
      await expect(list(page).getByRole('cell', { name: 'SYNORDER1', exact: true })).toBeVisible();
      expect(asked.at(-1).expected_detail_version).toBeUndefined();
    }
  });
}

test('a line with too much history shows its open amount and says why the others are missing', async ({ page }) => {
  await open(page, (body) => answer(body, {
    rows: [{ ...line(1), ordered: null, received: null, invoiced: null, row_check: null, supplier_name: 'Synthetic Supplier' }],
    next_marker: '',
  }));
  await page.setViewportSize({ width: 390, height: 800 });
  await viewItems(page).click();
  await expect(list(page)).toContainText('Too many receipts and invoices to show the other amounts here');
  await expect(list(page)).toContainText('VEND1 · Synthetic Supplier');
  expect(await page.evaluate(() => globalThis.document.documentElement.scrollWidth - globalThis.innerWidth)).toBeLessThanOrEqual(0);
  // Stacked rows: every value of a line is on the screen without scrolling sideways, under its column's name.
  const open390 = list(page).locator('td[data-label="Open"]');
  await expect(open390).toContainText('BHD');
  const box = await open390.boundingBox();
  expect(box.x + box.width).toBeLessThanOrEqual(390);
  // A missing amount is never shown as zero.
  await expect(list(page).locator('td[data-label="Ordered"]')).toContainText('No value');
});
