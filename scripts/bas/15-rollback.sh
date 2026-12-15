#!/usr/bin/env bash
# JOD-MENU: Deploy | Roll back to the previous archive (asks first)
# Redeploys mta_archives/jod_1.0.0.previous.mtar. Unverified that an old archive runs against newer tables (they only add).
set -euo pipefail
. "$(dirname "${BASH_SOURCE[0]}")/common.sh"
require_cf
prev=mta_archives/jod_1.0.0.previous.mtar
[ -f "$prev" ] || die "No previous archive ($prev). 12-build.sh keeps one each time it builds."
[ -f "$JOD_MTAEXT" ] || die "$JOD_MTAEXT is missing."
cf target | sed -n '1,5p'
confirm "Redeploy the PREVIOUS archive to $JOD_CF_SPACE?"
cf deploy "$prev" -e "$JOD_MTAEXT" --version-rule ALL
