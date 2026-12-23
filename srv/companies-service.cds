// The companies the caller may choose from, for the picker of every page. Any signed-in viewer may ask;
// the answer is only the caller's own companies, and names only for roles that may see names.
@path    : 'companies'
@requires: 'DASH_Viewer'
@impl    : './companies-service.ts'
service CompaniesService {
  type Company {
    code     : String(4);
    name     : String;
    currency : String(3); // local ISO currency from the published load; null when unavailable
  }
  // The caller's dashboard roles (full DASH_* names, in hierarchy order), for the UI admin gate, the two keys the
  // screen files that person's saved preferences under, and the caller's own name for the profile circle. The keys
  // grant nothing and no route reads them.
  type MyAccess {
    roles        : many String;
    userKey      : String(32); // the same for the same signed-in person, null when there is no person
    workspaceKey : String;     // fixed: a deployment is one workspace
    givenName    : String;     // first name from the caller's sign-in; null when it gives none
    familyName   : String;     // last name, the same way
    displayName  : String;     // the two joined, first name first; null when both are null. The screen never stores these.
    signInName   : String;     // the caller's own e-mail address, or sign-in id; never stored by the screen either
    environment  : String;     // what this deployment calls itself (setting jod.environment); null: show nothing
  }
  function myCompanies() returns many Company;
  function myAccess() returns MyAccess;
}