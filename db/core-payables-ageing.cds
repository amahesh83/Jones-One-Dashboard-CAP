namespace jod.core;

// As-of bucket aggregates only; FI item keys and input rows remain in memory.
entity PayablesAgeGroups {
  key load_id       : String(36);
  key company_code  : String(4);
  key basis         : String(8);
  key currency      : String(3);
  key bucket        : String(8);
      age_basis     : String(16) not null;
      as_of         : Date not null;
      total_text    : String(128) not null;
      line_count    : Integer not null;
}

entity PayablesAgeCoverage {
  key load_id       : String(36);
  key company_code  : String(4);
  key basis         : String(8);
  key currency      : String(3);
      age_basis     : String(16) not null;
      as_of         : Date not null;
      source_rows   : Integer not null;
      open_rows     : Integer not null;
      cleared_rows  : Integer not null;
      eligible_rows : Integer not null;
      zero_open_rows : Integer not null;
}
