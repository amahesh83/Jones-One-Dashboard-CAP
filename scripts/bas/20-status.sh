#!/usr/bin/env bash
# JOD-MENU: Debug | Status of apps, tasks and services (read-only)
set -uo pipefail
. "$(dirname "${BASH_SOURCE[0]}")/common.sh"
require_cf
step "Apps"; cf apps
step "jod-srv detail (memory and CPU are the current figures)"; cf app "$JOD_SRV_APP" | sed -n '1,25p'
step "Tasks on jod-srv (load runs started with 26-run-task.sh)"; cf tasks "$JOD_SRV_APP" 2>&1 | head -n 8
step "Database deploy tasks"; cf tasks "$JOD_DB_DEPLOYER_APP" 2>&1 | head -n 6
step "Services"; cf services
step "Deploy operations (last ones)"; cf mta-ops 2>&1 | head -n 6 || true
