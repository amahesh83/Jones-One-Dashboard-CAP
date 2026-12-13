namespace jod.core;

entity LifecycleStatusGroups {
  key load_id : String(36);
  key group_kind : String(16);
  key company_code : String(10);
  key category : String(24);
  key dimension : String(8);
  key status : String(24);
  key currency : String(3);
  line_count : Integer not null;
  document_net : Decimal(28, 9) not null;
}

entity LifecycleDownPayments {
  key load_id : String(36);
  key company_code : String(10);
  count : Integer not null;
}
