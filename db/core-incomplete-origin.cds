namespace jod.core;

// Synthetic incomplete-origin aggregates and their contributing source keys.
entity IncompleteOriginGroups {
  key load_id         : String(36);
  key company_code    : String(4);
  key basis           : String(8);
  key currency        : String(3);
      metric_revision : String(24) not null;
      expected_origins : String(16) not null;
      po_total         : String(128);
      non_po_total     : String(128);
      total_text       : String(128);
      missing_origins  : String(16) not null;
}

entity IncompleteOriginDetails {
  key load_id      : String(36);
  key company_code : String(4);
  key basis        : String(8);
  key currency     : String(3);
  key origin       : String(8);
  key row_key      : String(128);
}

entity IncompleteOriginCoverage {
  key load_id          : String(36);
  key company_code     : String(4);
  key basis            : String(8);
  key currency         : String(3);
      metric_revision  : String(24) not null;
      expected_origins : String(16) not null;
      source_rows      : Integer not null;
      source_total_text : String(128) not null;
}

entity IncompleteOriginScope {
  key load_id      : String(36);
  key company_code : String(4);
}

// Group currency EUR (decision 37): for each company that lacks an expected origin, the EUR of its Invoiced lines added
// up. In EUR a company is one group, whatever currencies its documents are in. A missing origin has no amount.
entity IncompleteOriginGroupsEur {
  key load_id            : String(36);
  key company_code       : String(4);
  key rate_type          : String(4);
      metric_revision    : String(24) not null;
      expected_origins   : String(16) not null;
      missing_origins    : String(16) not null;
      po_total           : Decimal(28, 6); // the converted part; null when missing or when no line has a rate
      non_po_total       : Decimal(28, 6);
      lines              : Integer not null;
      lines_without_rate : Integer not null;
}
