namespace jod.core;

entity ReceivedEvents {
  key load_id : String(36);
  key company_code : String(4);
  key document_key : String(10);
  key line_key : String(5);
  key year_key : String(4);
  key receipt_key : String(10);
  key receipt_line : String(6);
  key account_assignment : String(2);
  posting_date : Date not null;
  amount_document : Decimal(28, 6) not null;
  currency_document : String(3) not null;
  amount_local : Decimal(28, 6) not null;
  currency_local : String(3) not null;
}
