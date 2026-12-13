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
