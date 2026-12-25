// CORE: canonical ledgers built from one RAW load. Screens never read RAW or CORE; they read MART.
namespace jod.core;

// One invoice posting line, signed and net of tax, in document and company currency.
entity InvoiceLines {
  key load_id          : String(36);
  key company_code     : String(4);
  key document_key     : String(40);
  key line_key         : String(60);
      posting_date      : Date not null;
      origin            : String(6) not null;
      event_kind        : String(11) not null;
      net_document      : Decimal(28, 6) not null;
      currency_document : String(3) not null;
      net_local         : Decimal(28, 6) not null;
      currency_local    : String(3) not null;
      reversal_document : String(40) not null;
      reversal_line     : String(60) not null;
      supplier_key      : String(10);
      // BKPF-BLART of the line's accounting document; empty where there is none (srv/migration-entries.ts).
      document_type     : String(2);
      // Group currency EUR (decision 37): empty when the load holds no rates. `eur_original` is the amount converted.
      eur_eurx              : Decimal(28, 6);
      eur_m                 : Decimal(28, 6);
      eur_p                 : Decimal(28, 6);
      eur_eurx_reason       : String(20);
      eur_m_reason          : String(20);
      eur_p_reason          : String(20);
      eur_original          : Decimal(28, 6);
      eur_original_currency : String(3);
      eur_date              : Date;
      eur_date_source       : String(12);
}

// PO lines a measure could not value, counted per company and reason (the PO ledger lists them; nothing leaves silently).
entity LedgerNotes {
  key load_id      : String(36);
  key measure      : String(30);
  key company_code : String(4);
  key reason       : String(200);
      items        : Integer not null;
}

// What a build left out (LIST) or counted under a "not set" group (BUCKET), counted per load, measure, company
// and reason (§5 S2, §12). The record-level rows are jod.load.RunProblems; these are their counts. Cleared by
// measure on a rebuild like LedgerNotes (load/rebuild.ts SHARED_CORE_TABLES).
entity DataNotes {
  key load_id           : String(36);
  key measure           : String(32);
  key company_code      : String(4);
  key table_name        : String(30);
  key field_name        : String(30);
  key reason            : String(50);   // catalogue code in srv/run-problems.ts
  key outcome           : String(6);    // LIST | BUCKET
  key currency_document : String(3);
      items             : Integer not null;
      amount_document   : Decimal(28, 6);
}

// What the build left out, or counted with a warning: always with a reason and a count.
entity InvoiceNotes {
  key load_id      : String(36);
  key company_code : String(4);
  key kind         : String(8); // excluded or flagged
  key reason       : String(200);
      items        : Integer not null;
}

// Group currency EUR (decision 37, docs/measures/group-currency.md): the rates a measure used on a load, for the line
// detail and the label, and what it could not convert. A missing amount is never zero; it is counted here.
entity EurRatesUsed {
  key load_id        : String(36);
  key measure        : String(32);
  key rate_type      : String(4);  // the chosen type
  key currency       : String(5);
  key rate_date      : Date;
      used_type      : String(4);  // another one where SAP points the pair to it
      direction      : String(8);  // wanted | opposite
      valid_from     : Date not null;
      rate           : Decimal(9, 5) not null;
      factor_from    : Decimal(9, 0) not null;
      factor_to      : Decimal(9, 0) not null;
      old            : Boolean not null;
      factors_differ : Boolean not null;
}

entity EurGaps {
  key load_id      : String(36);
  key measure      : String(32);
  key rate_type    : String(4);
  key company_code : String(4);
  key month        : String(7); // of the rate date
  key currency     : String(5);
  key reason       : String(20);
      first_rate   : Date;
      lines        : Integer not null;
      amount       : String(40) not null; // of the lines, in their own currency, as exact text
}
