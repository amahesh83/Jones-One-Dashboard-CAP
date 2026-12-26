import cds from '@sap/cds';
import { publishMeasure, rollbackMeasure, stageMeasure, type Staged } from './publish.ts';
import type { ControlTotal } from './invoiced.ts';
import type { RecoverableMoneyPublication } from './core-recoverable-money.ts';

const MEASURE = 'recoverable-money';
const COVERAGE_FIELDS = ['company_code', 'as_of', 'duplicate_window_days', 'source_items', 'items_after_as_of',
  'normal_items', 'special_gl_items', 'excluded_no_supplier', 'duplicate_docs_no_reference',
  'duplicate_docs_reversal_linked', 'duplicate_docs_non_positive', 'duplicate_docs_mixed', 'duplicate_groups',
  'duplicate_documents', 'credit_items', 'advance_items'] as const;
const TOTAL_FIELDS = ['company_code', 'category', 'currency', 'amount_text', 'item_count'] as const;
const DUPLICATE_FIELDS = ['company_code', 'group_no', 'supplier_id', 'invoice_reference', 'currency', 'document_amount',
  'duplicate_amount', 'document_count', 'first_posting_date', 'last_posting_date', 'documents', 'documents_truncated'] as const;
const ITEM_FIELDS = ['company_code', 'document_key', 'line_key', 'supplier_id', 'posting_date', 'currency', 'amount_text'] as const;
const ADVANCE_FIELDS = [...ITEM_FIELDS, 'special_gl'] as const;
const DATE_FIELDS = new Set(['as_of', 'first_posting_date', 'last_posting_date', 'posting_date']);
const NUMBER_FIELDS = new Set(['duplicate_window_days', 'source_items', 'items_after_as_of', 'normal_items', 'special_gl_items',
  'excluded_no_supplier', 'duplicate_docs_no_reference', 'duplicate_docs_reversal_linked', 'duplicate_docs_non_positive',
  'duplicate_docs_mixed', 'duplicate_groups', 'duplicate_documents', 'credit_items', 'advance_items', 'item_count',
  'group_no', 'document_count']);
const BOOLEAN_FIELDS = new Set(['documents_truncated']);

function isoDate(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  const text = String(value);
  return text.length >= 10 ? text.slice(0, 10) : text;
}

function booleanValue(value: unknown): boolean {
  return value === true || value === 1 || value === '1' || value === 'true';
}

function normalize(field: string, value: unknown): unknown {
  if (DATE_FIELDS.has(field)) return isoDate(value);
  if (NUMBER_FIELDS.has(field)) return Number(value);
  if (BOOLEAN_FIELDS.has(field)) return booleanValue(value);
  return value === null || value === undefined ? null : String(value);
}

const canonical = (rows: any[], fields: readonly string[]) => rows
  .map((row) => JSON.stringify(fields.map((field) => normalize(field, row[field])))).sort();

const sameRows = (stored: any[], expected: any[], fields: readonly string[]) => {
  const left = canonical(stored, fields);
  const right = canonical(expected, fields);
  return left.length === right.length && left.join('\n') === right.join('\n');
};

const markers = (coverage: RecoverableMoneyPublication['coverage']): ControlTotal[] => coverage.map((row) => ({
  company_code: row.company_code, period: 'ALL', basis: 'COVERAGE', currency: 'XXX',
  lines: row.source_items, total: '0',
})) as unknown as ControlTotal[];

/**
 * Stage a built Recoverable money publication. The stored CORE rows must agree exactly with the publication passed in
 * (company, counts, amounts, rows and documents); then the version is checked against the per-company coverage markers
 * and can be published. No external SAP control totals exist for this measure yet, so this is an integrity check, not a
 * reconciliation to SAP.
 */
export async function stageRecoverableMoney(
  db: any, load_id: string, expected: RecoverableMoneyPublication,
): Promise<Staged> {
  const { SELECT } = (cds as any).ql;
  if (!expected || !Array.isArray(expected.coverage) || !Array.isArray(expected.totals) || !Array.isArray(expected.duplicates)
    || !Array.isArray(expected.credits) || !Array.isArray(expected.advances)) {
    throw new Error('Recoverable money staging needs the built publication');
  }
  const expectedMarkers = markers(expected.coverage);
  return stageMeasure(db, MEASURE, load_id, expectedMarkers, async () => {
    const [coverage, totals, duplicates, credits, advances] = await Promise.all([
      db.run(SELECT.from('jod.core.RecoverableCoverage').where({ load_id })),
      db.run(SELECT.from('jod.core.RecoverableTotals').where({ load_id })),
      db.run(SELECT.from('jod.core.RecoverableDuplicates').where({ load_id })),
      db.run(SELECT.from('jod.core.RecoverableCredits').where({ load_id })),
      db.run(SELECT.from('jod.core.RecoverableAdvances').where({ load_id })),
    ]);
    if (!sameRows(coverage, expected.coverage, COVERAGE_FIELDS)
      || !sameRows(totals, expected.totals, TOTAL_FIELDS)
      || !sameRows(duplicates, expected.duplicates, DUPLICATE_FIELDS)
      || !sameRows(credits, expected.credits, ITEM_FIELDS)
      || !sameRows(advances, expected.advances, ADVANCE_FIELDS)) {
      throw new Error('Recoverable money CORE differs from the built publication');
    }
    return markers(coverage as RecoverableMoneyPublication['coverage']);
  }, { mode: 'all' });
}

export const publishRecoverableMoney = (db: any, version: number): Promise<void> =>
  publishMeasure(db, 'recoverable-money', version);
export const rollbackRecoverableMoney = (db: any): Promise<number> => rollbackMeasure(db, 'recoverable-money');
