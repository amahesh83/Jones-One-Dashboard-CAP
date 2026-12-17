#!/usr/bin/env bash
# JOD-MENU: Debug | Recent app log snapshot (historical unless scoped by task id/name)
# JOD-ARGS: task id, task name or run id to scope to (empty = unscoped historical snapshot)
# The cf --recent log is short and can mix several runs/tasks, so unscoped it is labelled HISTORICAL and
# is never a verdict on the current run. Scoping matches real CF v8 shapes: a NUMERIC task id is looked
# up by EXACT first-column match in `cf tasks` and then scoped by that row's task NAME
# (`[APP/TASK/<name>/0]` lines at/after the row start) - never by grepping the digit as a substring,
# which would also match timestamps and stale earlier-task lines. A task name scopes by the same prefix;
# any other id (an app run id inside JSON lines) scopes by exact literal text. Either way the snapshot
# is saved first into a fresh per-attempt log; for a run in progress use 22-logs-start.sh BEFORE it.
set -uo pipefail
. "$(dirname "${BASH_SOURCE[0]}")/common.sh"
require_cf
begin_attempt logs-recent "cf logs --recent snapshot" "21-logs-recent.sh"
tmp="$(mktemp)"; scoped_tmp="$(mktemp)"; tasks_tmp="$(mktemp)"
cf logs "$JOD_SRV_APP" --recent > "$tmp" 2>&1; call_status=$?
{ echo "--- recent log snapshot (input to this attempt) ---"; cat "$tmp"; } >> "$JOD_ATTEMPT_LOG"
if [ "$call_status" -ne 0 ]; then
  final_summary FAILED "cf logs" "cf logs exited $call_status." "not applicable (read-only)" "Run 20-status.sh and check cf login (01-cf-login.sh)."
  rm -f "$tmp" "$scoped_tmp" "$tasks_tmp"; exit "$call_status"
fi
scope="${1:-}"
show_scoped() { # label next-hint
  say "Scoped to $1 (only this task/run's lines; all other lines excluded as historical/other runs)"
  cat "$scoped_tmp"
  { echo "--- scoped lines for $1 (this attempt) ---"; cat "$scoped_tmp"; } >> "$JOD_ATTEMPT_LOG"
  final_summary SCOPED none "only lines for $1 are shown above." "not applicable (read-only)" "$2"
  rm -f "$tmp" "$scoped_tmp" "$tasks_tmp"; exit 0
}
missing_scoped() { # label detail next-hint
  final_summary MISSING-RESULT scoped-log "$1" "not applicable (read-only)" "$3"
  rm -f "$tmp" "$scoped_tmp" "$tasks_tmp"; exit 1
}
case "$scope" in
  '')
    say "HISTORICAL/UNSCOPED SNAPSHOT: the recent log may mix several runs and tasks. Do not treat anything below as the current run's verdict."
    cat "$tmp"
    final_summary HISTORICAL none "unscoped recent snapshot, saved to this attempt's log." "not applicable (read-only)" "Scope by task id (21-logs-recent.sh <id>), or stream the log before a run with 22-logs-start.sh and read that one file with 23-find-errors.sh."
    rm -f "$tmp" "$scoped_tmp" "$tasks_tmp"
    ;;
  *[!0-9]*)
    # Task name (exact [APP/TASK/<name>/0] prefix) or an app run id carried in JSON lines.
    filter_task_log_lines "$tmp" "$scope" "" > "$scoped_tmp" || true
    if [ -s "$scoped_tmp" ]; then
      show_scoped "$scope" "For the task verdict: bash scripts/bas/27-task-status.sh $scope"
    fi
    grep -F "$scope" "$tmp" > "$scoped_tmp" || true
    if [ -s "$scoped_tmp" ]; then
      show_scoped "$scope" "For a task verdict by id: bash scripts/bas/27-task-status.sh <task-id> (see 20-status.sh)"
    fi
    missing_scoped "no lines for $scope in the recent snapshot. Other lines in that snapshot belong to other runs/tasks and are excluded." "" "Check the id with 20-status.sh, or start the log stream (22-logs-start.sh) before the run."
    ;;
  *)
    # Numeric task id: resolve via the exact cf tasks row, then scope by NAME (+ start window).
    cf tasks "$JOD_SRV_APP" > "$tasks_tmp" 2>&1; tasks_status=$?
    { echo "--- cf tasks snapshot for id lookup (this attempt) ---"; cat "$tasks_tmp"; } >> "$JOD_ATTEMPT_LOG"
    if [ "$tasks_status" -ne 0 ]; then
      missing_scoped "cf tasks exited $tasks_status, so task id $scope cannot be resolved to its name-keyed log lines. No substring match was used." "" "Run 20-status.sh and check cf login (01-cf-login.sh)."
    fi
    row="$(task_row_by_id "$tasks_tmp" "$scope" || true)"
    if [ -z "$row" ]; then
      missing_scoped "no cf tasks row with id $scope (exact first-column match) in this snapshot, so its log lines cannot be identified without substring guessing." "" "Check the id with 20-status.sh, or start the log stream (22-logs-start.sh) before the run."
    fi
    tname="$(task_name_of_line "$row")"; tstart="$(task_start_epoch_of_line "$row")"
    tend=""; [ -n "$tstart" ] && tend="$(task_next_start "$tasks_tmp" "$tstart")"
    filter_task_log_lines "$tmp" "$tname" "$tstart" "$tend" > "$scoped_tmp" || true
    if [ -s "$scoped_tmp" ]; then
      show_scoped "task $scope (name $tname)" "For the task verdict by id: bash scripts/bas/27-task-status.sh $scope"
    fi
    missing_scoped "no log lines for task $scope (name $tname) at/after its start in the recent snapshot. Earlier same-name tasks' lines are excluded as historical." "" "Check the id with 20-status.sh, or start the log stream (22-logs-start.sh) before the run."
    ;;
esac
