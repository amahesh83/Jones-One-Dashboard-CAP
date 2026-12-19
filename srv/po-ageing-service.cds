using { jod.mart } from '../db/mart';

// Read-only PO ageing drill-down: one commitment-ageing group's published PO line list.
// Company scope is checked on every call (including copied links) through chosenCompanies.
@path    : 'po-ageing'
@requires: 'DASH_Viewer'
@impl    : './po-ageing-service.ts'
service PoAgeingService {
  type Coverage {
    business_date       : Date;
    time_zone           : String(64);
    metric_revision     : String(32);
    max_lookback_days   : Integer;
    categories          : String(100);
    included_states     : String(100);
    included_lines      : Integer;
    lines_outside_window: Integer;
    lines_truncated     : Boolean;
  }

  type LineRow {
    document_key      : String(10);
    line_key          : String(5);
    document_date     : Date;
    age_days          : Integer;
    open_document     : String(64);
    currency_document : String(3);
    open_local        : String(64);
    currency_local    : String(3);
  }

  type Detail {
    version         : Integer;
    as_of           : Date;
    company_code    : String(4);
    company_name    : String(255);
    basis           : String(8);
    currency        : String(3);
    category        : String(24);
    bucket          : String(8);
    open_commitment : String(64);
    lines           : Integer;
    total_lines     : Integer;
    truncated       : Boolean;
    coverage        : Coverage;
    rows            : many LineRow;
  }

  function detail(companies : String, group : String, expected_version : Integer, skip : Integer, top : Integer) returns Detail;
}
