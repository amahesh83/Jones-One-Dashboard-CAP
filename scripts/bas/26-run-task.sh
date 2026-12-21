#!/usr/bin/env bash
# JOD-MENU: Debug | Start the load as a Cloud Foundry task (4 GB, asks first)
# JOD-ARGS: next or scheduled (empty = next)
# docs/runbooks/cf-task-run.md. Only works after "Run now" recorded a request when jod.load.execution is "task",
# or with --scheduled for a run of its own. Usage: 26-run-task.sh [next|scheduled]   (default next)
# A conflicting ACTIVE (PENDING/RUNNING) task stops this before anything is launched. Capture starts, in a
# fresh per-attempt log, before cf run-task; the launch's real exit status is preserved (its output is
# captured to a file first, never piped to tail).
# Real CF CLI v8 shapes: `cf run-task` prints `task name:` and a NUMERIC `task id:`; task log lines are
# keyed by task NAME (`[APP/TASK/<name>/0]`), which is not unique across launches. So this script gives
# every launch a UNIQUE name (load-next-<UTC timestamp>-<pid>-<random>): that name, plus the numeric id
# parsed from THIS launch's own output, identifies exactly one task for 27/21/23.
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
confirm_or_stop "Start '$mode' as a 4 GB task in $JOD_CF_SPACE?" confirmation "you declined to start the task, so nothing was launched." "Start it when ready: bash scripts/bas/26-run-task.sh $mode"
task_name="${name}-$(date -u +%Y%m%dT%H%M%S)-$$-$RANDOM"
printf 'task_name=%s\n' "$task_name" >> "$JOD_ATTEMPT_LOG"
launch_tmp="$(mktemp)"
set +e
cf run-task "$JOD_SRV_APP" --command "node --max-old-space-size=3072 load/task.ts $flag" --name "$task_name" -m 4G -k 2G > "$launch_tmp" 2>&1; launch_status=$?
set -e
cat "$launch_tmp"
cat "$launch_tmp" >> "$JOD_ATTEMPT_LOG"
rm -f "$tasks_tmp"
if [ "$launch_status" -ne 0 ]; then
  outcome="$(classify_outcome "$launch_status" "$JOD_ATTEMPT_LOG")"
  final_summary "$outcome" "launch (cf run-task)" "cf run-task exited $launch_status." "unchanged - no task was launched by this attempt" "Run 20-status.sh, fix the cause, then start again."
  rm -f "$launch_tmp"; exit "$launch_status"
fi
# Parse THIS launch's own output only - never the attempt log as a whole, which also holds the earlier
# cf tasks snapshot (an earlier task's id must never be picked up as this launch's id).
printed_name="$(sed -n 's/^task name:[[:space:]]*\([^[:space:]]*\).*/\1/p' "$launch_tmp" | tail -n 1 || true)"
[ -n "$printed_name" ] && task_name="$printed_name"
task_id="$(sed -n 's/^task id:[[:space:]]*\([0-9][0-9]*\).*/\1/p' "$launch_tmp" | tail -n 1 || true)"
if [ -z "$task_id" ]; then
  # Fallback: the numeric id is the first column of this launch's unique-name row in a fresh cf tasks.
  lookup_tmp="$(mktemp)"
  if cf tasks "$JOD_SRV_APP" > "$lookup_tmp" 2>&1; then
    task_id="$(task_name_row_id "$lookup_tmp" "$task_name")"
  fi
  rm -f "$lookup_tmp"
fi
rm -f "$launch_tmp"
if [ -n "$task_id" ]; then
  final_summary LAUNCHED none "cf run-task exited 0. Task id: $task_id, task name: $task_name." "unchanged until the task runs; this attempt's log holds only the launch output" "Follow ONLY task $task_id (name $task_name): bash scripts/bas/27-task-status.sh $task_id"
  say "TASK $task_id LAUNCHED - runs in the background; follow it with: bash scripts/bas/33-wait-task.sh $task_id"
else
  final_summary LAUNCHED none "cf run-task exited 0 but printed no numeric task id. Task name: $task_name." "unchanged until the task runs; this attempt's log holds only the launch output" "Follow ONLY task name $task_name: bash scripts/bas/27-task-status.sh $task_name"
  say "TASK $task_name LAUNCHED - runs in the background; follow it with: bash scripts/bas/33-wait-task.sh $task_name"
fi
