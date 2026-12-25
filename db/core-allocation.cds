namespace jod.core;

entity AllocationCoverage {
  key load_id : String(36);
  key company_code : String(4);
  source_line_count : Integer not null;
  account_row_count : Integer not null;
}

entity AllocationGroups {
  key load_id : String(36);
  key company_code : String(4);
  key basis : String(8);
  key currency : String(3);
  key category : String(24);
  source_line_count : Integer not null;
  allocated_share_count : Integer not null;
  unassigned_line_count : Integer not null;
  source_total : Decimal(28, 9) not null;
  allocated_total : Decimal(28, 9) not null;
}

entity AllocationLines {
  key load_id : String(36);
  key company_code : String(4);
  key document_key : String(10);
  key line_key : String(5);
  key basis : String(8);
  key account_line : String(5);
  category : String(24) not null;
  currency : String(3) not null;
  cost_center : String(24) not null;
  wbs_element : String(24) not null;
  gl_account : String(16) not null;
  // Nullable EKKN account-assignment fields, carried with each share (blank when no object is set).
  anln1 : String(12); anln2 : String(4); aufnr : String(12); nplnr : String(12); prctr : String(10); kokrs : String(4);
  kblnr : String(10); kblpos : String(3); projn : String(24); kstrg : String(12); fipos : String(14); fistl : String(16);
  geber : String(10); grant_nbr : String(20); fkber : String(16); lstar : String(6); vbeln : String(10);
  vbelp : String(6); prznr : String(12);
  amount : Decimal(28, 9) not null;
  // Group currency EUR (decision 37), at the order date, on the LOCAL rows only: the share's part of its line's EUR
  // amount. Empty when the load holds no rates.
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

// Group currency EUR: each PO line once, as it was converted. Its shares add up to these amounts.
entity AllocationEurLines {
  key load_id : String(36);
  key company_code : String(4);
  key document_key : String(10);
  key line_key : String(5);
  category : String(24) not null;
  amount_document : Decimal(28, 9) not null;
  currency_document : String(3) not null;
  amount_local : Decimal(28, 9) not null;
  currency_local : String(3) not null;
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

// The allocation groups in group currency EUR, once for each rate type.
entity AllocationGroupsEur {
  key load_id : String(36);
  key company_code : String(4);
  key category : String(24);
  key rate_type : String(4);
  amount : Decimal(28, 6); // the converted part; null when no line of the group has a rate
  source_line_count : Integer not null;
  allocated_share_count : Integer not null;
  unassigned_line_count : Integer not null;
  lines_without_rate : Integer not null;
}
