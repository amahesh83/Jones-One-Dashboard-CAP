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
  // Group currency EUR (decision 37), on LOCAL rows only, at the translation date of the event's document: empty when
  // the load holds no rates. The row's own currency is the company currency.
  currency_local : String(3);
  currency_document : String(3);
  amount_document : Decimal(28, 6);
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
