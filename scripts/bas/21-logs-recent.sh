#!/usr/bin/env bash
# JOD-MENU: Debug | Recent app log snapshot (historical unless scoped by task id)
# JOD-ARGS: task or run id to scope to (empty = unscoped historical snapshot)
# The cf --recent log is short and can mix several runs/tasks, so unscoped it is labelled HISTORICAL and
# is never a verdict on the current run. With an id, only lines carrying that id are shown. Either way the
# snapshot is saved first into a fresh per-attempt log; for a run in progress use 22-logs-start.sh BEFORE it.
set -uo pipefail
. "$(dirname "${BASH_SOURCE[0]}")/common.sh"
require_cf
begin_attempt logs-recent "cf logs --recent snapshot" "21-logs-recent.sh"
tmp="$(mktemp)"; scoped_tmp="$(mktemp)"
cf logs "$JOD_SRV_APP" --recent > "$tmp" 2>&1; call_status=$?
{ echo "--- recent log snapshot (input to this attempt) ---"; cat "$tmp"; } >> "$JOD_ATTEMPT_LOG"
if [ "$call_status" -ne 0 ]; then
  final_summary FAILED "cf logs" "cf logs exited $call_status." "not applicable (read-only)" "Run 20-status.sh and check cf login (01-cf-login.sh)."
  rm -f "$tmp" "$scoped_tmp"; exit "$call_status"
fi
scope="${1:-}"
if [ -n "$scope" ]; then
  grep -F "$scope" "$tmp" > "$scoped_tmp" || true
  if [ -s "$scoped_tmp" ]; then
    say "Scoped to $scope (only lines carrying this id; all other lines excluded as historical/other runs)"
    cat "$scoped_tmp"
    { echo "--- scoped lines for $scope (this attempt) ---"; cat "$scoped_tmp"; } >> "$JOD_ATTEMPT_LOG"
    final_summary SCOPED none "only lines for $scope are shown above." "not applicable (read-only)" "For the task verdict by id: bash scripts/bas/27-task-status.sh $scope"
    rm -f "$tmp" "$scoped_tmp"; exit 0
  fi
  final_summary MISSING-RESULT scoped-log "no lines for $scope in the recent snapshot. Other lines in that snapshot belong to other runs/tasks and are excluded." "not applicable (read-only)" "Check the id with 20-status.sh, or start the log stream (22-logs-start.sh) before the run."
  rm -f "$tmp" "$scoped_tmp"; exit 1
fi
say "HISTORICAL/UNSCOPED SNAPSHOT: the recent log may mix several runs and tasks. Do not treat anything below as the current run's verdict."
cat "$tmp"
final_summary HISTORICAL none "unscoped recent snapshot, saved to this attempt's log." "not applicable (read-only)" "Scope by task id (21-logs-recent.sh <id>), or stream the log before a run with 22-logs-start.sh and read that one file with 23-find-errors.sh."
rm -f "$tmp" "$scoped_tmp"
