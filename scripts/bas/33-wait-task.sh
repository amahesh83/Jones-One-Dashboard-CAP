#!/usr/bin/env bash
# JOD-MENU: Debug | Wait for a task to finish, then show its verdict (read-only)
# JOD-ARGS: task id or unique task name (empty = latest task on jod-srv)
# Polls `cf tasks` every JOD_WAIT_POLL_S seconds (default 20) until the task reaches SUCCEEDED, FAILED
# or CANCELLED, up to JOD_WAIT_TIMEOUT_S seconds (default 5400). Then runs 27-task-status.sh with the
# resolved task id and lets its verdict stand. Read-only: never launches, cancels or changes a task.
set -uo pipefail
. "$(dirname "${BASH_SOURCE[0]}")/common.sh"
require_cf
begin_attempt wait-task "wait for one task" "33-wait-task.sh"
want="${1:-}"
poll_s="${JOD_WAIT_POLL_S:-20}"
case "$poll_s" in ''|*[!0-9]*) poll_s=20 ;; esac
[ "$poll_s" -lt 1 ] && poll_s=20
wait_timeout="${JOD_WAIT_TIMEOUT_S:-5400}"
case "$wait_timeout" in ''|*[!0-9]*) wait_timeout=5400 ;; esac
tasks_tmp="$(mktemp)"
start_s="$(date +%s)"
while true; do
  cf tasks "$JOD_SRV_APP" > "$tasks_tmp" 2>&1; tasks_status=$?
  if [ "$tasks_status" -ne 0 ]; then
    final_summary FAILED "cf tasks" "cf tasks exited $tasks_status (the cf login may have expired)." "not applicable (read-only)" "Run 01-cf-login.sh, then try again."
    rm -f "$tasks_tmp"; exit "$tasks_status"
  fi
  case "$want" in
    '') line="$(latest_task_line "$tasks_tmp" || true)" ;;
    *[!0-9]*) line="$(task_row_by_name "$tasks_tmp" "$want" || true)" ;;
    *) line="$(task_row_by_id "$tasks_tmp" "$want" || true)" ;;
  esac
  if [ -z "$line" ]; then
    final_summary MISSING-RESULT "task-lookup" "no cf tasks row for task ${want:-latest} on $JOD_SRV_APP in this snapshot (matched by exact id/name, never by substring)." "not applicable (read-only)" "Run 20-status.sh and use the current task id it prints."
    rm -f "$tasks_tmp"; exit 1
  fi
  task_id="$(task_id_of_line "$line")"
  state="$(task_state_of "$line")"
  now_s="$(date +%s)"; elapsed=$((now_s - start_s))
  case "$state" in
    SUCCEEDED|FAILED|CANCELLED)
      printf 'Task %s %s after %ss.\n' "$task_id" "$state" "$elapsed"
      { echo "wait finished: task=$task_id state=$state elapsed_s=$elapsed"; } >> "$JOD_ATTEMPT_LOG"
      rm -f "$tasks_tmp"
      exec bash "$BAS_DIR/27-task-status.sh" "$task_id"
      ;;
  esac
  printf 'Task %s %s (%ss elapsed)\n' "$task_id" "${state:-unknown}" "$elapsed"
  if [ "$elapsed" -ge "$wait_timeout" ]; then
    final_summary TIMEOUT "wait time limit" "task $task_id is still ${state:-unknown} after ${elapsed}s (JOD_WAIT_TIMEOUT_S=$wait_timeout). It was not cancelled and may still be running." "not applicable (read-only)" "Check it with bash scripts/bas/27-task-status.sh $task_id, or raise JOD_WAIT_TIMEOUT_S."
    rm -f "$tasks_tmp"; exit 124
  fi
  sleep "$poll_s"
done
