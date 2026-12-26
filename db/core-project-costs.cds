namespace jod.core;

// Project cost and margin of one load (docs/measures/project-costs.md). Amounts are the group currency EUR that SAP
// itself holds in ledger 0001. SAP keeps revenue as a negative amount; here its sign is turned.

// One WBS element, cost element and fiscal year. Requisitions and purchase orders are never added to each other.
@jod.measure: 'project-costs'
entity ProjectCostLines {
  key load_id        : String(36);
  key company_code   : String(4);
  key project        : String(8);
  key wbs            : String(8);
  key cost_element   : String(24);
  key fiscal_year    : String(4);
      revenue        : Decimal(28, 6) not null;
      cost           : Decimal(28, 6) not null;
      requisition    : Decimal(28, 6) not null;
      purchase_order : Decimal(28, 6) not null;
}

// What a list shows without adding up lines: one row for a project in a company (`wbs` empty) and one for each of its
// WBS elements. `revenue`, `cost` and the commitments run to the end of the load year; the `_year` columns are that
// year alone.
@jod.measure: 'project-costs'
entity ProjectCostTotals {
  key load_id             : String(36);
  key company_code        : String(4);
  key project             : String(8);
  key wbs                 : String(8);
      project_id          : String(24);
      project_number      : String(30); // as SAP shows it, when its coding mask is known
      project_name        : String(40);
      wbs_id              : String(24);
      wbs_name            : String(40);
      revenue             : Decimal(28, 6) not null;
      cost                : Decimal(28, 6) not null;
      revenue_year        : Decimal(28, 6) not null;
      cost_year           : Decimal(28, 6) not null;
      requisition         : Decimal(28, 6) not null;
      purchase_order      : Decimal(28, 6) not null;
      margin              : Decimal(28, 6) not null; // revenue less cost
      margin_year         : Decimal(28, 6) not null;
      margin_percent      : Decimal(28, 1); // empty when revenue is zero or less
      margin_percent_year : Decimal(28, 1);
}

// Each cost element a company's lines use: its name and its cost group. `group_code` is empty when the element is in no
// group, and SEVERAL when it is in more than one (`group_name` then lists them), so its amounts are counted once.
@jod.measure: 'project-costs'
entity ProjectCostElements {
  key load_id      : String(36);
  key company_code : String(4);
  key cost_element : String(24);
      name         : String(40);
      group_code   : String(34) not null;
      group_name   : String(255);
      group_order  : Integer;
}

@jod.measure: 'project-costs'
entity ProjectCostBuilds {
  key load_id         : String(36);
      fiscal_year     : String(4) not null; // the load year: the last year in the figures
      groups_state    : String(16) not null; // READY, NOT_SET (no group set named), NOT_FOUND or AMBIGUOUS
      unmatched_rows  : Integer not null; // loaded project totals whose WBS element is not in the load
      unplaced_elements : Integer not null; // WBS elements of the reported projects with no company: in no figure
}

// Actual postings that are marked neither cost (BELTP 1) nor revenue (BELTP 2): in no figure, so their number and
// amount are kept for the report to say.
@jod.measure: 'project-costs'
entity ProjectCostOtherPostings {
  key load_id      : String(36);
  key company_code : String(4);
      postings     : Integer not null;
      amount       : Decimal(28, 6) not null; // as SAP stores it, to the end of the load year
}
