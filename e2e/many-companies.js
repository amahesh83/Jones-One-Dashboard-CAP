// A made-up group of 25 companies for Home: every company has every figure, and the figures can be held back
// so that a test can look at the page before and after they arrive.
export const CODES = Array.from({ length: 25 }, (_, index) => `Z${String(index + 1).padStart(3, '0')}`);
const CURRENCY = ['EUR', 'EUR', 'EUR', 'EUR', 'EUR', 'EUR', 'EUR', 'EUR', 'EUR', 'EUR', 'EUR', 'EUR', 'EUR', 'EUR', 'EUR', 'GBP', 'GBP', 'GBP', 'USD', 'USD', 'AED', 'DKK', 'NOK', 'SEK', 'BHD'];
export const COMPANIES = CODES.map((code, index) => ({ code, name: `Made-up company ${index + 1}`, currency: CURRENCY[index] }));

export async function installManyCompanies(page, count = COMPANIES.length) {
  const companies = COMPANIES.slice(0, count);
  let release;
  const figures = new Promise((resolve) => { release = resolve; });
  const json = (route, body) => route.fulfill({ json: body });
  const totals = (version, extra = {}) => ({
    readiness: 'ready', version, covered_from: '2026-01-01', covered_to: '2026-03-31', not_published: [], ...extra,
  });
  const perCompany = (more) => companies.map((company, index) => ({
    company_code: company.code, basis: 'LOCAL', currency: company.currency, total: `${(index + 1) * 1000}.00`, lines: index + 1, ...more,
  }));
  await page.route('**/odata/v4/companies/myCompanies()', (route) => json(route, { value: companies }));
  await page.route(/\/odata\/v4\/(invoiced|paid|committed|open-commitment|fiscal-periods|po-counts)\//, async (route) => {
    const path = new URL(route.request().url()).pathname;
    await figures;
    if (path.includes('/invoiced/supplierSpend')) return json(route, { version: 21, not_published: [], groups: [] });
    if (path.includes('/invoiced/')) return json(route, totals(21, { totals: perCompany({ origin: 'PO' }) }));
    if (path.includes('/paid/')) return json(route, totals(31, { covered_from: '2026-01', covered_to: '2026-03', totals: perCompany() }));
    if (path.includes('/committed/')) return json(route, totals(33, { totals: perCompany() }));
    if (path.includes('/open-commitment/')) return json(route, totals(34, { covered_from: null, covered_to: null, totals: perCompany() }));
    if (path.includes('/fiscal-periods/')) {
      return json(route, { value: companies.map((company) => ({ version: 7, company_code: company.code, fiscal_year: '2026', fiscal_period: 1, basis: 'LOCAL', currency: company.currency, origin: 'PO', total: '100.00', lines: 1 })) });
    }
    const vendors = path.includes('/po-counts/Vendors');
    return json(route, { value: companies.map((company, index) => ({
      version: 8, company_code: company.code, date_from: '2026-01-01', date_to: '2026-03-31',
      ...(vendors ? { vendor_code: `V${index + 1}`, vendor_name: `Made-up supplier ${index + 1}`, currency: company.currency, po_count: 2 } : { po_headers: 2, po_lines: 5 }),
    })) });
  });
  return { release };
}

export async function openHomeForAll(page) {
  await page.goto('/#/home-classic');
  await page.getByRole('button', { name: 'Edit filters' }).first().click();
  await page.getByRole('radio', { name: 'All companies' }).check();
  await page.getByRole('button', { name: /^(Apply|Show)/ }).click();
}
