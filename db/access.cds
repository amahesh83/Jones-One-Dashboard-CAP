namespace jod.access;

// The four roles (plan step 2.5, A69). Accounts and passwords stay in the company's sign-in (Entra); this table
// only says what each signed-in person may do here.
type Role : String(10) enum { viewer; analyst; technical; admin; }

// Who may use the app, and as what (plan step 2.4, A34). No row means no access. `enabled: false` stops access
// at once and keeps the row for the record. Admins manage it (plan step 7.1).
entity AppUsers {
  key user_id : String(255);
  role        : Role not null;
  enabled     : Boolean not null default true;
}

// Which company codes a user may see. Admins manage it (plan step 7.1); no row means no company.
entity UserCompanies {
  key user_id      : String(255);
  key company_code : String(4);
}
