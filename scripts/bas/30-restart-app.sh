#!/usr/bin/env bash
# JOD-MENU: Debug | Restart jod-srv (asks first)
# Not a deploy: same droplet, same settings. A run in progress inside the app is cut off (start-up recovery fails it).
set -euo pipefail
. "$(dirname "${BASH_SOURCE[0]}")/common.sh"
require_cf
cf app "$JOD_SRV_APP" | sed -n '1,12p'
confirm "Restart $JOD_SRV_APP in $JOD_CF_SPACE?"
cf restart "$JOD_SRV_APP"
