namespace jod.core;

// Possible recoverable money (owner decision 43): possible duplicate supplier invoices and unused supplier credits and
// advances. Every row is indicative and Finance must check it; nothing here is a confirmed duplicate, credit or saving.
// Only document-currency amounts are stored. No supplier name is stored, only the supplier id from the loaded item.

entity RecoverableCoverage {
  key load_id                    : String(36);
  key company_code               : String(4);
      as_of                      : Date not null;
      duplicate_window_days      : Integer not null;
      source_items               : Integer not null;
      items_after_as_of          : Integer not null;
      normal_items               : Integer not null;
      special_gl_items           : Integer not null;
      excluded_no_supplier       : Integer not null;
      duplicate_docs_no_reference : Integer not null;
      duplicate_docs_reversal_linked : Integer not null;
      duplicate_docs_non_positive : Integer not null;
      duplicate_docs_mixed       : Integer not null;
      duplicate_groups           : Integer not null;
      duplicate_documents        : Integer not null;
      credit_items               : Integer not null;
      advance_items              : Integer not null;
}

// Server-side possible amounts by company, category (DUPLICATE, CREDIT or ADVANCE) and document currency. Currencies are
// never added together. item_count counts the listed candidate rows behind each total: duplicate candidate groups for
// DUPLICATE, and individual items for CREDIT and ADVANCE.
entity RecoverableTotals {
  key load_id      : String(36);
  key company_code : String(4);
  key category     : String(10);
  key currency     : String(3);
      amount_text  : String(128) not null;
      item_count   : Integer not null;
}

// One candidate group of supplier invoice documents with the same company, supplier, invoice reference, currency and
// document amount, posted within the duplicate window. duplicate_amount is one document amount per extra document.
entity RecoverableDuplicates {
  key load_id       : String(36);
  key company_code  : String(4);
  key group_no      : Integer;
      supplier_id   : String(10) not null;
      invoice_reference : String(16) not null;
      currency      : String(3) not null;
      document_amount : String(128) not null;
      duplicate_amount : String(128) not null;
      document_count : Integer not null;
      first_posting_date : Date not null;
      last_posting_date  : Date not null;
      documents     : String(1000) not null;
      documents_truncated : Boolean not null;
}

// An open supplier debit item (normal vendor item, debit sign): a possible unused supplier credit. The item may be a
// credit memo, overpayment, return or adjustment; Finance must check.
entity RecoverableCredits {
  key load_id      : String(36);
  key company_code : String(4);
  key document_key : String(20);
  key line_key     : String(10);
      supplier_id  : String(10) not null;
      posting_date : Date not null;
      currency     : String(3) not null;
      amount_text  : String(128) not null;
}

// An open special G/L down-payment item (UMSKZ=A, debit sign): a possible unused supplier advance. Requests (F) are not
// advances and are excluded.
entity RecoverableAdvances {
  key load_id      : String(36);
  key company_code : String(4);
  key document_key : String(20);
  key line_key     : String(10);
      supplier_id  : String(10) not null;
      posting_date : Date not null;
      currency     : String(3) not null;
      amount_text  : String(128) not null;
      special_gl   : String(1) not null;
}
