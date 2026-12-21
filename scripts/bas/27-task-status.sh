#!/usr/bin/env bash
# JOD-MENU: Debug | Task status and its log lines (current task only, read-only)
# JOD-ARGS: task id or unique task name (empty = latest task on jod-srv)
# Reports ONLY the current task (named numeric id matched EXACTLY against the cf tasks id column, else
# the latest row) and only ITS log lines. Real CF v8 log lines are keyed by task NAME, not id:
# `[APP/TASK/<task-name>/0]`, and names were not unique for manual launches, so lines are also limited
# to the task row's start time (real `cf tasks` rows carry it in RFC1123, e.g. `Thu, 17 Dec 2026
# 10:00:00 UTC`, parsed to epoch in common.sh). An old "exit code 2" line from an earlier
# same-name task therefore cannot condemn a clean current run. Snapshot + scoped lines go to a fresh log.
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

want_arg="${1:-}"
want_id=""; want_name=""; current_line=""
case "$want_arg" in
  '') current_line="$(latest_task_line "$tasks_tmp" || true)" ;;
  *[!0-9]*) current_line="$(task_row_by_name "$tasks_tmp" "$want_arg" || true)" ;; # a unique task name
  *) current_line="$(task_row_by_id "$tasks_tmp" "$want_arg" || true)" ;;          # exact id column match
esac
if [ -n "$current_line" ]; then
  want_id="$(task_id_of_line "$current_line")"
  want_name="$(task_name_of_line "$current_line")"
elif [ -n "$want_arg" ]; then
  case "$want_arg" in *[!0-9]*) want_name="$want_arg" ;; *) want_id="$want_arg" ;; esac
fi

task_start_hhmm_of_line() {
  local line="$1" t="" zone=""
  t="$(printf '%s\n' "$line" | grep -Eo '[0-9]{2}:[0-9]{2}:[0-9]{2} (UTC|GMT|[+-][0-9]{4})' | head -n 1 || true)"
  if [ -n "$t" ]; then
    zone="${t##* }"
    case "$zone" in UTC|GMT) zone=UTC ;; esac
    printf '%s %s\n' "${t:0:5}" "$zone"; return 0
  fi
  t="$(printf '%s\n' "$line" | grep -Eo '[0-9]{4}-[0-9]{2}-[0-9]{2}[T ][0-9]{2}:[0-9]{2}(:[0-9]{2})?(Z|[+-][0-9]{2}:?[0-9]{2})?' | head -n 1 || true)"
  if [ -n "$t" ]; then
    zone=""
    case "$t" in
      *Z) zone=Z; t="${t%Z}" ;;
      *+[0-9][0-9]:[0-9][0-9]|*-[0-9][0-9]:[0-9][0-9]) zone="${t: -6}"; t="${t%??????}" ;;
      *+[0-9][0-9][0-9][0-9]|*-[0-9][0-9][0-9][0-9]) zone="${t: -5}"; t="${t%?????}" ;;
    esac
    case "$zone" in Z|+00:00|+0000|-00:00|-0000) zone=UTC ;; esac
    if [ -n "$zone" ]; then printf '%s %s\n' "${t:11:5}" "$zone"; else printf '%s\n' "${t:11:5}"; fi
    return 0
  fi
  t="$(printf '%s\n' "$line" | grep -Eo '[0-9]{4}-[0-9]{2}-[0-9]{2}[T ][0-9]{2}:[0-9]{2}' | head -n 1 || true)"
  if [ -n "$t" ]; then printf '%s\n' "${t:11:5}"; fi
}
if [ -z "$current_line" ]; then
  step "Current task"
  if [ -z "$want_arg" ]; then
    final_summary MISSING-RESULT task-lookup "cf tasks shows no task row for $JOD_SRV_APP, so there is no current task to report. Log lines of earlier tasks were excluded as historical." "not applicable (read-only)" "Start a task with 26-run-task.sh, or check apps with 20-status.sh."
  else
    final_summary MISSING-RESULT task-lookup "no cf tasks row for task ${want_id:-$want_name} in this snapshot (matched by exact id/name, never by substring). Its log lines cannot be trusted as current without a task row." "not applicable (read-only)" "Run 20-status.sh and use the current (latest) task id it prints."
  fi
  rm -f "$tasks_tmp" "$logs_tmp" "$scoped_tmp"; exit 1
fi
state="$(task_state_of "$current_line")"
start_epoch="$(task_start_epoch_of_line "$current_line")"
case "$state" in
  RUNNING|PENDING)
    start_hhmm="$(task_start_hhmm_of_line "$current_line")"
    if [ -n "$start_hhmm" ]; then say "TASK $want_id ($want_name) $state - started $start_hhmm"
    else say "TASK $want_id ($want_name) $state"; fi
    ;;
  *) say "TASK $want_id ${state:-UNKNOWN}" ;;
esac
step "Current task"
echo "Current task: $want_id (name $want_name)"
echo "State: ${state:-unknown}"
echo "$current_line"

end_epoch=""; [ -n "$start_epoch" ] && end_epoch="$(task_next_start "$tasks_tmp" "$start_epoch")"
filter_task_log_lines "$logs_tmp" "$want_name" "$start_epoch" "$end_epoch" > "$scoped_tmp" || true
step "Log lines for current task $want_id (name $want_name) only"
if [ -s "$scoped_tmp" ]; then
  tail -n 30 "$scoped_tmp" | cut -c1-300
  { echo "--- scoped log lines for task $want_id name $want_name (this attempt) ---"; cat "$scoped_tmp"; } >> "$JOD_ATTEMPT_LOG"
else
  echo "none for this task name in the recent snapshot at/after its start. Lines for other tasks (or earlier same-name tasks) in that snapshot are historical/other runs and are excluded."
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
