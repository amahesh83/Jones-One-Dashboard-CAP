// Possible recoverable money (owner decision 43): possible duplicate supplier invoices and unused supplier credits and
// advances, built from a load's RAW vendor items (BSIK, BSAK, BKPF, TCURX). Every row is indicative and Finance must
// check it; nothing here is a confirmed duplicate, credit, advance or saving. Document currency only; no conversion.
import cds from '@sap/cds';
import { addDecimal, parseDecimal, shiftDecimal, toFixedDecimal, type Decimal } from './measures/decimal.ts';
import { sapBlank, tcurxCompleteForLoad } from './source-values.ts';
import { RunProblem, type ProblemRecord } from './run-problems.ts';
import {
  assertIndicator, compositeValue, dateProblem, loadYearFor, parseRawAmount, rawCurrencyPlaces, stopped, type RawContext,
} from './problem-values.ts';

export type RecoverableCategory = 'DUPLICATE' | 'CREDIT' | 'ADVANCE';
export const DEFAULT_DUPLICATE_WINDOW_DAYS = 90;
export const MAX_DOCUMENTS_TEXT = 1000;

export interface RecoverableCoverage {
  company_code: string;
  as_of: string;
  duplicate_window_days: number;
  source_items: number;
  items_after_as_of: number;
  normal_items: number;
  special_gl_items: number;
  excluded_no_supplier: number;
  duplicate_docs_no_reference: number;
  duplicate_docs_reversal_linked: number;
  duplicate_docs_non_positive: number;
  duplicate_docs_mixed: number;
  duplicate_groups: number;
  duplicate_documents: number;
  credit_items: number;
  advance_items: number;
}

export interface RecoverableTotal {
  company_code: string;
  category: RecoverableCategory;
  currency: string;
  amount_text: string;
  item_count: number;
}

export interface RecoverableDuplicate {
  company_code: string;
  group_no: number;
  supplier_id: string;
  invoice_reference: string;
  currency: string;
  document_amount: string;
  duplicate_amount: string;
  document_count: number;
  first_posting_date: string;
  last_posting_date: string;
  documents: string;
  documents_truncated: boolean;
}

export interface RecoverableCredit {
  company_code: string;
  document_key: string;
  line_key: string;
  supplier_id: string;
  posting_date: string;
  currency: string;
  amount_text: string;
}

export interface RecoverableAdvance extends RecoverableCredit {
  special_gl: string;
}

export interface RecoverableMoneyPublication {
  as_of: string;
  duplicate_window_days: number;
  coverage: RecoverableCoverage[];
  totals: RecoverableTotal[];
  duplicates: RecoverableDuplicate[];
  credits: RecoverableCredit[];
  advances: RecoverableAdvance[];
}

const sourceText = (value: unknown): string => (sapBlank(value) ? '' : String(value).trim());
const headerKeyOf = (row: any) => `${String(row.BUKRS)}\0${String(row.GJAHR)}\0${String(row.BELNR)}`;
const documentNumberOf = (row: any) => `${String(row.BUKRS)}\0${String(row.BELNR)}`;
const itemKeyOf = (row: any) => `${String(row.BUKRS)}\0${String(row.GJAHR)}\0${String(row.BELNR)}\0${String(row.BUZEI)}`;

function problemRecord(fields: Record<string, unknown>): ProblemRecord {
  const record: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(fields)) if (value !== undefined) record[key] = value;
  return record as ProblemRecord;
}

/** A SAP DATS field as YYYY-MM-DD, or undefined for blank/00000000; present invalid values stop as malformed_value. */
function sapDay(value: unknown, source: { table_name: string; row: any; field_name: string }): string | undefined {
  const text = String(value ?? '');
  if (!/^\d{8}$/.test(text) || text === '00000000') return undefined;
  const ctx: RawContext = {
    company_code: source.row?.BUKRS ? String(source.row.BUKRS) : undefined,
    table_name: source.table_name, field_name: source.field_name,
    document: source.row?.BELNR ? String(source.row.BELNR) : undefined,
    item: source.row?.BUZEI ? String(source.row.BUZEI) : undefined,
  };
  if (text.startsWith('0000')) {
    throw new RunProblem('malformed_value', [problemRecord({
      company_code: ctx.company_code, table_name: ctx.table_name, field_name: ctx.field_name,
      document: ctx.document, item: ctx.item, value: text,
    })]);
  }
  const checked = dateProblem(text, ctx);
  if (checked.kind === 'invalid') throw checked.problem;
  return checked.kind === 'ok' ? checked.iso : undefined;
}

function requiredHeaderDay(header: any, field_name: 'BUDAT'): string {
  const iso = sapDay(header[field_name], { table_name: 'BKPF', row: header, field_name });
  if (iso === undefined) {
    throw new RunProblem('blank_mandatory_date', [problemRecord({
      company_code: String(header.BUKRS), table_name: 'BKPF', field_name,
      document: String(header.BELNR), value: '(blank)',
    })], 'STOP', 'build');
  }
  return iso;
}

function validAsOf(value: unknown): string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new Error('Recoverable money as_of must be a valid YYYY-MM-DD date inside the load fiscal year; the source loads only documents of that year');
  }
  const parsed = new Date(`${value}T00:00:00Z`);
  if (!Number.isFinite(parsed.valueOf()) || parsed.toISOString().slice(0, 10) !== value) {
    throw new Error('Recoverable money as_of must be a valid YYYY-MM-DD date inside the load fiscal year; the source loads only documents of that year');
  }
  return value;
}

function validWindowDays(value: unknown): number {
  const days = value === undefined || value === null ? DEFAULT_DUPLICATE_WINDOW_DAYS
    : typeof value === 'number' ? value : Number.NaN;
  if (!Number.isInteger(days) || days < 1 || days > 365) {
    throw new Error('Recoverable money duplicate window must be a whole number of days from 1 to 365');
  }
  return days;
}

/** Calendar days from ISO date a to ISO date b (b at or after a); both are validated YYYY-MM-DD dates. */
function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

/** Looks up a reversed document by company and document number, preferring the same fiscal year; ambiguity is not guessed. */
function reversalTarget(byNumber: Map<string, any[]>, company: string, document: string, year: string): any | undefined {
  const candidates = byNumber.get(`${company}\0${document}`) ?? [];
  if (!candidates.length) return undefined;
  const sameYear = candidates.filter((candidate) => String(candidate.GJAHR) === String(year));
  if (sameYear.length === 1) return sameYear[0];
  if (sameYear.length > 1) return undefined;
  return candidates.length === 1 ? candidates[0] : undefined;
}

function addCount(counts: Map<string, number>, company: string): void {
  counts.set(company, (counts.get(company) ?? 0) + 1);
}

/** Join document keys, truncating on a space separator so no document number is cut in half; the flag still says the full count. */
function documentsList(keys: string[], max = MAX_DOCUMENTS_TEXT): { documents: string; documents_truncated: boolean } {
  const joined = keys.join(' ');
  if (joined.length <= max) return { documents: joined, documents_truncated: false };
  const boundary = joined.lastIndexOf(' ', max);
  // A single key longer than the whole limit leaves no complete key; never return a partial number.
  return { documents: boundary > 0 ? joined.slice(0, boundary) : '', documents_truncated: true };
}

type DocumentAggregate = {
  headerKey: string;
  company_code: string;
  document_key: string;
  posting_date: string;
  header: any;
  supplier_id: string;
  currency: string;
  mixed: boolean;
  total: Decimal;
};

type DuplicateDocument = {
  company_code: string;
  supplier_id: string;
  invoice_reference: string;
  currency: string;
  document_amount: string;
  posting_date: string;
  document_key: string;
};

type DuplicateCluster = {
  company_code: string;
  supplier_id: string;
  invoice_reference: string;
  currency: string;
  document_amount: string;
  docs: DuplicateDocument[];
  duplicate_amount: string;
};

const CATEGORY_ORDER: Record<RecoverableCategory, number> = { DUPLICATE: 0, CREDIT: 1, ADVANCE: 2 };

/**
 * Build the possible recoverable money CORE rows for one load. Matching is deliberately conservative and every result
 * is a possible candidate only:
 * - Duplicate candidates: normal vendor items (UMSKZ blank) posted on or before as_of. Per accounting document the
 *   signed document-currency amount is summed (SHKZG H positive, S negative); documents with a reversal link, mixed
 *   supplier/currency, non-positive total or blank BKPF-XBLNR are excluded. Remaining documents group by company,
 *   supplier, trimmed upper-case invoice reference, currency and exact document amount; a group joins documents whose
 *   posting dates lie within `window_days` of the cluster's first date, and needs at least two distinct documents.
 * - Credits: open normal vendor items (AUGDT blank or after as_of) with SHKZG S (debit) and a non-zero amount.
 * - Advances: open special G/L items UMSKZ A (down payment) with SHKZG S and a non-zero amount; requests (F) and all
 *   other special G/L items are excluded.
 */
export async function buildRecoverableMoneyFromLoad(
  db: any, load_id: string, options: { as_of?: string; window_days?: number } = {},
): Promise<RecoverableMoneyPublication> {
  const { SELECT, INSERT } = (cds as any).ql;
  const windowDays = validWindowDays(options.window_days);
  const [load] = await db.run(SELECT.from('jod.raw.Loads').where({ load_id }));
  if (!load) throw new Error('Unknown load');
  const read = (table: string) => db.run(SELECT.from(`jod.raw.${table}`).where(
    table === 'TCURX' ? { load_id } : { load_id, MANDT: load.client },
  ));
  const [openItems, clearedItems, headers, currencies] = await Promise.all([
    read('BSIK'), read('BSAK'), read('BKPF'), read('TCURX'),
  ]);

  let loadYear = await loadYearFor(db, load_id);
  if (!loadYear) {
    const years = new Set<string>();
    for (const row of [...headers, ...openItems, ...clearedItems]) {
      const year = String(row.GJAHR ?? '');
      if (/^\d{4}$/.test(year)) years.add(year);
    }
    if (years.size === 1) loadYear = [...years][0]!;
  }
  if (!loadYear) {
    throw new Error('Recoverable money cannot determine the load fiscal year; a key date is supported only inside the loaded fiscal year');
  }
  const asOf = validAsOf(options.as_of ?? `${loadYear}-12-31`);
  if (asOf.slice(0, 4) !== loadYear) {
    throw new Error(`Recoverable money supports key dates only inside the load fiscal year ${loadYear}; the source holds only that year's documents`);
  }

  const headerByKey = new Map<string, any>();
  const byNumber = new Map<string, any[]>();
  for (const header of headers) {
    const key = headerKeyOf(header);
    if (headerByKey.has(key)) throw new Error('Duplicate Recoverable money accounting document header');
    headerByKey.set(key, header);
    const numberKey = documentNumberOf(header);
    const list = byNumber.get(numberKey) ?? [];
    list.push(header);
    byNumber.set(numberKey, list);
  }

  // Any document named by, or naming, another document's reversal link is left out of duplicate matching.
  const reversalLinked = new Set<string>();
  for (const header of headers) {
    if (sapBlank(header.STBLG)) continue;
    const from = headerKeyOf(header);
    reversalLinked.add(from);
    const target = reversalTarget(byNumber, String(header.BUKRS), sourceText(header.STBLG), String(header.GJAHR));
    if (target) reversalLinked.add(headerKeyOf(target));
  }

  const decimals: Record<string, unknown> = Object.fromEntries(currencies.map((row: any) => [String(row.CURRKEY), row.CURRDEC]));
  const tcurxComplete = await tcurxCompleteForLoad(db, load_id);
  const currencyPlaces: Record<string, number> = {};

  const coverage = new Map<string, RecoverableCoverage>();
  const coverageOf = (company: string): RecoverableCoverage => {
    let row = coverage.get(company);
    if (!row) {
      row = {
        company_code: company, as_of: asOf, duplicate_window_days: windowDays,
        source_items: 0, items_after_as_of: 0, normal_items: 0, special_gl_items: 0,
        excluded_no_supplier: 0, duplicate_docs_no_reference: 0, duplicate_docs_reversal_linked: 0,
        duplicate_docs_non_positive: 0, duplicate_docs_mixed: 0, duplicate_groups: 0, duplicate_documents: 0,
        credit_items: 0, advance_items: 0,
      };
      coverage.set(company, row);
    }
    return row;
  };

  const documents = new Map<string, DocumentAggregate>();
  const credits: RecoverableCredit[] = [];
  const advances: RecoverableAdvance[] = [];
  const seen = new Set<string>();
  const source = [...openItems, ...clearedItems];

  for (const item of source) {
    const company = String(item.BUKRS);
    const itemKey = itemKeyOf(item);
    if (seen.has(itemKey)) throw new Error('A Recoverable money vendor item is both open and cleared');
    seen.add(itemKey);

    const companyCoverage = coverageOf(company);
    companyCoverage.source_items += 1;

    const headerKey = `${String(item.BUKRS)}\0${String(item.GJAHR)}\0${String(item.BELNR)}`;
    const header = headerByKey.get(headerKey);
    if (!header) {
      throw stopped('orphan_item', [problemRecord({
        company_code: company, table_name: 'BSIK/BSAK', field_name: 'BELNR',
        document: String(item.BELNR), item: String(item.BUZEI),
        value: compositeValue({ gjahr: item.GJAHR == null ? null : String(item.GJAHR) }),
      })]);
    }
    const postingDate = requiredHeaderDay(header, 'BUDAT');
    if (postingDate > asOf) {
      companyCoverage.items_after_as_of += 1;
      continue;
    }

    assertIndicator(item.SHKZG, ['S', 'H'], {
      company_code: company, table_name: 'BSIK/BSAK', field_name: 'SHKZG',
      document: String(item.BELNR), item: String(item.BUZEI),
    });
    const sign = item.SHKZG === 'H' ? 1 : -1;

    const currency = sourceText(item.WAERS);
    if (!currency) {
      throw new RunProblem('blank_document_currency', [problemRecord({
        company_code: company, table_name: 'BSIK/BSAK', field_name: 'WAERS',
        document: String(item.BELNR), item: String(item.BUZEI), value: '(blank)',
      })], 'STOP', 'build');
    }
    if (!/^[A-Z]{3}$/.test(currency)) {
      throw new RunProblem('malformed_value', [problemRecord({
        company_code: company, table_name: 'BSIK/BSAK', field_name: 'WAERS',
        document: String(item.BELNR), item: String(item.BUZEI), value: String(item.WAERS),
      })], 'STOP', 'build');
    }
    const amountCtx: RawContext = {
      company_code: company, table_name: 'BSIK/BSAK', field_name: 'WRBTR',
      document: String(item.BELNR), item: String(item.BUZEI), currency_document: currency,
    };
    const parsed = parseRawAmount(item.WRBTR, amountCtx);
    const places = rawCurrencyPlaces(currency, decimals, tcurxComplete, {
      ...amountCtx, table_name: 'TCURX', field_name: 'CURRDEC',
    });
    currencyPlaces[currency] = places;
    const shifted = shiftDecimal(parsed, 2 - places);
    const signed: Decimal = sign < 0
      ? { coefficient: -shifted.coefficient, scale: shifted.scale }
      : shifted;
    const signedText = toFixedDecimal(signed, places);
    const signedDec = parseDecimal(signedText);

    const clearingDate = sapDay(item.AUGDT, { table_name: 'BSIK/BSAK', row: item, field_name: 'AUGDT' });
    const open = clearingDate === undefined || clearingDate > asOf;
    const supplier = sourceText(item.LIFNR);

    if (!sapBlank(item.UMSKZ)) {
      companyCoverage.special_gl_items += 1;
      if (!supplier) {
        companyCoverage.excluded_no_supplier += 1;
        continue;
      }
      const specialGl = sourceText(item.UMSKZ);
      // TST 300 records UMSKZ A as down payment and F as down-payment request. Only an open debit A item is a possible
      // unused advance; requests, other special G/L items and credit-sign items are not. Zero amounts are not listed.
      if (specialGl === 'A' && open && sign < 0 && signedDec.coefficient !== 0n) {
        const documentKey = `${String(item.GJAHR)}${String(item.BELNR)}`;
        const lineKey = String(item.BUZEI);
        if (documentKey.length > 20 || lineKey.length > 10) throw new Error('Recoverable money keys exceed CORE storage width');
        const magnitude = toFixedDecimal({ coefficient: -signedDec.coefficient, scale: signedDec.scale }, places);
        advances.push({
          company_code: company, document_key: documentKey, line_key: lineKey, supplier_id: supplier,
          posting_date: postingDate, currency, amount_text: magnitude, special_gl: specialGl,
        });
        companyCoverage.advance_items += 1;
      }
      continue;
    }

    companyCoverage.normal_items += 1;
    if (!supplier) {
      companyCoverage.excluded_no_supplier += 1;
      continue;
    }

    // Per accounting document, sum normal vendor items signed (invoice credit positive, debit negative).
    const docKey = `${String(item.BUKRS)}\0${String(item.GJAHR)}\0${String(item.BELNR)}`;
    const current = documents.get(docKey);
    if (!current) {
      documents.set(docKey, {
        headerKey, company_code: company, document_key: `${String(item.GJAHR)}${String(item.BELNR)}`,
        posting_date: postingDate, header, supplier_id: supplier, currency,
        mixed: false, total: signedDec,
      });
    } else {
      if (current.supplier_id !== supplier || current.currency !== currency) current.mixed = true;
      current.total = addDecimal(current.total, signedDec);
    }

    // A possible supplier credit: an open normal vendor item on the debit side (SHKZG S), non-zero.
    if (open && sign < 0 && signedDec.coefficient !== 0n) {
      const documentKey = `${String(item.GJAHR)}${String(item.BELNR)}`;
      const lineKey = String(item.BUZEI);
      if (documentKey.length > 20 || lineKey.length > 10) throw new Error('Recoverable money keys exceed CORE storage width');
      const magnitude = toFixedDecimal({ coefficient: -signedDec.coefficient, scale: signedDec.scale }, places);
      credits.push({
        company_code: company, document_key: documentKey, line_key: lineKey, supplier_id: supplier,
        posting_date: postingDate, currency, amount_text: magnitude,
      });
      companyCoverage.credit_items += 1;
    }
  }

  // Candidate documents for duplicate matching (one entry per accounting document with a positive total).
  const matchDocs: DuplicateDocument[] = [];
  for (const doc of documents.values()) {
    const companyCoverage = coverageOf(doc.company_code);
    if (doc.mixed) { companyCoverage.duplicate_docs_mixed += 1; continue; }
    if (reversalLinked.has(doc.headerKey)) { companyCoverage.duplicate_docs_reversal_linked += 1; continue; }
    const places = currencyPlaces[doc.currency]!;
    const amountText = toFixedDecimal(doc.total, places);
    if (parseDecimal(amountText).coefficient <= 0n) { companyCoverage.duplicate_docs_non_positive += 1; continue; }
    const reference = sourceText(doc.header.XBLNR).toUpperCase();
    if (!reference) { companyCoverage.duplicate_docs_no_reference += 1; continue; }
    if (reference.length > 16) throw new Error('Recoverable money invoice reference exceeds CORE storage width');
    matchDocs.push({
      company_code: doc.company_code, supplier_id: doc.supplier_id, invoice_reference: reference,
      currency: doc.currency, document_amount: amountText, posting_date: doc.posting_date,
      document_key: doc.document_key,
    });
  }

  const groups = new Map<string, DuplicateDocument[]>();
  for (const doc of matchDocs) {
    const key = [doc.company_code, doc.supplier_id, doc.invoice_reference, doc.currency, doc.document_amount].join('\0');
    const list = groups.get(key) ?? [];
    list.push(doc);
    groups.set(key, list);
  }

  const clusters: DuplicateCluster[] = [];
  for (const list of groups.values()) {
    const sorted = [...list].sort((left, right) => left.posting_date.localeCompare(right.posting_date)
      || left.document_key.localeCompare(right.document_key));
    let cluster: DuplicateDocument[] = [];
    const flush = () => {
      if (cluster.length < 2) return;
      const first = cluster[0]!;
      const documentAmount = parseDecimal(first.document_amount);
      let duplicate = parseDecimal('0');
      for (let index = 1; index < cluster.length; index += 1) duplicate = addDecimal(duplicate, documentAmount);
      const places = currencyPlaces[first.currency]!;
      clusters.push({
        company_code: first.company_code, supplier_id: first.supplier_id, invoice_reference: first.invoice_reference,
        currency: first.currency, document_amount: first.document_amount,
        docs: cluster,
        duplicate_amount: toFixedDecimal(duplicate, places),
      });
    };
    for (const doc of sorted) {
      if (!cluster.length) { cluster = [doc]; continue; }
      if (daysBetween(cluster[0]!.posting_date, doc.posting_date) <= windowDays) cluster.push(doc);
      else { flush(); cluster = [doc]; }
    }
    flush();
  }

  clusters.sort((left, right) => [left.company_code, left.supplier_id, left.invoice_reference, left.currency,
    left.document_amount, left.docs[0]!.posting_date, left.docs[0]!.document_key]
    .join('\0').localeCompare([right.company_code, right.supplier_id, right.invoice_reference, right.currency,
      right.document_amount, right.docs[0]!.posting_date, right.docs[0]!.document_key].join('\0')));
  const groupNoByCompany = new Map<string, number>();
  const duplicates: RecoverableDuplicate[] = clusters.map((cluster) => {
    const groupNo = (groupNoByCompany.get(cluster.company_code) ?? 0) + 1;
    groupNoByCompany.set(cluster.company_code, groupNo);
    const companyCoverage = coverageOf(cluster.company_code);
    companyCoverage.duplicate_groups += 1;
    companyCoverage.duplicate_documents += cluster.docs.length;
    const listed = documentsList(cluster.docs.map((doc) => doc.document_key));
    return {
      company_code: cluster.company_code, group_no: groupNo, supplier_id: cluster.supplier_id,
      invoice_reference: cluster.invoice_reference, currency: cluster.currency,
      document_amount: cluster.document_amount, duplicate_amount: cluster.duplicate_amount,
      document_count: cluster.docs.length,
      first_posting_date: cluster.docs[0]!.posting_date,
      last_posting_date: cluster.docs[cluster.docs.length - 1]!.posting_date,
      documents: listed.documents,
      documents_truncated: listed.documents_truncated,
    };
  });

  // Server-side possible totals by company, category and currency; currencies are never added together.
  const totalsMap = new Map<string, { company_code: string; category: RecoverableCategory; currency: string; total: Decimal; item_count: number }>();
  const addTotal = (company_code: string, category: RecoverableCategory, currency: string, amount: string) => {
    const key = [company_code, category, currency].join('\0');
    const current = totalsMap.get(key) ?? {
      company_code, category, currency, total: parseDecimal('0'), item_count: 0,
    };
    current.total = addDecimal(current.total, parseDecimal(amount));
    current.item_count += 1;
    totalsMap.set(key, current);
  };
  for (const row of duplicates) addTotal(row.company_code, 'DUPLICATE', row.currency, row.duplicate_amount);
  for (const row of credits) addTotal(row.company_code, 'CREDIT', row.currency, row.amount_text);
  for (const row of advances) addTotal(row.company_code, 'ADVANCE', row.currency, row.amount_text);
  const totals: RecoverableTotal[] = [...totalsMap.values()]
    .sort((left, right) => left.company_code.localeCompare(right.company_code)
      || CATEGORY_ORDER[left.category] - CATEGORY_ORDER[right.category]
      || left.currency.localeCompare(right.currency))
    .map((row) => ({
      company_code: row.company_code, category: row.category, currency: row.currency,
      amount_text: toFixedDecimal(row.total, currencyPlaces[row.currency]!),
      item_count: row.item_count,
    }));

  const coverageRows = [...coverage.values()].sort((left, right) => left.company_code.localeCompare(right.company_code));
  const publication: RecoverableMoneyPublication = {
    as_of: asOf, duplicate_window_days: windowDays, coverage: coverageRows, totals, duplicates, credits, advances,
  };

  await db.tx(async (tx: any) => {
    const [currentLoad] = await tx.run(SELECT.from('jod.raw.Loads').where({ load_id }));
    if (!currentLoad) throw new Error('Unknown load');
    const [existing] = await tx.run(SELECT.from('jod.core.RecoverableCoverage').where({ load_id }));
    if (existing) throw new Error('Recoverable money load has already been built');
    const withLoad = (rows: any[]) => rows.map((row) => ({ ...row, load_id }));
    if (coverageRows.length) await tx.run(INSERT.into('jod.core.RecoverableCoverage').entries(withLoad(coverageRows)));
    if (totals.length) await tx.run(INSERT.into('jod.core.RecoverableTotals').entries(withLoad(totals)));
    if (duplicates.length) await tx.run(INSERT.into('jod.core.RecoverableDuplicates').entries(withLoad(duplicates)));
    if (credits.length) await tx.run(INSERT.into('jod.core.RecoverableCredits').entries(withLoad(credits)));
    if (advances.length) await tx.run(INSERT.into('jod.core.RecoverableAdvances').entries(withLoad(advances)));
  });
  return publication;
}
