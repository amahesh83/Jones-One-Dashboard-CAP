namespace jod.core;

// The intercompany report of one load (docs/measures/intercompany.md). Amounts keep their sign and their currency;
// nothing is added across currencies. A EUR column is null where SAP holds no rate for the line.
@jod.measure: 'intercompany'
entity IntercompanyLines {
  key load_id              : String(36);
  key line_no              : Integer;
      company_code         : String(4) not null;
      document_number      : String(10) not null;
      fiscal_year          : String(4) not null;
      item                 : String(3) not null;
      partner_company      : String(4); // empty: no single company is known
      partner_number       : String(10) not null;
      side                 : String(8) not null;
      state                : String(16) not null;
      figure               : String(12) not null;
      nature               : String(16) not null;
      nature_from          : String(16);
      nature_reason        : String(20);
      nature_direction     : String(20);
      nature_proposed      : Boolean not null;
      document_type        : String(2);
      route                : String(20) not null;
      currency_code        : String(3) not null;
      amount               : Decimal(28, 6) not null;
      local_currency       : String(3) not null;
      local_amount         : Decimal(28, 6) not null;
      month                : String(7) not null;
      event_document       : String(10) not null;
      posting_date         : String(10) not null;
      rate_date            : String(10);
      order_number         : String(10);
      reference_text       : String(16); // null: not copied
      cross_company_number : String(16);
      header_text          : String(25);
      clearing_document    : String(10);
      match_label          : String(24); // the link rule, or why no partner document; null outside a pair
      link_no              : Integer;
      eur_eurx             : Decimal(28, 6);
      eur_m                : Decimal(28, 6);
      eur_p                : Decimal(28, 6);
      eur_date             : Date;
      eur_date_source      : String(12);
      // Why a rate type has no amount, as in every report with EUR.
      eur_eurx_reason      : String(20);
      eur_m_reason         : String(20);
      eur_p_reason         : String(20);
}

entity IntercompanyAccounts {
  key load_id      : String(36);
  key line_no      : Integer;
  key part_no      : Integer;
      kind         : String(16) not null;
      account      : String(255); // several when the accounts are those of an order
      amount       : Decimal(28, 6) not null;
      local_amount : Decimal(28, 6) not null;
}

// One row for each link between documents; `difference` is Bought less Sold, null across two currencies.
entity IntercompanyLinks {
  key load_id    : String(36);
  key link_no    : Integer;
      link_rule  : String(24) not null;
      difference : Decimal(28, 6);
}

entity IntercompanyPairs {
  key load_id          : String(36);
  key seller           : String(4);
  key buyer            : String(4);
  key currency_code    : String(3);
  key state            : String(16);
      bought           : Decimal(28, 6);
      sold             : Decimal(28, 6);
      not_known_bought : Decimal(28, 6);
      not_known_sold   : Decimal(28, 6);
      migration_bought : Decimal(28, 6);
      migration_sold   : Decimal(28, 6);
      migration_count  : Integer not null;
      paid             : Decimal(28, 6);
      difference       : Decimal(28, 6);
      outcome          : String(16) not null;
      outcome_reason   : String(16);
      other_state      : Boolean not null;
}

entity IntercompanyPoints {
  key load_id : String(36);
  key seq     : Integer;
      code    : String(32) not null;
      line_no : Integer;     // null: the point is about an account
      chart   : String(4);
      account : String(10);
      side           : String(8);  // with partner_number: the point is about a partner
      partner_number : String(10);
}

// Which supplier and customer numbers are group companies, and on what evidence.
entity IntercompanyPartners {
  key load_id         : String(36);
  key side            : String(8);
  key partner_number  : String(10);
      partner_company : String(4); // empty: no single company is known
      state           : String(16) not null;
      evidence        : String(255);
}

// Vendor and customer items of a group company that are in no figure, and why.
entity IntercompanyExcluded {
  key load_id         : String(36);
  key company_code    : String(4);
  key document_number : String(10);
  key fiscal_year     : String(4);
  key item            : String(3);
      reason          : String(20) not null;
      // Only for OUTSIDE_BY_LIST: the invoice amount taken out, in company currency, in document currency, and in EUR
      // from the latter, as for the lines of the report.
      currency_code     : String(3);
      amount            : Decimal(28, 6);
      document_currency : String(3);
      document_amount   : Decimal(28, 6);
      eur_eurx          : Decimal(28, 6);
      eur_m             : Decimal(28, 6);
      eur_p             : Decimal(28, 6);
      eur_date          : Date;
      eur_date_source   : String(12);
      eur_eurx_reason   : String(20);
      eur_m_reason      : String(20);
      eur_p_reason      : String(20);
}

// One row for each built load: the versions of the lists it read (empty: no list).
entity IntercompanyBuilds {
  key load_id              : String(36);
      account_list_version : String(16);
      partner_list_version : String(16);
      // The document types of migration entries. Empty: the list held none; null: built before this was recorded.
      migration_list_version : String(16);
      account_groups_set   : Boolean; // false: no account group was set as a sign of a group company
      built_at             : Timestamp not null;
}
