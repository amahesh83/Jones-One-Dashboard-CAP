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
  // The caller's dashboard roles (full DASH_* names, in hierarchy order), for the UI admin gate.
  type MyAccess {
    roles : many String;
  }
  function myCompanies() returns many Company;
  function myAccess() returns MyAccess;
}