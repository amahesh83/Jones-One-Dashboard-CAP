using { jod.core } from './core-recoverable-money';
using { jod.mart.Versions } from './mart';

namespace jod.mart;

@jod.measure: 'recoverable-money'
view RecoverableCoverage as select from core.RecoverableCoverage as coverage
  inner join Versions as batch on batch.load_id = coverage.load_id and batch.measure = 'recoverable-money' and batch.status = 'checked'
{
  key batch.version,
  key coverage.company_code,
      coverage.as_of,
      coverage.duplicate_window_days,
      coverage.source_items,
      coverage.items_after_as_of,
      coverage.normal_items,
      coverage.special_gl_items,
      coverage.excluded_no_supplier,
      coverage.duplicate_docs_no_reference,
      coverage.duplicate_docs_reversal_linked,
      coverage.duplicate_docs_non_positive,
      coverage.duplicate_docs_mixed,
      coverage.duplicate_groups,
      coverage.duplicate_documents,
      coverage.credit_items,
      coverage.advance_items
};

@jod.measure: 'recoverable-money'
view RecoverableTotals as select from core.RecoverableTotals as total
  inner join Versions as batch on batch.load_id = total.load_id and batch.measure = 'recoverable-money' and batch.status = 'checked'
{
  key batch.version,
  key total.company_code,
  key total.category,
  key total.currency,
      total.amount_text,
      total.item_count
};

@jod.measure: 'recoverable-money'
view RecoverableDuplicates as select from core.RecoverableDuplicates as duplicate
  inner join Versions as batch on batch.load_id = duplicate.load_id and batch.measure = 'recoverable-money' and batch.status = 'checked'
{
  key batch.version,
  key duplicate.company_code,
  key duplicate.group_no,
      duplicate.supplier_id,
      duplicate.invoice_reference,
      duplicate.currency,
      duplicate.document_amount,
      duplicate.duplicate_amount,
      duplicate.document_count,
      duplicate.first_posting_date,
      duplicate.last_posting_date,
      duplicate.documents,
      duplicate.documents_truncated
};

@jod.measure: 'recoverable-money'
view RecoverableCredits as select from core.RecoverableCredits as credit
  inner join Versions as batch on batch.load_id = credit.load_id and batch.measure = 'recoverable-money' and batch.status = 'checked'
{
  key batch.version,
  key credit.company_code,
  key credit.document_key,
  key credit.line_key,
      credit.supplier_id,
      credit.posting_date,
      credit.currency,
      credit.amount_text
};

@jod.measure: 'recoverable-money'
view RecoverableAdvances as select from core.RecoverableAdvances as advance
  inner join Versions as batch on batch.load_id = advance.load_id and batch.measure = 'recoverable-money' and batch.status = 'checked'
{
  key batch.version,
  key advance.company_code,
  key advance.document_key,
  key advance.line_key,
      advance.supplier_id,
      advance.posting_date,
      advance.currency,
      advance.amount_text,
      advance.special_gl
};
