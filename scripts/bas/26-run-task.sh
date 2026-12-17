#!/usr/bin/env bash
# JOD-MENU: Debug | Start the load as a Cloud Foundry task (4 GB, asks first)
# JOD-ARGS: next or scheduled (empty = next)
# docs/runbooks/cf-task-run.md. Only works after "Run now" recorded a request when jod.load.execution is "task",
# or with --scheduled for a run of its own. Usage: 26-run-task.sh [next|scheduled]   (default next)
# A conflicting ACTIVE (PENDING/RUNNING) task stops this before anything is launched. Capture starts, in a
# fresh per-attempt log, before cf run-task; the launch's real exit status is preserved through tee.
# A launched task is reported as LAUNCHED, never as a successful load: follow the one task by its id (27).
set -euo pipefail
. "$(dirname "${BASH_SOURCE[0]}")/common.sh"
require_cf
mode="${1:-next}"
case "$mode" in
  next) flag="--next"; name="load-next" ;;
  scheduled) flag="--scheduled"; name="load-scheduled" ;;
  *) die "Use: 26-run-task.sh next|scheduled" ;;
esac
begin_attempt run-task "cf run-task $mode" "26-run-task.sh"
tasks_tmp="$(mktemp)"
set +e
cf tasks "$JOD_SRV_APP" > "$tasks_tmp" 2>&1; tasks_status=$?
set -e
cat "$tasks_tmp" >> "$JOD_ATTEMPT_LOG"
if [ "$tasks_status" -ne 0 ]; then
  final_summary FAILED preflight "cf tasks exited $tasks_status, so an active run cannot be ruled out. Nothing was launched." "unchanged - no task launched" "Run 20-status.sh and check cf is logged in, then try again."
  rm -f "$tasks_tmp"; exit "$tasks_status"
fi
if has_active_task "$tasks_tmp"; then
  active_line="$(latest_task_line "$tasks_tmp")"
  final_summary REFUSED preflight-active-check "an active task is already on $JOD_SRV_APP (current line: $active_line). A second launch would conflict with it." "unchanged - the active task was not touched, and nothing new was launched" "Wait for the active task to finish, then follow it with 27-task-status.sh."
  rm -f "$tasks_tmp"; exit 2
fi
current_line="$(latest_task_line "$tasks_tmp" || true)"
if [ -n "$current_line" ]; then step "Current (latest) task on $JOD_SRV_APP"; echo "$current_line"; else step "No task found on $JOD_SRV_APP yet"; fi
echo "This script only LAUNCHES the task. The load's own outcome (success, partial, crash) is the task's exit code, shown by 27-task-status.sh for that one task id."
echo "Did you start the log stream (22-logs-start.sh)? A crash reason is lost without it."
confirm "Start '$mode' as a 4 GB task in $JOD_CF_SPACE?"
set +e
cf run-task "$JOD_SRV_APP" --command "node --max-old-space-size=3072 load/task.ts $flag" --name "$name" -m 4G -k 2G 2>&1 | tee -a "$JOD_ATTEMPT_LOG"
pipe_statuses=("${PIPESTATUS[@]}")
set -e
launch_status="${pipe_statuses[0]:-1}"; tee_status="${pipe_statuses[1]:-0}"
rm -f "$tasks_tmp"
if [ "$tee_status" != "0" ] && [ "$launch_status" = "0" ]; then launch_status="$tee_status"; fi
if [ "$launch_status" -ne 0 ]; then
  outcome="$(classify_outcome "$launch_status" "$JOD_ATTEMPT_LOG")"
  final_summary "$outcome" "launch (cf run-task)" "cf run-task exited $launch_status." "unchanged - no task was launched by this attempt" "Run 20-status.sh, fix the cause, then start again."
  exit "$launch_status"
fi
task_id="$(grep -Eo '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}' "$JOD_ATTEMPT_LOG" | tail -n 1 || true)"
[ -n "$task_id" ] || task_id="(cf did not print a task id - check 20-status.sh)"
final_summary LAUNCHED none "cf run-task exited 0. Task id: $task_id." "unchanged until the task runs; this attempt's log holds only the launch output" "Follow ONLY task $task_id: bash scripts/bas/27-task-status.sh $task_id"
