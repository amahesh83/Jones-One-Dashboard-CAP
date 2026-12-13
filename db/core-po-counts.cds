namespace jod.core;

entity PoCountCoverage {
  key load_id : String(36);
  key company_code : String(4);
  date_from : Date not null;
  date_to : Date not null;
  f07_source_rows : Integer not null;
  vendor_source_rows : Integer not null;
}

entity PoCountGroups {
  key load_id : String(36);
  key company_code : String(4);
  po_headers : Integer not null;
  po_lines : Integer not null;
}

entity VendorPoCountGroups {
  key load_id : String(36);
  key company_code : String(4);
  key vendor_code : String(64);
  key currency : String(3);
  po_count : Integer not null;
}
