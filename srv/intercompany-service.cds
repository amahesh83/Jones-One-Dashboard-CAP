// The intercompany report (docs/measures/intercompany.md). Actions, so that nothing a person asks for stays in the
// address. An action gets none of the checks the measure services share on READ: the handler makes each one itself.
// A person who holds one of the two companies sees that company's book only.
@path    : 'intercompany'
@requires: 'DASH_Viewer'
@impl    : './intercompany-service.ts'
service IntercompanyService {
  // Amounts are exact decimal text in the currency's own places. An empty value is one that is not known or not
  // shown; it is never zero.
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
  }
  type Count {
    name  : String(32);
    lines : Integer;
  }
  // A WAITING answer carries the state and the version only: the stored totals do not agree with the lines.
  type Overview {
    state                : String(8); // READY or WAITING
    version              : Integer;
    published_at         : Timestamp;
    account_list_changed : Boolean;   // the list was changed since this report was built
    account_groups_set   : Boolean;   // false: no account group was used as a sign of a group company
    companies            : many String(4);
    totals               : many Total;
    pairs                : many PairRow;
    points               : many Count;
  }
  type Pair {
    state        : String(8);
    version      : Integer;
    published_at : Timestamp;
    pairs        : many PairRow;      // each currency and state
    blocks       : many Block;        // the person's books, document currency
    matches      : many Count;        // bought and sold lines by how the partner document was found
    held_back    : many Count;        // lines in no figure above: ON_ACCOUNT and SPECIAL_GL
  }

  action overview(companies : String, expected_version : Integer) returns Overview;
  action pair(seller : String(4), buyer : String(4), expected_version : Integer) returns Pair;
}
