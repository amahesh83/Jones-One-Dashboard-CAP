using { jod.access } from '../db/access';

// Who may use the app, as what and for which companies (plan step 7.1). Admins only. Accounts and passwords stay in
// the company's sign-in (Entra); this only sets what a signed-in person may do here. Every change is audited.
@path    : 'access-admin'
@requires: 'DASH_Admin'
@impl    : './access-admin-service.ts'
service AccessAdminService {
  // all_companies: true for a super admin (decision 29), who sees every company without a grant row. Not stored.
  @readonly entity Users     as projection on access.AppUsers { *, virtual null as all_companies : Boolean };
  @readonly entity Companies as projection on access.UserCompanies;

  // Adds a person or changes their role and whether they may sign in (left out: unchanged). Nobody changes their
  // own role or turns themselves off, and one enabled admin always remains. The admin role goes only to ids in the
  // deployment setting `jod.admins`; with none set, nobody can be made admin here.
  action setUser(user_id : String(255), role : String(10), enabled : Boolean);

  // Sets an existing person's companies, as far as the admin's own go: an admin lists only companies they have
  // themselves, and the person's other companies are neither shown to that admin nor changed.
  action setCompanies(user_id : String(255), companies : many String(4));
}
