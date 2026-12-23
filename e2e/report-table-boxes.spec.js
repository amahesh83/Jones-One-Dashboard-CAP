// AUD-12, AUD-13 and AUD-17: only the table may scroll sideways, never the page,
// and a table that scrolls in its own box keeps its header above the first row.
// Synthetic responses only.
import { expect, test } from '@playwright/test';

const WIDTHS = [320, 390, 768, 960, 1101, 1280, 1440, 1920, 2560];
test.describe.configure({ timeout: 180_000 });

const json = (value) => ({ json: { value } });

async function mockTiming(page) {
  const coverage = ['S001', 'S002'].map((company_code) => ({
    version: 11, company_code, loaded_at: '2026-12-12T15:45:00.000Z', source_invoice_count: 8, pair_rows: 5, ambiguous_invoices: 3,
  }));
  const groups = ['S001', 'S002'].map((company_code) => ({
    version: 11, company_code, metric_revision: 'invoice-timing-v1',
    definition: 'Invoice posting date minus unambiguous receipt posting date in whole calendar days.',
    status: 'available', measured: 3, unknown: 2, ambiguous_invoices: 3, median_days: '0.0',
    exception_count: 2, earliest_exception_days: -5, latest_exception_days: -1,
  }));
  await page.route(/\/odata\/v4\/invoice-timing\/(Coverage|Groups)/, (route) => route.fulfill(
    json(new URL(route.request().url()).pathname.endsWith('Coverage') ? coverage : groups),
  ));
}

async function mockPaid(page) {
  const rows = Array.from({ length: 6 }, (_, index) => ({
    version: 9, company_code: 'S001', month: '2026-01', entry_class: 'VENDOR_PAYMENT', basis: 'DOCUMENT', currency: 'BHD',
    source_year: '2026', payment_key: String(1500000001 + index), line_key: '001',
    event_key: String(5100000001 + index), amount: '1234567.000000',
  }));
  await page.route(/\/odata\/v4\/paid\/Lines/, (route) => route.fulfill({ json: { '@odata.count': rows.length, value: rows } }));
}

async function mockChains(page) {
  const rows = ['C100', 'C101', 'C102'].map((chain_id) => ({
    version: 11, company_code: 'S001', currency: 'EUR', chain_id, purchase_order: '4500001', purchase_order_item: '10',
    vendor_code: 'V001', flags: '["end-of-job","retention"]', certified_period: '100.000000',
    certified_running_total: '165.000000', awaiting_release: '15.250000', released: '90.000000', payable: '80.000000',
    retention_held: '10.000000', paid: '40.000000', still_to_pay: '40.000000', contributing_row_keys: '["D1/1","D1/2"]',
  }));
  await page.route(/\/odata\/v4\/down-payment-chains\/Chains/, (route) => route.fulfill(json(rows)));
}

async function open(page, report, region) {
  await page.goto('/');
  await expect(page.getByText('Unaudited management information')).toBeVisible();
  await page.evaluate((hash) => { globalThis.location.hash = hash; }, `#/report/${report}`);
  await page.locator('.scope-summary').click();
  await expect(page.getByRole('dialog', { name: 'Report scope' }).locator('.scope-form')).toHaveCount(1);
  await page.getByRole('checkbox', { name: 'S001', exact: true }).check();
  await page.getByLabel('Posted from').fill('2026-01-01');
  await page.getByLabel('Posted to').fill('2026-03-31');
  await page.getByRole('button', { name: 'Show' }).click();
  await expect(page.getByRole('region', { name: region, exact: true })).toBeVisible();
}

// Page overflow in pixels, and every table box as it is drawn now.
const measure = (page) => page.evaluate(() => {
  const { document, window, getComputedStyle } = globalThis;
  const wraps = [...document.querySelectorAll('[class*="-table-wrap"]')].filter((wrap) => wrap.offsetParent && wrap.querySelector('tbody tr'));
  return {
    pageOverflow: document.documentElement.scrollWidth - window.innerWidth,
    tables: wraps.map((wrap) => {
      // Put the table well below the top bar, so no header is stuck to it.
      window.scrollTo(0, window.scrollY + wrap.getBoundingClientRect().top - 250);
      const table = wrap.querySelector('table');
      return {
        name: wrap.className,
        wider: table.getBoundingClientRect().width > wrap.clientWidth + 1,
        overflowX: getComputedStyle(wrap).overflowX,
        coveredPx: Math.round(wrap.querySelector('thead th').getBoundingClientRect().bottom
          - wrap.querySelector('tbody tr').getBoundingClientRect().top),
      };
    }),
  };
});

async function expectContained(page) {
  for (const width of WIDTHS) {
    await page.setViewportSize({ width, height: 900 });
    let result;
    await expect.poll(async () => {
      result = await measure(page);
      return result.pageOverflow <= 0
        && result.tables.every((table) => (!table.wider || table.overflowX !== 'visible') && table.coveredPx <= 1);
    }, { message: `${width}px`, timeout: 5_000 }).toBe(true).catch((error) => {
      throw new Error(`${error.message}\n${width}px: ${JSON.stringify(result)}`);
    });
    expect(result.tables.length, `${width}px has a table to check`).toBeGreaterThan(0);
  }
}

test('Invoice Timing keeps its wide tables inside their own boxes', async ({ page }) => {
  await mockTiming(page);
  await open(page, 'invoice-timing', 'Invoice Timing report');
  await expect(page.getByRole('region', { name: 'Invoice Timing results table' }).locator('tbody tr').first()).toBeVisible();
  await expectContained(page);
});

test('Paid does not widen the page on tablets', async ({ page }) => {
  await mockPaid(page);
  await open(page, 'paid', 'Paid report');
  await page.getByRole('tab', { name: 'Rows' }).click();
  await expect(page.locator('[class*="-table-wrap"] tbody tr').first()).toBeVisible();
  await expectContained(page);
});

test('the Down Payment Chain List header stays above its first row', async ({ page }) => {
  await mockChains(page);
  await open(page, 'dpc-chain-list', 'Down Payment Chain List');
  const rowsTab = page.getByRole('tab', { name: 'Rows' });
  if (await rowsTab.count()) await rowsTab.click();
  await expect(page.locator('[class*="-table-wrap"] tbody tr').first()).toBeVisible();
  await expectContained(page);
});
