// The account list of the intercompany report (docs/measures/intercompany.md, "Account list"): which G/L account of a
// chart means goods and services, a dividend, a loan, something else, or is only a clearing account. Admins replace
// it; the report reads it when it is built, so for a published report a change acts at the next load. The account
// numbers live here and never in the program or in Git.
namespace jod.settings;

entity IntercompanyAccountList {
  key chart      : String(4);
  key account    : String(10);
      nature     : String(16) not null; // GOODS_SERVICES, DIVIDEND, LOAN, OTHER or CLEARING
      direction  : String(10) not null; // PAYABLE or RECEIVABLE for a dividend or a loan, else empty
      state      : String(10) not null; // PROPOSED until Finance confirms it, then CONFIRMED
      changed_by : String(255) not null;
      changed_at : Timestamp not null;
}

// The group partner list ("Who is a group company"): supplier and customer numbers that are group companies, or are
// not, where SAP gives no sign or a misleading one. The numbers live here and never in the program or in Git.
entity IntercompanyPartnerList {
  key side       : String(8);   // SUPPLIER or CUSTOMER
  key number     : String(10);
      company    : String(4);   // empty: the company is not known
      state      : String(10) not null; // PROPOSED, CONFIRMED, or OUTSIDE: not a group company
      evidence   : String(255);
      changed_by : String(255) not null;
      changed_at : Timestamp not null;
}
