// The drill-down below an Open Commitment total (docs/drill-down-pilot-contract.md). Actions, so that order numbers and
// searches stay out of the address. An action gets none of the checks the measure services share on READ: the handler
// makes each one itself.
@path    : 'open-commitment-detail'
@requires: 'DASH_Viewer'
@impl    : './open-commitment-detail-service.ts'
service OpenCommitmentDetailService {
  // In EUR only (`currency_view` EUR): what a line's amounts were in, and the rate of the key date they were converted at.
  aspect LineRate {
    original_currency : String(3);
    rate              : String;  // as SAP holds it; below zero it divides
    rate_valid_from   : Date;
    rate_type_used    : String(4);
    rate_direction    : String(8);
    rate_factor_from  : String;
    rate_factor_to    : String;
  }

  // One order line. `open` is the published open amount on the chosen basis; the other amounts are worked out from the
  // line's receipts and invoices for this page. When a page needs too many of those, they and `row_check` are empty,
  // never cut: the screen says there is too much history to show them.
  type Row : LineRate {
    original_open     : String; // in EUR only: the open amount in `original_currency`
    row_key           : String;
    document_key      : String(10);
    line_key          : String(5);
    document_date     : Date;
    age_days          : Integer;
    bucket            : String(8);
    currency          : String(3);
    open              : String;
    ordered           : String;
    received          : String;
    invoiced          : String;
    supplier_code     : String(10);
    supplier_name     : String @jod.name: true; // only for the roles that may see names; absent for others
    purchasing_group  : String(3);
    delivery_completed : Boolean;
    final_invoice     : Boolean;
    invoice_expected  : Boolean;
    return_item       : Boolean;
    row_check         : Boolean; // the open amount worked out from the line equals the published one; never false
  }

  // Amounts are exact decimal text in the currency's own places. A WAITING answer carries the published total only.
  type Explore {
    state            : String; // READY, WAITING or NO_ROWS
    version          : Integer; // live Open Commitment version
    detail_version   : Integer; // live Commitment Ageing version; null when it is not published
    published_at     : Timestamp;
    parent_total     : String; // the published group total
    population_total : String; // all order lines of the group
    population_rows  : Integer;
    filtered_total   : String; // the lines that match the filters and the search, not only this page
    filtered_rows    : Integer;
    ties             : Boolean; // true only when every condition holds
    // In EUR only. A total with a line without a rate holds the converted part; it is null when no line has a rate.
    rate_type             : String(4);
    key_date              : Date;
    lines_without_rate    : Integer;
    filtered_without_rate : Integer;
    rows             : many Row; // one page
    next_marker      : String; // to ask for the page after; empty on the last one
  }

  // `document`: one order line of the group, on both bases.
  type LineAmounts {
    basis     : String(8);
    currency  : String(3);
    open      : String;
    ordered   : String;
    received  : String;
    invoiced  : String;
    row_check : Boolean;
  }
  type DeliveryDate {
    schedule_line : String(4);
    delivery_date : Date; // null when SAP holds none
  }
  // A field that the load did not copy is null; an empty one means SAP holds none.
  type Assignment {
    sequence        : String(2);
    cost_centre     : String(10);
    gl_account      : String(10);
    wbs             : String(24);
    internal_order  : String(12);
    network         : String(12);
    asset           : String(12);
    asset_subnumber : String(4);
    project         : String(24);
    profit_centre   : String(10);
  }
  // A WAITING answer carries the state and the versions only.
  type Document : LineRate {
    rate_type           : String(4); // in EUR only
    original_open       : String;    // in EUR only
    state               : String; // READY or WAITING
    version             : Integer;
    detail_version      : Integer;
    published_at        : Timestamp;
    row_key             : String;
    document_key        : String(10);
    line_key            : String(5);
    document_date       : Date;
    age_days            : Integer;
    bucket              : String(8);
    supplier_code       : String(10);
    supplier_name       : String @jod.name: true; // only for the roles that may see names; absent for others
    purchasing_group    : String(3);
    delivery_completed  : Boolean;
    final_invoice       : Boolean;
    invoice_expected    : Boolean;
    return_item         : Boolean;
    amounts             : many LineAmounts; // DOCUMENT, then LOCAL; in EUR, EUR before them
    delivery_dates      : many DeliveryDate; // at most 100, in key order
    delivery_date_count : Integer; // all of them
    assignments         : many Assignment; // at most 100, in key order
    assignment_count    : Integer; // all of them
  }

  // `history`: the receipts and invoices of one order line, as posted in SAP. A value that is not held is null.
  type HistoryRow {
    type              : String(1); // 1 goods receipt, 2 invoice
    posting_date      : Date;
    fiscal_year       : String(4);
    document_number   : String(10);
    currency_document : String(5);
    value_document    : String;
    currency_local    : String(5);
    value_local       : String;
    value_eur         : String; // in EUR only: at the line's rate of the key date; null when it has none
  }
  type History {
    state          : String; // READY, WAITING or NO_ROWS (the line has no receipt or invoice)
    version        : Integer;
    detail_version : Integer;
    published_at   : Timestamp;
    total_rows     : Integer; // of both types
    filtered_rows  : Integer; // of the type asked for
    fiscal_years   : many String(4); // the load's year, and any other year among this line's records
    rate_type      : String(4); // in EUR only
    rows           : many HistoryRow; // one page, by posting date
    next_marker    : String;
  }

  // `currency_view` EUR gives the company's category in EUR, whatever `basis` and `currency` say; `expected_rate_type`
  // is the type on screen, another one is 409.
  // The values a person types have no length here: the handler checks them, so that no refusal repeats one.
  action explore(companies : String, company_code : String(4), basis : String(8), currency : String(3),
    category : String(24), expected_version : Integer, expected_detail_version : Integer,
    bucket : String, purchasing_group : String, supplier_code : String, date_from : Date, date_to : Date,
    open_min : String, open_max : String, search : String, sort : String, top : Integer,
    marker : String,
    currency_view : String, expected_rate_type : String) returns Explore;

  action document(companies : String, company_code : String(4), basis : String(8), currency : String(3),
    category : String(24), expected_version : Integer, expected_detail_version : Integer,
    document_key : String, line_key : String,
    currency_view : String, expected_rate_type : String) returns Document;

  action history(companies : String, company_code : String(4), basis : String(8), currency : String(3),
    category : String(24), expected_version : Integer, expected_detail_version : Integer,
    document_key : String, line_key : String, type : String, top : Integer, marker : String,
    currency_view : String, expected_rate_type : String) returns History;
}
