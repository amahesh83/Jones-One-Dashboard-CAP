// The drill-down below an Open Commitment total (docs/drill-down-pilot-contract.md). Actions, so that order numbers and
// searches stay out of the address. An action gets none of the checks the measure services share on READ: the handler
// makes each one itself.
@path    : 'open-commitment-detail'
@requires: 'DASH_Viewer'
@impl    : './open-commitment-detail-service.ts'
service OpenCommitmentDetailService {
  // Amounts are exact decimal text in the currency's own places. A WAITING answer carries the published total only.
  type Explore {
    state            : String; // READY, WAITING or NO_ROWS
    version          : Integer; // live Open Commitment version
    detail_version   : Integer; // live Commitment Ageing version; null when it is not published
    published_at     : Timestamp;
    parent_total     : String; // the published group total
    population_total : String; // all order lines of the group
    population_rows  : Integer;
    filtered_total   : String; // the same, until filters are accepted
    filtered_rows    : Integer;
    ties             : Boolean; // true only when every condition holds
  }

  action explore(companies : String, company_code : String(4), basis : String(8), currency : String(3),
    category : String(24), expected_version : Integer, expected_detail_version : Integer) returns Explore;
}
