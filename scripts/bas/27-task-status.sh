#!/usr/bin/env bash
# JOD-MENU: Debug | Task status and its log lines (current task only, read-only)
# JOD-ARGS: task id (empty = latest task on jod-srv)
# Reports ONLY the current task (named id, else the latest cf tasks row) and only log lines carrying that
# id. Lines of earlier tasks in the recent snapshot are historical and are never shown as a verdict - which
# is why an old "exit code 2" line can no longer condemn a clean current run. The snapshot and the scoped
# lines are saved to a fresh per-attempt log.
set -uo pipefail
. "$(dirname "${BASH_SOURCE[0]}")/common.sh"
require_cf
begin_attempt task-status "cf tasks and recent log snapshot" "27-task-status.sh"
tasks_tmp="$(mktemp)"; logs_tmp="$(mktemp)"; scoped_tmp="$(mktemp)"
status=0
cf tasks "$JOD_SRV_APP" > "$tasks_tmp" 2>&1; call_status=$?
if [ "$call_status" -ne 0 ]; then
  final_summary FAILED "cf tasks" "cf tasks exited $call_status." "not applicable (read-only)" "Run 20-status.sh and check cf login (01-cf-login.sh)."
  rm -f "$tasks_tmp" "$logs_tmp" "$scoped_tmp"; exit "$call_status"
fi
cf logs "$JOD_SRV_APP" --recent > "$logs_tmp" 2>&1; call_status=$?
if [ "$call_status" -ne 0 ]; then
  final_summary FAILED "cf logs" "cf logs exited $call_status, so no scoped log lines can be reported." "not applicable (read-only)" "Run 20-status.sh; the task row above still stands, but treat its log as missing."
  rm -f "$tasks_tmp" "$logs_tmp" "$scoped_tmp"; exit "$call_status"
fi
{ echo "--- cf tasks snapshot (this attempt) ---"; cat "$tasks_tmp"; echo "--- recent log snapshot (unscoped input, filtered below) ---"; cat "$logs_tmp"; } >> "$JOD_ATTEMPT_LOG"

want_id="${1:-}"
if [ -n "$want_id" ]; then
  current_line="$(grep -F "$want_id" "$tasks_tmp" | head -n 1 || true)"
else
  current_line="$(latest_task_line "$tasks_tmp" || true)"
  [ -n "$current_line" ] && want_id="$(task_id_of_line "$current_line")"
fi

step "Current task"
if [ -z "$want_id" ] || [ -z "$current_line" ]; then
  if [ -z "$want_id" ]; then
    final_summary MISSING-RESULT task-lookup "cf tasks shows no task row for $JOD_SRV_APP, so there is no current task to report. Log lines of earlier tasks were excluded as historical." "not applicable (read-only)" "Start a task with 26-run-task.sh, or check apps with 20-status.sh."
  else
    final_summary MISSING-RESULT task-lookup "no cf tasks row for task $want_id in this snapshot. Its log lines cannot be trusted as current without a task row." "not applicable (read-only)" "Run 20-status.sh and use the current (latest) task id it prints."
  fi
  rm -f "$tasks_tmp" "$logs_tmp" "$scoped_tmp"; exit 1
fi
state="$(task_state_of "$current_line")"
echo "Current task: $want_id"
echo "State: ${state:-unknown}"
echo "$current_line"

grep -F "$want_id" "$logs_tmp" > "$scoped_tmp" || true
step "Log lines for current task $want_id only"
if [ -s "$scoped_tmp" ]; then
  tail -n 30 "$scoped_tmp" | cut -c1-300
  { echo "--- scoped log lines for $want_id (this attempt) ---"; cat "$scoped_tmp"; } >> "$JOD_ATTEMPT_LOG"
else
  echo "none for this task id in the recent snapshot. Lines for other tasks in that snapshot are historical/other runs and are excluded."
fi

case "$state" in
  SUCCEEDED) outcome=SUCCESS; status=0; why="the current task row says SUCCEEDED" ;;
  RUNNING|PENDING) outcome=ACTIVE; status=0; why="the current task is still $state" ;;
  FAILED|CANCELLED)
    if grep -Eq "$PARTIAL_PATTERN" "$scoped_tmp"; then outcome=PARTIAL; status=3; code_hint=3;
    elif grep -Eq "$CRASH_PATTERN" "$scoped_tmp"; then outcome=CRASHED; status=1; code_hint=1;
    else outcome=FAILED; status=1; code_hint=1; fi
    why="the current task row says $state and its own scoped lines classify it (task exit code hints: 1 failed/crashed, 3 partial, 2 refused by a lock)"
    ;;
  "") outcome=MISSING-RESULT; status=1; why="the current task row carries no recognisable state" ;;
  *) outcome=FAILED; status=1; why="the current task state is '$state'" ;;
esac
case "$outcome" in
  SUCCESS) next="Nothing to do for this task. For errors in a saved run log, use 23-find-errors.sh with that log file." ;;
  ACTIVE) next="Wait, then re-run: bash scripts/bas/27-task-status.sh $want_id" ;;
  PARTIAL) next="Some measures were not published. Run 23-find-errors.sh on the saved log for this run, fix the cause, then retry as documented in cf-task-run.md." ;;
  CRASHED) next="Run 23-find-errors.sh on the saved log for this run (22-logs-start.sh must have been running), then fix the cause before retrying." ;;
  *) next="Run 23-find-errors.sh on the saved log for this run, fix the cause, then retry." ;;
esac
final_summary "$outcome" "task-status $want_id" "$why." "not applicable (read-only)" "$next"
rm -f "$tasks_tmp" "$logs_tmp" "$scoped_tmp"
exit "$status"
