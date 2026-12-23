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
}
