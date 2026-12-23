// Snapshots and rollback (plan step 7.5, server part). Admins only. Nothing is ever deleted: a rollback moves the
// live pointer one step back to the version that was live before, and every rollback is audited. It can be repeated;
// how many steps back are offered is the setting `snapshots.rollback_steps` (default 2). republishMeasure undoes a
// rollback (AUD-28), also audited, until another version is published.
@path    : 'snapshots'
@requires: 'DASH_Admin'
@impl    : './admin-snapshots-service.ts'
service SnapshotsService {
  type Overview {
    measure          : String(20);
    live_version     : Integer;
    live_since       : Timestamp;
    previous_version : Integer;    // the next step back, empty when there is nothing to go back to
    rollback_targets : many Integer; // every version an admin can reach by going back, nearest first
    can_roll_back    : Boolean;
    republish_version : Integer;   // the version the last rollback left, empty when there is none to publish again
  }

  type Snapshot {
    measure       : String(20);
    version       : Integer;
    status        : String(7);      // checked (could go live) or failed (never can)
    problem       : String(500);    // names of the groups that differed, never amounts
    staged_at     : Timestamp;
    loaded_at     : Timestamp;      // the data-as-of time of the load behind it
    is_live       : Boolean;
    is_previous   : Boolean;        // the next step back
    is_rollback_target : Boolean;   // reachable by going back, within the rollback steps setting
  }

  // One row per measure that has ever been published.
  function overview() returns many Overview;

  // The 20 newest versions of one measure, newest first.
  function versions(measure : String(20)) returns many Snapshot;

  // Goes one step back only for the exact confirmed pair. A stale pair is refused with 409; nothing changes.
  action rollbackMeasure(measure : String(20), expected_live_version : Integer, expected_target_version : Integer);

  // Publishes again the version the last rollback left, for the exact confirmed pair only.
  action republishMeasure(measure : String(20), expected_live_version : Integer, expected_target_version : Integer);
}
