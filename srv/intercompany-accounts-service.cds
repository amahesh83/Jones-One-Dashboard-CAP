// The account list of the intercompany report. Admins only. A report reads the list when it is built. One already
// published on a load is not rebuilt (the rebuild rule), so a change then acts at the next load. Every change is audited.
@path    : 'intercompany-accounts'
@requires: 'DASH_Admin'
@cds.server.body_parser.limit: '1mb' // a whole list is sent at once
@impl    : './intercompany-accounts-service.ts'
service IntercompanyAccountsService {
  type Account {
    chart      : String(4);
    account    : String(10);
    nature     : String(16);
    direction  : String(10);
    state      : String(10);
    changed_by : String(255);
    changed_at : Timestamp;
  }
  type Replaced {
    added   : Integer;
    changed : Integer;
    removed : Integer;
    version : String(16);
  }

  function list() returns many Account;

  // Replaces the whole list with a CSV file: chart,account,nature,direction,state. Every line must be right, or
  // nothing changes.
  action upload(csv : LargeString) returns Replaced;
}
