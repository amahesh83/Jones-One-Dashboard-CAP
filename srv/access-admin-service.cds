using { jod.access } from '../db/access';

// Who may use the app, as what and for which companies (plan step 7.1). Admins only. Accounts and passwords stay in
// the company's sign-in (Entra); this only sets what a signed-in person may do here. Every change is audited.
@path    : 'access-admin'
@requires: 'DASH_Admin'
@impl    : './access-admin-service.ts'
service AccessAdminService {
  @readonly entity Users     as projection on access.AppUsers;
  @readonly entity Companies as projection on access.UserCompanies;

  // Adds a person or changes their role and whether they may sign in (left out: unchanged). Nobody changes their
  // own role or turns themselves off, and one enabled admin always remains.
  action setUser(user_id : String(255), role : String(10), enabled : Boolean);

  // Replaces the whole company list of an existing person; an empty list means no company. An admin may list only
  // companies they have themselves.
  action setCompanies(user_id : String(255), companies : many String(4));
}
