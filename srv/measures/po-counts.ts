export interface PoLine {
  company_code: string;
  document_key: string;
  line_key: string;
  document_date: string;
  document_category: string;
  item_state: string;
}

export interface PoCountSettings {
  categories: string[];
  included_states: string[];
}

export interface PoCountGroup {
  company_code: string;
  po_headers: number;
  po_lines: number;
}

export interface PoCountOptions {
  companies: string[];
  date_from: string;
  date_to: string;
  settings: PoCountSettings;
}

const codePattern = /^[A-Za-z0-9]{1,10}$/;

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

/** Count distinct PO documents and their eligible canonical lines, per company. */
export function calculatePoCounts(rows: PoLine[], options: PoCountOptions): PoCountGroup[] {
  if (!Array.isArray(rows) || rows.length === 0) throw new Error('One complete PO-line ledger required');
  if (!Array.isArray(options.companies) || options.companies.length === 0 ||
      new Set(options.companies).size !== options.companies.length || options.companies.some((code) => !codePattern.test(code))) {
    throw new Error('Explicit company scope required');
  }
  if (!validDate(options.date_from) || !validDate(options.date_to) || options.date_from > options.date_to) {
    throw new Error('Ordered document-date bounds required');
  }
  if (!options.settings || !Array.isArray(options.settings.categories) || options.settings.categories.length === 0 ||
      !Array.isArray(options.settings.included_states) || options.settings.included_states.length === 0) {
    throw new Error('Committed settings required');
  }

  const seen = new Set<string>();
  for (const row of rows) {
    if (!row || typeof row !== 'object' || !codePattern.test(row.company_code)) throw new Error('Invalid PO line company');
    requireText(row.document_key, 'document key');
    requireText(row.line_key, 'line key');
    if (!validDate(row.document_date)) throw new Error('Invalid PO document date');
    requireText(row.document_category, 'document category');
    requireText(row.item_state, 'item state');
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
