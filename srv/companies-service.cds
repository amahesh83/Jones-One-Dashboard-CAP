// The companies the caller may choose from, for the picker of every page. Any signed-in viewer may ask;
// the answer is only the caller's own companies, and names only for roles that may see names.
@path    : 'companies'
@requires: 'DASH_Viewer'
@impl    : './companies-service.ts'
service CompaniesService {
  type Company {
    code : String(4);
    name : String;
  }
  function myCompanies() returns many Company;
}