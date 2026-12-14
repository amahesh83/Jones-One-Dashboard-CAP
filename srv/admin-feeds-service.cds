// The data-feeds catalogue, server part (plan step 7.9): which SAP tables the app has loaded, from which loads,
// how many rows, and when. For the technical and admin roles. It shows counts and times only, never row content.
// Whether a table is allowed, planned or verified is an owner decision and is not guessed here: only what the
// load tables actually hold is reported.
@path    : 'feeds'
@requires: 'DASH_Technical'
@impl    : './admin-feeds-service.ts'
service FeedsService {
  type Feed {
    table             : String(30);   // the table as the app stores it, e.g. EKKO
    sap_name          : String(30);   // the SAP name, e.g. /SAPPCE/TDPC01
    status            : String(14);   // loaded, synthetic only, or not loaded
    loads             : Integer;      // loads that hold at least one row of it
    last_load_id      : String(36);
    last_source       : String(20);
    last_loaded_at    : Timestamp;
    rows_in_last_load : Integer;
    last_good_at      : Timestamp;    // newest load with this table that also gave a checked (control totals matched) version
  }

  // One row per table the app can hold, by name.
  function feeds() returns many Feed;

  // The "table not loaded" answer for one table. 404 for a name the app does not hold at all.
  function feed(table : String(30)) returns Feed;
}
