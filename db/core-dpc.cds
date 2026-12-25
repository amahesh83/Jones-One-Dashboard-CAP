namespace jod.core;

entity DpcCoverage {
  key load_id : String(36);
  key company_code : String(4);
  period_from : Date not null;
  period_through : Date not null;
  running_from : Date not null;
  running_through : Date not null;
  chain_rows : Integer not null;
  document_rows : Integer not null;
  segment_rows : Integer not null;
}

entity DpcGroups {
  key load_id : String(36);
  key company_code : String(4);
  key currency : String(5);
  certified_period : Decimal(28, 6) not null;
  certified_running_total : Decimal(28, 6) not null;
  awaiting_release : Decimal(28, 6) not null;
  released : Decimal(28, 6) not null;
  payable : Decimal(28, 6) not null;
  retention_held : Decimal(28, 6) not null;
  paid : Decimal(28, 6) not null;
  still_to_pay : Decimal(28, 6) not null;
  reconciliation_verdict : String(16) not null;
  awaiting_ledger : Decimal(28, 6) not null;
  awaiting_control : Decimal(28, 6);
  awaiting_difference : Decimal(28, 6);
  awaiting_verdict : String(16) not null;
  // The adjusted view the group verdict is judged on: raw control less the listed segments of zeroed chains.
  awaiting_adjustment : Decimal(28, 6) not null;
  awaiting_adjusted_control : Decimal(28, 6);
  awaiting_adjusted_difference : Decimal(28, 6);
  awaiting_adjusted_verdict : String(16) not null;
  retention_ledger : Decimal(28, 6) not null;
  retention_control : Decimal(28, 6);
  retention_difference : Decimal(28, 6);
  retention_verdict : String(16) not null;
  retention_adjustment : Decimal(28, 6) not null;
  retention_adjusted_control : Decimal(28, 6);
  retention_adjusted_difference : Decimal(28, 6);
  retention_adjusted_verdict : String(16) not null;
}

entity DpcGroupKeys {
  key load_id : String(36);
  key company_code : String(4);
  key currency : String(5);
  key row_key : String(128);
}

entity DpcChains {
  key load_id : String(36);
  key company_code : String(4);
  key currency : String(5);
  key chain_id : String(10);
  purchase_order : String(10) not null;
  purchase_order_item : String(5) not null;
  vendor_code : String(10) not null;
  flags : String(4000) not null;
  certified_period : Decimal(28, 6) not null;
  certified_running_total : Decimal(28, 6) not null;
  awaiting_release : Decimal(28, 6) not null;
  released : Decimal(28, 6) not null;
  payable : Decimal(28, 6) not null;
  retention_held : Decimal(28, 6) not null;
  paid : Decimal(28, 6) not null;
  still_to_pay : Decimal(28, 6) not null;
  eur_original_currency : String(5); // EUR: the currency converted from, the chain's own
  eur_date : Date; // and the day of its rate, the period end
}

entity DpcChainKeys {
  key load_id : String(36);
  key company_code : String(4);
  key currency : String(5);
  key chain_id : String(10);
  key row_key : String(128);
}

// Group currency EUR (decision 37): each chain once for each rate type, at the rate of the period end. An amount that
// is null has no rate.
entity DpcChainsEur {
  key load_id : String(36);
  key company_code : String(4);
  key currency : String(5); // the chain's document currency
  key chain_id : String(10);
  key rate_type : String(4);
  certified_period : Decimal(28, 6);
  certified_running_total : Decimal(28, 6);
  awaiting_release : Decimal(28, 6);
  released : Decimal(28, 6);
  payable : Decimal(28, 6);
  retention_held : Decimal(28, 6);
  paid : Decimal(28, 6);
  still_to_pay : Decimal(28, 6);
  missing_reason : String(20);
  eur_date : Date not null;
}

// The EUR chains of a company added up, over all document currencies.
entity DpcGroupsEur {
  key load_id : String(36);
  key company_code : String(4);
  key rate_type : String(4);
  certified_period : Decimal(28, 6);
  certified_running_total : Decimal(28, 6);
  awaiting_release : Decimal(28, 6);
  released : Decimal(28, 6);
  payable : Decimal(28, 6);
  retention_held : Decimal(28, 6);
  paid : Decimal(28, 6);
  still_to_pay : Decimal(28, 6);
  line_count : Integer not null;
  lines_without_rate : Integer not null;
}
