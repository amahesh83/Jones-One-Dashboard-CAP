namespace jod.core;

entity OpenCommitmentGroups {
  key load_id : String(36);
  key basis : String(8);
  key company_code : String(4);
  key currency : String(3);
  key category : String(24);
  open_commitment : Decimal(28, 6) not null;
  line_count : Integer not null;
}

// Group currency EUR (decision 37): each open line of the year at the rate of the key date.
entity OpenCommitmentEurLines {
  key load_id : String(36);
  key company_code : String(4);
  key document_key : String(10);
  key line_key : String(5);
  category : String(24) not null;
  currency_document : String(3) not null;
  currency_local : String(3) not null;
  open_document : Decimal(28, 6) not null;
  open_local : Decimal(28, 6) not null;
  eur_eurx : Decimal(28, 6);
  eur_m : Decimal(28, 6);
  eur_p : Decimal(28, 6);
  eur_eurx_reason : String(20);
  eur_m_reason : String(20);
  eur_p_reason : String(20);
  eur_original : Decimal(28, 6);
  eur_original_currency : String(3);
  eur_date : Date;
  eur_date_source : String(12);
}

// The same by company and category, once for each rate type; `open_commitment` is the converted part.
entity OpenCommitmentGroupsEur {
  key load_id : String(36);
  key company_code : String(4);
  key category : String(24);
  key rate_type : String(4);
  open_commitment : Decimal(28, 6);
  lines : Integer not null;
  lines_without_rate : Integer not null;
}
