#!/usr/bin/env bash
# JOD-MENU: Debug | Status of apps, tasks and services (read-only)
# Shows, per app, only the CURRENT (latest) task row - earlier rows are history, not a verdict. Snapshots
# are taken into a fresh attempt log first; a failed cf call fails this script with its real exit status.
set -uo pipefail
. "$(dirname "${BASH_SOURCE[0]}")/common.sh"
require_cf
begin_attempt status "apps, current tasks, services" "20-status.sh"
fail_status=0
snapshot() { # label outfile command... : run, save to attempt log, print; record first failure
  local label="$1" out="$2"; shift 2
  "$@" > "$out" 2>&1; local s=$?
  { echo "--- $label (this attempt) ---"; cat "$out"; } >> "$JOD_ATTEMPT_LOG"
  if [ "$s" -ne 0 ]; then [ "$fail_status" = "0" ] && fail_status="$s"; warn "$label failed (exit $s). See $JOD_ATTEMPT_LOG."; fi
  return 0
}
apps_tmp="$(mktemp)"; srv_tmp="$(mktemp)"; db_tmp="$(mktemp)"; svc_tmp="$(mktemp)"
step "Apps"; snapshot apps "$apps_tmp" cf apps; cat "$apps_tmp"
step "Current (latest) task per app"
snapshot "cf tasks jod-srv" "$srv_tmp" cf tasks "$JOD_SRV_APP"
snapshot "cf tasks jod-db-deployer" "$db_tmp" cf tasks "$JOD_DB_DEPLOYER_APP"
line="$(latest_task_line "$srv_tmp" || true)"
if [ -n "$line" ]; then srv_current="Current (latest) jod-srv task: $line"; else srv_current="Current (latest) jod-srv task: none found (no task has been started, or cf tasks gave no recognisable row)"; fi
line="$(latest_task_line "$db_tmp" || true)"
if [ -n "$line" ]; then db_current="Current (latest) jod-db-deployer task: $line"; else db_current="Current (latest) jod-db-deployer task: none found"; fi
printf '  %-16s %s\n' "$JOD_SRV_APP" "$srv_current"
printf '  %-16s %s\n' "$JOD_DB_DEPLOYER_APP" "$db_current"
step "Services"; snapshot services "$svc_tmp" cf services; cat "$svc_tmp"
step "Deploy operations (last ones, reference only)"
# Capture to a file first, then head the FILE: piping cf into head under pipefail makes cf exit 141
# (SIGPIPE) whenever it prints more than 6 lines, which used to warn spuriously although cf worked.
mta_tmp="$(mktemp)"
cf mta-ops > "$mta_tmp" 2>&1; mta_status=$?
head -n 6 "$mta_tmp"
{ echo "--- cf mta-ops (this attempt) ---"; cat "$mta_tmp"; } >> "$JOD_ATTEMPT_LOG"
if [ "$mta_status" -ne 0 ]; then warn "cf mta-ops unavailable (plugin missing?) - the sections above still stand."; fi
rm -f "$mta_tmp"
rm -f "$apps_tmp" "$srv_tmp" "$db_tmp" "$svc_tmp"
if [ "$fail_status" -ne 0 ]; then
  final_summary FAILED "cf snapshot" "one of the cf calls above exited $fail_status; its section is missing, not empty." "not applicable (read-only)" "Run 01-cf-login.sh, then 20-status.sh again."
  exit "$fail_status"
fi
final_summary SNAPSHOT none "read-only snapshot; the current task per app is printed above (earlier task rows were excluded as history)." "not applicable (read-only)" "For one task's own log lines by id: bash scripts/bas/27-task-status.sh <task-id>"
