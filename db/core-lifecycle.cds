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

// One row for each order line and status behind LifecycleStatusGroups' PO-line groups: a line has one DELIVERY row and one
// INVOICE row. document_net is signed (a return item counts against), in the order's currency, so the rows of a group add up
// to it. A load published before this table existed holds no rows here.
entity LifecycleLines {
  key load_id : String(36);
  key company_code : String(10);
  key dimension : String(8);
  key document_key : String(10);
  key line_key : String(5);
  category : String(24) not null;
  status : String(24) not null;
  currency : String(3) not null;
  document_net : Decimal(28, 9) not null;
  // Group currency EUR (decision 37), at the order date, on both status rows of a line: empty when the load holds no rates.
  currency_local : String(3);
  net_local : Decimal(28, 9);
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

// The PO-line status groups in group currency EUR: the lines of each group added up, once for each rate type.
entity LifecycleStatusGroupsEur {
  key load_id : String(36);
  key group_kind : String(16);
  key company_code : String(10);
  key category : String(24);
  key dimension : String(8);
  key status : String(24);
  key rate_type : String(4);
  amount : Decimal(28, 6); // the converted part; null when no line of the group has a rate
  line_count : Integer not null;
  lines_without_rate : Integer not null;
}
