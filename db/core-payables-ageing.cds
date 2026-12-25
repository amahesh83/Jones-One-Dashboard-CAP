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

// Group currency EUR (decision 37): each open item of the payable as it was converted, with no document key, vendor or
// item number: only what the EUR groups and their checks need.
entity PayablesAgeEurLines {
  key load_id           : String(36);
  key line_no           : Integer;
      company_code      : String(4) not null;
      bucket            : String(8) not null;
      amount_local      : Decimal(28, 9) not null;
      currency_local    : String(3) not null;
      amount_document   : Decimal(28, 9) not null;
      currency_document : String(3) not null;
      eur_eurx          : Decimal(28, 6);
      eur_m             : Decimal(28, 6);
      eur_p             : Decimal(28, 6);
      eur_eurx_reason   : String(20);
      eur_m_reason      : String(20);
      eur_p_reason      : String(20);
      eur_original          : Decimal(28, 6);
      eur_original_currency : String(3);
      eur_date              : Date;
      eur_date_source       : String(12);
}

// The age groups in group currency EUR, once for each rate type, at the rate of the key date.
entity PayablesAgeGroupsEur {
  key load_id            : String(36);
  key company_code       : String(4);
  key bucket             : String(8);
  key rate_type          : String(4);
      age_basis          : String(16) not null;
      as_of              : Date not null;
      amount             : Decimal(28, 6); // the converted part; null when no item of the group has a rate
      line_count         : Integer not null;
      lines_without_rate : Integer not null;
}
