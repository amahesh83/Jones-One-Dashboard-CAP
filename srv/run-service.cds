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

  // One measure and its plain-English explanation for the run panel's "What it does" column.
  type MeasureNote {
    measure : String(20);
    note    : String(500);
  }

  // Only while a run is going. Percent and time left are estimates; `basis` says what they are measured against.
  type Progress {
    phase       : String(8);    // loading | building
    percent     : Integer;      // load phase only
    eta_seconds : Integer;
    basis       : String(13);   // previous-load | tables
    rows_loaded : Integer;
    tables_done : Integer;
    tables_total: Integer;
    last_table  : String(30);
    last_slice  : String(100);
    last_at     : Timestamp;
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
    progress     : Progress;
    measures     : many MeasureResult;
    planned_measures : many String(20); // every measure this run plans to build, in JOBS order
    measure_notes    : many MeasureNote; // what each measure does, in plain English
  }

  // Starts a run and returns at once. 409 RunInProgress while another run holds the lock.
  // With resume = true, an unfinished load of the same year, client and source (cut off less than 24 hours ago) is carried on:
  // the tables it finished are kept and the rest are redone. Without it, or when there is none, a new load starts.
  // With rebuild = true no data is read from the source: the newest complete load of the same year, client and source is built
  // and published again (for a measure that failed or was refused). measures = comma separated names limits what is built.
  action runNow(resume : Boolean, canary : String(4), rebuild : Boolean, measures : String(200)) returns String(36);

  // The 20 newest runs, newest first.
  function runs() returns many RunRow;
}
