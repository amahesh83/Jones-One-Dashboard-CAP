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
  amount : Decimal(28, 9) not null;
}
