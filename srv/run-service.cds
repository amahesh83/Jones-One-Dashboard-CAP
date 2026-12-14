// "Run now" (plan step 7.4, minimal): an admin starts one load-build-stage-publish run. It runs in the background because
// a load takes tens of minutes; runs() shows progress and the result. One run at a time (409 while one is running).
// The year, client, source and totals come from deployment settings (`jod.load` in the environment), never from the caller.
@path    : 'run'
@requires: 'DASH_Admin'
@impl    : './run-service.ts'
service RunService {
  type MeasureResult {
    measure : String(20);
    status  : String(20);   // published | not-published | publish-refused | build-failed
    version : Integer;
    problem : String(500);
  }

  type RunRow {
    run_id       : String(36);
    started_at   : Timestamp;
    finished_at  : Timestamp;
    requested_by : String(100);
    year         : String(4);
    status       : String(9);   // running | published | partial | failed
    load_id      : String(36);
    problem      : String(500);
    measures     : many MeasureResult;
  }

  // Starts a run and returns at once. 409 RunInProgress while another run holds the lock.
  action runNow() returns String(36);

  // The 20 newest runs, newest first.
  function runs() returns many RunRow;
}
