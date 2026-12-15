#!/usr/bin/env bash
# JOD-MENU: Deploy | 4. Deploy to jod-dev (cf deploy, asks first)
# Only the test space. Refuses any other space. Not piped to tail, so you see progress and any question (takes about 2 minutes).
set -euo pipefail
. "$(dirname "${BASH_SOURCE[0]}")/common.sh"
require_cf
[ -f "$JOD_MTAR" ] || die "No archive. Run 12-build.sh."
[ -f "$JOD_MTAEXT" ] || die "$JOD_MTAEXT is missing. Copy it from your earlier deploy; these scripts never create or edit it."
built="$(awk '{print $1}' mta_archives/BUILT_FROM.txt 2>/dev/null || echo unknown)"
[ "$built" = "$(head_sha)" ] || { warn "The archive was built from $built but the code is now $(head_sha)."; confirm "Deploy this older archive anyway?"; }

step "About to deploy"
cf target | sed -n '1,5p'
echo "Archive: $JOD_MTAR (commit $built)"
echo "Extension file: $JOD_MTAEXT"
echo "Check issue #58 for READY FOR REDEPLOY on commit $built before you go on."
confirm "Deploy to $JOD_CF_SPACE?"
date -u +"Started %H:%M:%S UTC"
cf deploy "$JOD_MTAR" -e "$JOD_MTAEXT" --version-rule ALL
date -u +"Finished %H:%M:%S UTC"
echo "Next: 14-after-deploy.sh"
