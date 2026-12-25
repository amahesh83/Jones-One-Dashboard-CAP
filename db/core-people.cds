namespace jod.core;

// Only projections of the creator ledger are stored; creator and document keys stay in memory.
entity PeopleGroups {
  key load_id          : String(36);
  key company_code     : String(4);
  key document_kind    : String(2);
  key currency_code    : String(3);
  key classification   : String(12);
      amount_text      : String(2048) not null;
      documents        : Integer not null;
      basis            : String(8) not null;
      label            : String(256) not null;
      ruleset          : String(40) not null;
}

// Creator-level groups, written only when the admin enables People creator display.
entity PeopleCreatorGroups {
  key load_id          : String(36);
  key company_code     : String(4);
  key document_kind    : String(2);
  key currency_code    : String(3);
  key classification   : String(12);
  key creator_id       : String(12);
      amount_text      : String(2048) not null;
      documents        : Integer not null;
      basis            : String(8) not null;
      label            : String(256) not null;
      ruleset          : String(40) not null;
}

// The display name of each listed creator, read from SAP's user list by user ID. Nothing else about a person is kept.
entity PeopleCreatorNames {
  key load_id      : String(36);
  key creator_id   : String(12);
      creator_name : String(80) not null;
}

// The e-mail address of each listed creator, read from SAP's user master by user ID. Apart from the names, so that no
// report shows it by accident; no screen reads it yet.
entity PeopleCreatorEmails {
  key load_id    : String(36);
  key creator_id : String(12);
      email      : String(241) not null;
}

entity PeopleCoverage {
  key load_id                 : String(36);
  key company_code            : String(4);
      date_from                : Date not null;
      date_to                  : Date not null;
      state                    : String(12) not null;
      documents                : Integer not null;
      unclassified_documents   : Integer;
      // Orders of the source left out because they have no currency (docs/blank-source-values.md, D4).
      unvalued_documents       : Integer;
      reason                   : String(120) not null;
      ruleset                  : String(40) not null;
}

// Group currency EUR (decision 37): one row for each order line behind the totals, with no order and no person on it.
entity PeopleEurLines {
  key load_id           : String(36);
  key line_no           : Integer;
      company_code      : String(4) not null;
      classification    : String(12) not null;
      amount_local      : Decimal(28, 6) not null;
      currency_local    : String(3) not null;
      amount_document   : Decimal(28, 6) not null;
      currency_document : String(3) not null;
      eur_eurx          : Decimal(28, 6);
      eur_m             : Decimal(28, 6);
      eur_p             : Decimal(28, 6);
      eur_eurx_reason   : String(20);
      eur_m_reason      : String(20);
      eur_p_reason      : String(20);
      eur_original      : Decimal(28, 6);
      eur_original_currency : String(3);
      eur_date          : Date;
      eur_date_source   : String(12);
}

// The class totals in EUR, once for each rate type; `amount` is the converted part, null when no line has a rate.
entity PeopleGroupsEur {
  key load_id            : String(36);
  key company_code       : String(4);
  key document_kind      : String(2);
  key classification     : String(12);
  key rate_type          : String(4);
      amount             : Decimal(28, 6);
      documents          : Integer not null;
      lines              : Integer not null;
      lines_without_rate : Integer not null;
      basis              : String(8) not null;
      label              : String(256) not null;
      ruleset            : String(40) not null;
}

// The same by creator, written only while creator display is on.
entity PeopleCreatorGroupsEur {
  key load_id            : String(36);
  key company_code       : String(4);
  key document_kind      : String(2);
  key classification     : String(12);
  key creator_id         : String(12);
  key rate_type          : String(4);
      amount             : Decimal(28, 6);
      documents          : Integer not null;
      lines              : Integer not null;
      lines_without_rate : Integer not null;
      basis              : String(8) not null;
      label              : String(256) not null;
      ruleset            : String(40) not null;
}
