namespace jod.core;

entity TimingCoverage {
  key load_id : String(36);
  key company_code : String(4);
  source_invoice_count : Integer not null;
  pair_rows : Integer not null;
  ambiguous_invoices : Integer not null;
}

entity TimingGroups {
  key load_id : String(36);
  key company_code : String(4);
  metric_revision : String(24) not null;
  definition : String(400) not null;
  status : String(12) not null;
  measured : Integer not null;
  unknown : Integer not null;
  ambiguous_invoices : Integer not null;
  median_days : Decimal(10, 1);
  exception_count : Integer not null;
  earliest_exception_days : Integer;
  latest_exception_days : Integer;
}

// One row for each invoice and receipt pair behind the company's figures (the lines a drill-down will list). Invoices whose PO
// item has several receipts have no pair and are only counted (ambiguous_invoices). The key columns are those of the invoice
// line in RAW EKBE. A load published before this table existed holds no rows here.
entity TimingPairs {
  key load_id : String(36);
  key company_code : String(4);
  key pair_key : String(128);
  document_key : String(10);
  line_key : String(5);
  account_key : String(2);
  fiscal_year : String(4);
  document_number : String(10);
  document_item : String(6);
  received_date : Date;
  invoice_date : Date;
  days : Integer;
}
