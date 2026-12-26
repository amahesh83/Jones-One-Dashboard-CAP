import { calculateInvoiced, type InvoiceOptions, type InvoiceRow, type Origin } from '../invoiced.ts';

export interface IncompleteOriginSettings {
  metric_revision: 'incomplete-origin-v1';
  expected_origins: Origin[];
}

/**
 * The working rule for a real load, TO BE CONFIRMED by Finance: every company is expected to have invoices both with
 * and without a purchase order. This is the only place it is set; the calculation itself has no default.
 */
export const WORKING_ORIGIN_RULE: IncompleteOriginSettings = {
  metric_revision: 'incomplete-origin-v1', expected_origins: ['PO', 'NON_PO'],
};

export interface IncompleteOriginOptions extends InvoiceOptions {
  settings: IncompleteOriginSettings;
  companies: string[];
}

export interface IncompleteOriginGroup {
  basis: 'DOCUMENT' | 'LOCAL';
  company_code: string;
  currency: string;
  po_total: string | null;
  non_po_total: string | null;
  total: string | null;
  missing_origins: Origin[];
  contributing_rows: Array<{ origin: Origin; row_keys: string[] }>;
}

function fail(message: string): never {
  throw new Error(`Incomplete origin input rejected: ${message}`);
}

function validateSettings(settings: IncompleteOriginSettings | undefined): void {
  if (!settings || settings.metric_revision !== 'incomplete-origin-v1') fail('required Finance settings missing or invalid');
  const expected = settings.expected_origins;
  if (!Array.isArray(expected) || expected.length === 0 || new Set(expected).size !== expected.length ||
    expected.some((origin) => origin !== 'PO' && origin !== 'NON_PO')) {
    fail('expected_origins must explicitly name PO and/or NON_PO');
  }
}

function validateCompanyScope(rows: InvoiceRow[], options: IncompleteOriginOptions | undefined): void {
  const companyPattern = /^[A-Za-z0-9]{1,10}$/;
  if (!options || !Array.isArray(rows) || !Array.isArray(options.companies) || options.companies.length === 0 ||
      new Set(options.companies).size !== options.companies.length) {
    fail('explicit assigned company scope required');
  }
  const currencies = options.company_currencies;
  if (!currencies || typeof currencies !== 'object' || Array.isArray(currencies)) {
    fail('assigned company currencies required');
  }
  for (const company of options.companies) {
    if (typeof company !== 'string' || !companyPattern.test(company)) fail('invalid assigned company code');
    if (!Object.hasOwn(currencies, company) || typeof currencies[company] !== 'string' ||
        !/^[A-Z]{3}$/.test(currencies[company])) fail('assigned company currency required');
  }
  const assigned = new Set(options.companies);
  for (const row of rows) {
    if (!row || typeof row !== 'object' || typeof row.company_code !== 'string' ||
        !companyPattern.test(row.company_code)) fail('invalid invoice company code');
    if (!assigned.has(row.company_code) || !Object.hasOwn(currencies, row.company_code)) {
      fail('invoice company outside assigned scope');
    }
  }
}

/** List only observed company/currency groups that lack an origin required by Finance settings.
 * A missing origin and combined total remain null; they are never represented as zero.
 */
export function calculateIncompleteOrigin(rows: InvoiceRow[], options: IncompleteOriginOptions): IncompleteOriginGroup[] {
  validateSettings(options?.settings);
  validateCompanyScope(rows, options);
  const invoiced = calculateInvoiced(rows, options);
  const groups = new Map<string, Map<Origin, { total: string; row_keys: string[] }>>();
  for (const group of invoiced.groups) {
    const key = JSON.stringify([group.basis, group.company_code, group.currency]);
    const origins = groups.get(key) ?? new Map<Origin, { total: string; row_keys: string[] }>();
    origins.set(group.origin, { total: group.total, row_keys: group.row_keys });
    groups.set(key, origins);
  }

  const expected = options.settings.expected_origins;
  const result: IncompleteOriginGroup[] = [];
  for (const [key, origins] of groups) {
    const [basis, company_code, currency] = JSON.parse(key) as ['DOCUMENT' | 'LOCAL', string, string];
    const missing_origins = expected.filter((origin) => !origins.has(origin));
    if (missing_origins.length === 0) continue;
    const po = origins.get('PO');
    const nonPo = origins.get('NON_PO');
    result.push({
      basis,
      company_code,
      currency,
      po_total: po?.total ?? null,
      non_po_total: nonPo?.total ?? null,
      total: null,
      missing_origins,
      contributing_rows: [...origins].map(([origin, group]) => ({ origin, row_keys: group.row_keys })),
    });
  }
  return result.sort((a, b) => JSON.stringify([a.basis, a.company_code, a.currency])
    .localeCompare(JSON.stringify([b.basis, b.company_code, b.currency])));
}
