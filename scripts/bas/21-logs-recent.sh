#!/usr/bin/env bash
# JOD-MENU: Debug | Recent app log (about the last 100 lines; short, a crash reason can fall out)
set -uo pipefail
. "$(dirname "${BASH_SOURCE[0]}")/common.sh"
require_cf
cf logs "$JOD_SRV_APP" --recent
echo; echo "Tip: the recent log is short. Use 22-logs-start.sh BEFORE a run so nothing is lost."
