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
