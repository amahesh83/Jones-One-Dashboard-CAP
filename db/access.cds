namespace jod.access;

// Which company codes a user may see. Admins manage it (plan step 7.1); no row means no company.
entity UserCompanies {
  key user_id      : String(255);
  key company_code : String(4);
}
