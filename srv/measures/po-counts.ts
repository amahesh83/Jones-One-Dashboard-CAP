export interface PoLine {
  company_code: string;
  document_key: string;
  line_key: string;
  document_date: string;
  document_category: string;
  item_state: string;
}

export interface PoCountSettings {
  metric_revision: string;
  categories: string[];
  included_states: string[];
}

export interface PoCountGroup {
  company_code: string;
  po_headers: number;
  po_lines: number;
}

/** Ordered PO-line facts with the normalized vendor and document currency attached. */
export interface VendorPoLine extends PoLine {
  vendor_code: string;
  currency: string;
}

export interface VendorPoCountOptions extends PoCountOptions {
  vendors: string[];
}

export interface VendorPoCountGroup {
  company_code: string;
  vendor_code: string;
  currency: string;
  po_count: number;
}

export interface PoCountOptions {
  companies: string[];
  date_from: string;
  date_to: string;
  settings: PoCountSettings;
  /** True when the ledger listed every PO line of the population: an empty valued result is explained, not refused. */
  empty_explained?: boolean;
}

const codePattern = /^[A-Za-z0-9]{1,10}$/;
// A blank vendor is an explicit bucket, not an error: stock transport orders carry a supplying plant instead (DQ-6).
export const NO_SUPPLIER = 'NO_SUPPLIER';
export const NO_SUPPLIER_LABEL = 'No supplier (internal transfer or blank)';
const vendorKey = (value: string): string => (value.trim() === '' ? NO_SUPPLIER : value);
const canonicalCategories = ['PO', 'CONTRACT', 'SCHEDULING_AGREEMENT', 'RFQ'];
const canonicalStates = ['ACTIVE', 'BLOCKED', 'UNRELEASED', 'HELD', 'DELETED'];
const selectableCategories = ['PO', 'SCHEDULING_AGREEMENT'];
const selectableStates = ['ACTIVE', 'BLOCKED', 'UNRELEASED'];

function validDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(parsed.valueOf()) && parsed.toISOString().slice(0, 10) === value;
}

function requireText(value: unknown, name: string): asserts value is string {
  if (typeof value !== 'string' || value.length === 0 || value !== value.trim() || /[\p{C}\p{Z}]/u.test(value.replaceAll(' ', ''))) {
    throw new Error(`PO count ${name} required`);
  }
}

function requireSelections(values: unknown, allowed: string[], name: string): asserts values is string[] {
  if (!Array.isArray(values) || values.length === 0 || new Set(values).size !== values.length ||
      values.some((value) => typeof value !== 'string' || !allowed.includes(value))) {
    throw new Error(`Invalid Committed ${name}`);
  }
}

/** Count distinct PO documents and their eligible canonical lines, per company. */
export function calculatePoCounts(rows: PoLine[], options: PoCountOptions): PoCountGroup[] {
  if (!Array.isArray(rows)) throw new Error('PO-line ledger required');
  if (!Array.isArray(options.companies) || options.companies.length === 0 ||
      new Set(options.companies).size !== options.companies.length ||
      options.companies.some((code) => typeof code !== 'string' || !codePattern.test(code))) {
    throw new Error('Explicit company scope required');
  }
  if (!validDate(options.date_from) || !validDate(options.date_to) || options.date_from > options.date_to) {
    throw new Error('Ordered document-date bounds required');
  }
  if (!options.settings || options.settings.metric_revision !== 'committed-v1') throw new Error('Invalid Committed settings revision');
  requireSelections(options.settings.categories, selectableCategories, 'category settings');
  requireSelections(options.settings.included_states, selectableStates, 'state settings');
  if (!options.settings.included_states.includes('ACTIVE')) throw new Error('ACTIVE must be included in Committed state settings');
  if (rows.length === 0) return [];

  const seen = new Set<string>();
  for (const row of rows) {
    if (!row || typeof row !== 'object' || typeof row.company_code !== 'string' || !codePattern.test(row.company_code)) {
      throw new Error('Invalid PO line company');
    }
    requireText(row.document_key, 'document key');
    requireText(row.line_key, 'line key');
    if (!validDate(row.document_date)) throw new Error('Invalid PO document date');
    if (typeof row.document_category !== 'string' || !canonicalCategories.includes(row.document_category)) {
      throw new Error('Invalid canonical PO document category');
    }
    if (typeof row.item_state !== 'string' || !canonicalStates.includes(row.item_state)) {
      throw new Error('Invalid canonical PO item state');
    }
    const identity = JSON.stringify([row.company_code, row.document_key, row.line_key]);
    if (seen.has(identity)) throw new Error('Duplicate canonical PO line');
    seen.add(identity);
  }

  const companies = new Set(options.companies);
  const categories = new Set(options.settings.categories);
  const states = new Set(options.settings.included_states);
  const documents = new Map<string, Set<string>>();
  const lines = new Map<string, number>();
  for (const row of rows) {
    if (!companies.has(row.company_code) || !categories.has(row.document_category) ||
        row.document_date < options.date_from || row.document_date > options.date_to ||
        (row.item_state !== 'DELETED' && !states.has(row.item_state))) continue;
    const companyDocs = documents.get(row.company_code) ?? new Set<string>();
    companyDocs.add(row.document_key);
    documents.set(row.company_code, companyDocs);
    lines.set(row.company_code, (lines.get(row.company_code) ?? 0) + 1);
  }
  return [...lines.keys()].sort().map((company_code) => ({
    company_code,
    po_headers: documents.get(company_code)!.size,
    po_lines: lines.get(company_code)!,
  }));
}

/** Count distinct ORDERED documents within company/vendor/currency, matching VendorPilot PO_COUNT. */
export function calculateVendorPoCounts(rows: VendorPoLine[], options: VendorPoCountOptions): VendorPoCountGroup[] {
  // Reuse F07 validation and eligibility rules; the company-only F07 result remains independent.
  calculatePoCounts(rows, options);
  // A blank vendor is the NO_SUPPLIER bucket (never a rejection), both in the scope list and on a row.
  const wanted = Array.isArray(options.vendors)
    ? options.vendors.map((vendor) => (typeof vendor === 'string' ? vendorKey(vendor) : vendor)) : options.vendors;
  // Every PO line listed: there is no vendor group to check, and the ledger's markers explain the emptiness.
  if (rows.length === 0 && options.empty_explained === true) {
    if (!Array.isArray(wanted) || new Set(wanted).size !== wanted.length ||
        wanted.some((vendor) => typeof vendor !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(vendor))) {
      throw new Error('Explicit vendor scope required');
    }
    return [];
  }
  if (!Array.isArray(wanted) || wanted.length === 0 ||
      new Set(wanted).size !== wanted.length ||
      wanted.some((vendor) => typeof vendor !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(vendor))) {
    throw new Error('Explicit vendor scope required');
  }

  const signatures = new Map<string, string>();
  const documents = new Map<string, Set<string>>();
  const companies = new Set(options.companies);
  const vendors = new Set(wanted);
  const categories = new Set(options.settings.categories);
  const states = new Set(options.settings.included_states);

  for (const row of rows) {
    if (typeof row.vendor_code !== 'string') {
      throw new Error('Invalid ordered PO vendor');
    }
    const vendor = vendorKey(row.vendor_code);
    if (!/^[A-Za-z0-9_-]{1,64}$/.test(vendor)) {
      throw new Error('Invalid ordered PO vendor');
    }
    if (typeof row.currency !== 'string' || !/^[A-Z]{3}$/.test(row.currency)) {
      throw new Error('Invalid ordered PO currency');
    }
    const documentIdentity = JSON.stringify([row.company_code, row.document_key]);
    const signature = JSON.stringify([vendor, row.currency, row.document_date]);
    if (signatures.has(documentIdentity) && signatures.get(documentIdentity) !== signature) {
      throw new Error('Inconsistent ordered PO document');
    }
    signatures.set(documentIdentity, signature);

    if (!companies.has(row.company_code) || !vendors.has(vendor) ||
        !categories.has(row.document_category) || row.document_date < options.date_from ||
        row.document_date > options.date_to || row.item_state === 'DELETED' ||
        !states.has(row.item_state)) continue;

    const groupKey = JSON.stringify([row.company_code, vendor, row.currency]);
    const groupDocuments = documents.get(groupKey) ?? new Set<string>();
    groupDocuments.add(row.document_key);
    documents.set(groupKey, groupDocuments);
  }

  return [...documents.entries()].map(([key, documentKeys]) => {
    const [company_code, vendor_code, currency] = JSON.parse(key) as [string, string, string];
    return { company_code, vendor_code, currency, po_count: documentKeys.size };
  }).sort((a, b) => JSON.stringify([a.company_code, a.vendor_code, a.currency])
    .localeCompare(JSON.stringify([b.company_code, b.vendor_code, b.currency])));
}
