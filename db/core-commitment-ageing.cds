namespace jod.core;

entity CommitmentAgeingCoverage {
  key load_id : String(36);
  key company_code : String(4);
  business_date : Date not null;
  time_zone : String(64) not null;
  metric_revision : String(32) not null;
  max_lookback_days : Integer not null;
  categories : String(100) not null;
  included_states : String(100) not null;
  included_lines : Integer not null;
  lines_outside_window : Integer not null;
  lines_truncated : Boolean not null;
}

entity CommitmentAgeingGroups {
  key load_id : String(36);
  key basis : String(8);
  key company_code : String(4);
  key currency : String(3);
  key category : String(24);
  key bucket : String(8);
  open_commitment : Decimal(28, 6) not null;
  lines : Integer not null;
}

entity CommitmentAgeingLines {
  key load_id : String(36);
  key company_code : String(4);
  key document_key : String(10);
  key line_key : String(5);
  currency_document : String(3) not null;
  currency_local : String(3) not null;
  category : String(24) not null;
  document_date : Date not null;
  age_days : Integer not null;
  bucket : String(8) not null;
  open_document : Decimal(28, 6) not null;
  open_local : Decimal(28, 6) not null;
}
