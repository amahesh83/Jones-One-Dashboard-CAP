namespace jod.core;

entity PaidLines {
  key load_id : String(36);
  key company_code : String(4);
  key basis : String(8);
  key currency : String(3);
  key month : String(7);
  key entry_class : String(20);
  key source_year : String(4);
  key payment_key : String(10);
  key line_key : String(3);
  key event_key : String(10);
  amount : Decimal(28, 6) not null;
}
