// Record-level run diagnostics (F8, docs/blank-source-values.md §10 items 3-5, §12 D5/D6): the plain
// sentence, fix and first records for a failed or partial measure, the complete exception report per
// load and measure, and the audited run-log download. The service role is only the sign-in floor
// (DASH_Viewer, so anonymous is 401): who may actually see document-level detail is the runtime D5
// setting `diagnostics.record_detail_roles`, checked on every handler in srv/admin-diagnostics.ts
// before any record is read, and every record query is filtered to the caller's companies on the
// server. Hiding the panel in the screen is cosmetic only.
@path    : 'diagnostics'
@requires: 'DASH_Viewer'
@impl    : './admin-diagnostics.ts'
service DiagnosticsService {
  type ProblemRecord {
    run_id            : String(36);
    seq               : Integer;
    measure           : String(32);
    code              : String(50);
    outcome           : String(6);    // STOP | LIST | BUCKET
    company_code      : String(4);
    table_name        : String(30);
    document          : String(40);
    item              : String(20);
    field             : String(30);
    value             : String(500);
    amount_document   : String(64);   // exact decimal text, when known
    currency_document : String(3);
    count             : Integer;
  }

  type ProblemGroup {
    code    : String(50);
    plain   : String(500);
    fix     : String(500);
    owner   : String(30);
    outcome : String(6);
    count   : Integer;                // rows this code stands for (sum of the records' counts)
    records : many ProblemRecord;     // first 20 records of the group
  }

  type MeasureProblems {
    run_id  : String(36);
    measure : String(32);
    total   : Integer;
    groups  : many ProblemGroup;
    records : many ProblemRecord;     // first 20 records of the run and measure
  }

  type MeasureDiagnostic {
    measure : String(32);
    status  : String(20);
    problem : String(500);
    total   : Integer;
    groups  : many ProblemGroup;      // counts only here: records stay empty, see measureProblems
  }

  // The newest run and, per measure, its problem groups. `companies` is optional: omitted means
  // every company the caller holds; given, it is 'all' or explicit codes inside that held set.
  type RunDiagnostics {
    run_id       : String(36);
    load_id      : String(36);
    status       : String(9);
    started_at   : Timestamp;
    finished_at  : Timestamp;
    measures     : many MeasureDiagnostic;
  }

  function diagnosticsSummary(companies : String) returns RunDiagnostics;

  // Catalogue plain/fix/owner, the true total and the first 20 records for one run and measure.
  function measureProblems(run_id : String(36), measure : String(32), companies : String) returns MeasureProblems;

  type ExceptionRow {
    run_id            : String(36);
    seq               : Integer;
    measure           : String(32);
    code              : String(50);
    reason            : String(500);  // the catalogue plain sentence for the code
    outcome           : String(6);    // LIST | BUCKET
    company_code      : String(4);
    table_name        : String(30);
    document          : String(40);
    item              : String(20);
    field             : String(30);
    value             : String(500);
    count             : Integer;
    amount_document   : String(64);
    currency_document : String(3);
  }

  type DataNote {
    measure           : String(32);
    company_code      : String(4);
    table_name        : String(30);
    field_name        : String(30);
    reason            : String(50);   // catalogue code
    plain             : String(500);
    outcome           : String(6);
    currency_document : String(3);
    items             : Integer;
    amount_document   : String(64);
  }

  // Every LIST/BUCKET row of the latest run per measure on the load, exactly once (row identity is
  // run_id + seq), reconciled against the load's DataNotes counts. `measure` omitted means all.
  type ExceptionReport {
    load_id     : String(36);
    measure     : String(32);
    run_ids     : many String;        // the latest run chosen per measure, in measure order
    total_rows  : Integer;
    total_items : Integer;
    rows        : many ExceptionRow;
    notes       : many DataNote;
  }

  function exceptionReport(load_id : String(36), measure : String(32), companies : String) returns ExceptionReport;

  // Complete CSV of the exception report (no row cap, unlike the 5,000-row measure exports).
  // Audited (action 'export') before a byte leaves; if the audit write fails, no file is sent.
  function exceptionReportCsv(load_id : String(36), measure : String(32), companies : String)
    returns @Core.MediaType: 'application/octet-stream' LargeBinary;

  // One CSV per run with a section per table: Runs, RunMeasures, LoadLog, LoadProgress,
  // RunProblems, DataNotes. Same D5 gate, company scope and audit-before-file rule.
  function runLogCsv(run_id : String(36), companies : String)
    returns @Core.MediaType: 'application/octet-stream' LargeBinary;
}
