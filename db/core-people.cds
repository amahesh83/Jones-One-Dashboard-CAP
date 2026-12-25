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
