// One row per table per load: the timing log the owner asked for (14 Dec 2026, rule 6) and the count check.
// A failed load never gets a `jod.raw.Loads` row, so nothing can build or stage on it; its log rows stay as evidence.
namespace jod.load;

entity LoadLog {
  key load_id     : String(36);
  key table_name  : String(30);
      started_at  : Timestamp not null;
      finished_at : Timestamp not null;
      seconds     : Decimal(9, 1);
      slices      : Integer;
      retries     : Integer;
      source_rows : Integer;   // what the source said for the same filter, summed over slices
      loaded_rows : Integer;   // what RAW holds after the table is done (after trimming)
      trimmed_rows: Integer;   // fetched because a slice was wider than the key set, then removed
      status      : String(8) not null;   // ok | failed
      note        : String(500);
      complete    : Boolean;   // true once every plan of the table has finished: a resumed load keeps such tables and redoes the others
}

// One row per load attempt, written before the first RAW write. It is what a resume is checked against (same year, client, source
// and plan) and what keeps a cut-off load from being cleaned up as an orphan while it can still be resumed (24 hours).
entity LoadHeader {
  key load_id   : String(36);
      year      : String(4) not null;
      client    : String(3) not null;
      source    : String(20) not null;
      plan      : String(16) not null;   // short hash of the table order of the plan
      started_at: Timestamp not null;
      state     : String(9) not null;    // loading | complete | discarded
}

// One row per finished slice, written as the load goes (the per-table LoadLog row says only that a table is done).
// A killed run leaves these behind, so the last row says where it stopped; a running one shows its progress from them.
entity LoadProgress {
  key load_id     : String(36);
  key seq         : Integer;
      table_name  : String(30) not null;
      slice_label : String(100);
      loaded_rows : Integer;   // rows this slice added to RAW (after trimming)
      seconds     : Decimal(9, 1);
      rss_mb      : Integer;   // memory of the process (resident set, MB) when the slice finished
      finished_at : Timestamp not null;
}

// One row per "run now" (load, build, stage, publish). Admin-started; one at a time (RunLock).
entity Runs {
  key run_id       : String(36);
      started_at   : Timestamp not null;
      finished_at  : Timestamp;
      requested_by : String(100) not null;
      year         : String(4) not null;
      status       : String(9) not null;   // queued | running | published | partial | failed | canary (load of one company, nothing built)
      heartbeat_at : Timestamp;            // beaten about every minute by the process running it; the lock is stale when this is 5 minutes old (load/lock.ts)
      resume       : Boolean;              // asked for a resume (kept on a queued run until a task claims it)
      resumed_from : String(36);           // the interrupted run whose load this run carried on (per-table resume)
      rebuild      : Boolean;              // asked to build again on the newest complete load, no new load (kept on a queued run until a task claims it)
      measures     : String(200);          // the measures asked for (comma separated); empty = every wired measure
      planned_measures : String(500);      // the effective measures this run will attempt (comma separated, JOBS order); empty = none (canary); null = not recorded (old row)
      owner        : String(100);          // the process that runs it (instance id): a crash handler only fails the runs of its own process
      loading_id   : String(36);           // set before the load writes anything: the RAW rows to remove if the app dies mid-load
      load_id      : String(36);           // set once the load is complete
      problem      : String(500);
}

// What happened to each measure in a run: published, not-published (staged, controls differ or missing) publish-refused (checked, but the publish step refused it) or build-failed.
entity RunMeasures {
  key run_id  : String(36);
  key measure : String(20);
      status  : String(20) not null;
      version : Integer;
      problem : String(500);
      seconds     : Decimal(9, 1);
      rss_mb      : Integer;   // memory of the process (resident set, MB) when the measure finished
      peak_rss_mb : Integer;   // highest resident set since the process started, MB
}

// Record-level run diagnostics (docs/blank-source-values.md §10 item 2, §11.1 #4, §12): one row per offending
// record, written in its own transaction after a build rolls back, so a failed build still leaves its records.
// Every record is stored (no cap here; a STOP offender-list cap is the caller's choice). Keyed by run_id plus a
// per-run sequence assigned by the writer, so a rebuild (a new run) never doubles the first run's rows.
entity RunProblems {
  key run_id            : String(36);
  key seq               : Integer;
      measure           : String(32);
      step              : String(10) not null;   // load | build | stage | publish
      code              : String(50) not null;   // catalogue code in srv/run-problems.ts
      outcome           : String(6) not null;    // STOP | LIST | BUCKET
      company_code      : String(4);
      table_name        : String(30);
      field_name        : String(30);
      document          : String(40);
      item              : String(20);
      value             : String(500);
      amount_document   : Decimal(28, 6);
      currency_document : String(3);
      count             : Integer;
      created_at        : Timestamp not null;
}

// One row at most: the primary key is the lock. Whether its holder is alive is `Runs.heartbeat_at` of the run behind it (a lock
// whose run has not beaten for five minutes belongs to a dead process and may be taken over, load/lock.ts). The beat is on the
// Runs row, not here, because the load's slice transactions touch this row (the fence) and would block a beat on it.
entity RunLock {
  key name         : String(10);
      run_id       : String(36) not null;
      since        : Timestamp not null;
      owner        : String(100);
}
