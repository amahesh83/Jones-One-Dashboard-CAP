#!/usr/bin/env bash
# JOD-MENU: Debug | Task status and its log lines (read-only)
set -uo pipefail
. "$(dirname "${BASH_SOURCE[0]}")/common.sh"
require_cf
step "Tasks"; cf tasks "$JOD_SRV_APP" 2>&1 | head -n 8
step "Task log lines (recent)"
cf logs "$JOD_SRV_APP" --recent 2>&1 | grep -E 'APP/TASK' | tail -n 30 | cut -c1-300 || echo "none"
echo; echo "FAILED with exit code 2 = refused (lock held). 1 = failed: run 23-find-errors.sh."
