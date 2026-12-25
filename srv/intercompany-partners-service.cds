// The group partner list of the intercompany report. Admins only. A report reads the list when it is built, inside the load
// run, and a published one is not rebuilt, so the list is uploaded before the load. Every change is audited.
@path    : 'intercompany-partner-list'
@requires: 'DASH_Admin'
@cds.server.body_parser.limit: '1mb' // a whole list is sent at once
@impl    : './intercompany-partners-service.ts'
service IntercompanyPartnerListService {
  type Partner {
    side       : String(8);
    number     : String(10);
    company    : String(4);
    state      : String(10);
    evidence   : String(255);
    changed_by : String(255);
    changed_at : Timestamp;
  }
  type Replaced {
    added   : Integer;
    changed : Integer;
    removed : Integer;
    version : String(16);
  }

  function list() returns many Partner;

  // Replaces the whole list with a CSV file: side,number,company,state and, if wanted, evidence. Every line must be
  // right, or nothing changes.
  action upload(csv : LargeString) returns Replaced;
}
