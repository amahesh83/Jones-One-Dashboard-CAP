#!/usr/bin/env bash
# JOD-MENU: Debug | Start the load as a Cloud Foundry task (4 GB, asks first)
# JOD-ARGS: next or scheduled (empty = next)
# docs/runbooks/cf-task-run.md. Only works after "Run now" recorded a request when jod.load.execution is "task",
# or with --scheduled for a run of its own. Usage: 26-run-task.sh [next|scheduled]   (default next)
set -euo pipefail
. "$(dirname "${BASH_SOURCE[0]}")/common.sh"
require_cf
mode="${1:-next}"
case "$mode" in
  next) flag="--next"; name="load-next" ;;
  scheduled) flag="--scheduled"; name="load-scheduled" ;;
  *) die "Use: 26-run-task.sh next|scheduled" ;;
esac
step "Tasks already on the app"; cf tasks "$JOD_SRV_APP" 2>&1 | head -n 6
echo; echo "Exit codes: 0 published/nothing queued, 1 failed, 2 refused (a live run holds the lock), 3 partial."
echo "Did you start the log stream (22-logs-start.sh)? A crash reason is lost without it."
confirm "Start '$mode' as a 4 GB task in $JOD_CF_SPACE?"
cf run-task "$JOD_SRV_APP" --command "node --max-old-space-size=3072 load/task.ts $flag" --name "$name" -m 4G -k 2G
echo; echo "Follow it:  bash scripts/bas/27-task-status.sh"
