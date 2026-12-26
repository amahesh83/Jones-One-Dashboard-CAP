// The intercompany report (docs/measures/intercompany.md). Actions, so that nothing a person asks for stays in the
// address. An action gets none of the checks the measure services share on READ: the handler makes each one itself.
// A person who holds one of the two companies sees that company's book only.
using { EurNotConverted, EurUsedType } from './eur-types';

@path    : 'intercompany'
@requires: 'DASH_Viewer'
@impl    : './intercompany-service.ts'
service IntercompanyService {
  // Amounts are exact decimal text in the currency's own places. An empty value is one that is not known or not
  // shown; it is never zero.
  // Group currency EUR, only when asked for: the converted part of a figure, a total only when `state` is `ready`.
  type EurPart {
    state              : String(10);  // ready, incomplete or none
    total              : String;
    lines              : Integer;
    lines_without_rate : Integer;
    not_converted      : many EurNotConverted;
  }
  type EurHead {
    rate_type          : String(4);
    eur_status         : String(10);  // of the whole version: ready or incomplete
    date_rule          : String;
    posting_date_lines : Integer;
    oldest_rate        : Date;
    used_types         : many EurUsedType;
    from_eur           : many String(3);
  }
  type PairEur {
    name : String(20);                // the column of the pair row
    eur  : EurPart;
  }
  // Over every document currency, so there is none to name.
  type EurTotal {
    state  : String(16);
    figure : String(12);
    nature : String(16);
    reason : String(20);
    eur    : EurPart;
  }

  type PairRow {
    seller           : String(4);
    buyer            : String(4);
    currency         : String(3);    // document currency
    state            : String(16);   // CONFIRMED or TO_BE_CONFIRMED
    access           : String(6);    // BOTH, or SELLER or BUYER: whose book alone the person may see
    compared         : Boolean;      // false: the books shown hold no invoice that is compared (payments or a loan only, say)
    bought           : String;       // goods and services, in the buyer's book
    sold             : String;       // goods and services, in the seller's book
    difference       : String;       // bought less sold; only with both books
    outcome          : String(16);   // only with both books
    outcome_reason   : String(16);
    paid             : String;       // in the buyer's book
    not_known_bought : String;
    not_known_sold   : String;
    migration_bought : String;
    migration_sold   : String;
    migration_count  : Integer;
    other_state      : Boolean;
    eur              : many PairEur;
    eur_difference   : String;           // bought less sold in EUR; only when both are complete
  }
  // Booked invoices of the person's companies in company currency, by what they are.
  type Total {
    currency : String(3);
    state    : String(16);
    figure   : String(12);           // BOUGHT or SOLD
    nature   : String(16);           // ALL: every nature of this currency, state and figure
    reason   : String(20);           // why a nature is not known
    amount   : String;
    lines    : Integer;
  }
  type Block {
    currency  : String(3);
    state     : String(16);
    figure    : String(12);
    nature    : String(16);
    direction : String(20);          // of a dividend or a loan
    reason    : String(20);
    amount    : String;
    lines     : Integer;
    eur       : EurPart;
  }
  type Count {
    name  : String(32);
    lines : Integer;
  }
  type Amount {
    currency : String(3);
    amount   : String;
    lines    : Integer;
  }
  // A WAITING answer carries the state and the version only: the stored totals do not agree with the lines.
  type Overview {
    state                : String(8); // READY or WAITING
    version              : Integer;
    published_at         : Timestamp;
    account_list_changed : Boolean;   // the list was changed since this report was built
    partner_list_changed : Boolean;   // the group partner list was changed since this report was built
    // The document types of migration entries: the list this report was built with (empty: none; null: not
    // recorded), and whether the setting was changed since.
    migration_list_version : String(16);
    migration_list_changed : Boolean;
    outside              : many Amount; // invoices the partner list takes out, company currency
    account_groups_set   : Boolean;   // false: no account group was used as a sign of a group company
    companies            : many String(4);
    totals               : many Total;
    pairs                : many PairRow;
    points               : many Count;
    group_eur            : EurHead;
    eur_totals           : many EurTotal;
    outside_eur          : EurPart;           // what `outside` adds up to in EUR
  }
  type Pair {
    state        : String(8);
    version      : Integer;
    published_at : Timestamp;
    pairs        : many PairRow;      // each currency and state
    blocks       : many Block;        // the person's books, document currency
    matches      : many Count;        // bought and sold lines by how the partner document was found
    held_back    : many Block;        // lines in no figure above, by currency and state: ON_ACCOUNT and SPECIAL_GL
    group_eur    : EurHead;
  }

  // The part of a line's amount booked on an account, or on the accounts of its order.
  type AccountPart {
    kind         : String(16);
    account      : String(255);
    amount       : String;
    local_amount : String;
  }
  // One line of one company's book. The match label and the cross-company number are sent only with both books; the
  // texts, which can hold a name, only to the roles that may see names.
  type LineRow {
    line_no              : Integer;   // of this version; asks for the document
    company_code         : String(4);
    document_number      : String(10);
    fiscal_year          : String(4);
    item                 : String(3);
    posting_date         : Date;
    month                : String(7);
    document_type        : String(2);
    route                : String(20);
    figure               : String(12);
    nature               : String(16);
    nature_from          : String(16);
    nature_reason        : String(20);
    nature_direction     : String(20);
    nature_proposed      : Boolean;
    currency             : String(3);
    amount               : String;
    local_currency       : String(3);
    local_amount         : String;
    eur_date             : Date;
    eur_date_source      : String(12);
    order_number         : String(10);
    reference_text       : String(16); // absent without the names roles; null: not copied in this load
    header_text          : String(25); // as reference_text
    cross_company_number : String(16);
    clearing_document    : String(10);
    match_label          : String(24);
    accounts             : many AccountPart;  // in document and company currency only
    // Only with EUR. No amount means no rate; `missing_reason` says why.
    amount_eur           : String;
    missing_reason       : String(20);
    rate                 : Decimal(9, 5);
    rate_valid_from      : Date;
    rate_type_used       : String(4);
    rate_direction       : String(8);
    rate_factor_from     : Decimal(9, 0);
    rate_factor_to       : Decimal(9, 0);
  }
  // `total` is of every line of the figure, not only this page.
  type Lines {
    state        : String(8);
    version      : Integer;
    published_at : Timestamp;
    total        : String;
    total_lines  : Integer;
    rows         : many LineRow;
    next_marker  : String;            // empty on the last page
    group_eur    : EurHead;
    eur          : EurPart;           // of every line of the figure
  }
  type Document {
    state         : String(8);
    version       : Integer;
    published_at  : Timestamp;
    partner_book  : Boolean;          // false: you do not have access to the other company
    lines         : many LineRow;     // every intercompany line of this document
    chain         : many LineRow;     // other lines of the same order, in your books
    partner_lines : many LineRow;     // the partner's side of the same link
    group_eur     : EurHead;
  }

  // `currency_view` is `EUR` or empty, and `expected_rate_type` the type a page shows.
  action overview(companies : String, expected_version : Integer, currency_view : String, expected_rate_type : String) returns Overview;
  action pair(seller : String, buyer : String, expected_version : Integer, currency_view : String, expected_rate_type : String) returns Pair;

  // The values a person types have no length here: the handler checks them, so that no refusal repeats one.
  // `reason` and `direction` narrow a nature to one row of a pair's blocks; empty means the lines that have none.
  action lines(seller : String, buyer : String, currency : String, state : String, figure : String, nature : String,
    reason : String, direction : String, expected_version : Integer, top : Integer, marker : String,
    currency_view : String, expected_rate_type : String) returns Lines;

  action document(seller : String, buyer : String, currency : String, state : String, figure : String, nature : String,
    reason : String, direction : String, line_no : Integer, expected_version : Integer,
    currency_view : String, expected_rate_type : String) returns Document;

  // The pair table of the overview as a file (CSV or Excel). A function, as every export is: it names no document.
  function exportPairs(companies : String, format : String, expected_version : Integer, currency_view : String,
    expected_rate_type : String) returns @Core.MediaType: 'application/octet-stream' LargeBinary;
}
