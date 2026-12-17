#!/usr/bin/env bash
# JOD-MENU: Deploy | 4. Deploy to jod-dev (cf deploy, asks first)
# Only the test space. Refuses any other space. Not piped to tail, so you see progress and any question (about 2 minutes).
# Output is captured, before the deploy starts, into a FRESH per-attempt log (header: run id, UTC start,
# environment, exact git SHA, deployed version). The deploy's real exit status is preserved through tee
# (pipefail / PIPESTATUS) and is the script's exit status; a timeout or missing BUILT_FROM.txt fails clearly.
set -euo pipefail
. "$(dirname "${BASH_SOURCE[0]}")/common.sh"
require_cf
begin_attempt deploy "cf deploy" "13-deploy.sh"
[ -f "$JOD_MTAR" ] || { final_summary MISSING-RESULT preflight "No archive ($JOD_MTAR). Nothing was deployed." "unchanged - no deploy attempted" "Run 12-build.sh first."; exit 1; }
[ -f "$JOD_MTAEXT" ] || { final_summary MISSING-RESULT preflight "$JOD_MTAEXT is missing. Nothing was deployed." "unchanged - no deploy attempted" "Copy it from your earlier deploy; these scripts never create or edit it."; exit 1; }
[ -f "$ROOT/mta_archives/BUILT_FROM.txt" ] || { final_summary MISSING-RESULT preflight "mta_archives/BUILT_FROM.txt is absent, so the archive version cannot be proven (never guess 'commit unknown'). Nothing was deployed." "unchanged - no deploy attempted" "Run 12-build.sh, then 13-deploy.sh again."; exit 1; }
built="$(awk '{print $1}' "$ROOT/mta_archives/BUILT_FROM.txt")"
[ -n "$built" ] || { final_summary MISSING-RESULT preflight "BUILT_FROM.txt is empty, so the archive version cannot be proven. Nothing was deployed." "unchanged - no deploy attempted" "Run 12-build.sh, then 13-deploy.sh again."; exit 1; }
[ "$built" = "$(head_sha)" ] || { warn "The archive was built from $built but the code is now $(head_sha)."; confirm "Deploy this older archive anyway?"; }

step "About to deploy"
cf target 2>&1 | sed -n '1,5p' || true
echo "Archive: $JOD_MTAR (commit $built)"
echo "Extension file: $JOD_MTAEXT"
echo "Check issue #58 for READY FOR REDEPLOY on commit $built before you go on."
confirm "Deploy to $JOD_CF_SPACE?"
timeout_s="${JOD_DEPLOY_TIMEOUT_S:-900}"
case "$timeout_s" in ''|*[!0-9]*) timeout_s=900 ;; esac
set +e
if command -v timeout >/dev/null 2>&1; then
  timeout "$timeout_s" cf deploy "$JOD_MTAR" -e "$JOD_MTAEXT" --version-rule ALL 2>&1 | tee -a "$JOD_ATTEMPT_LOG"
else
  cf deploy "$JOD_MTAR" -e "$JOD_MTAEXT" --version-rule ALL 2>&1 | tee -a "$JOD_ATTEMPT_LOG"
fi
pipe_statuses=("${PIPESTATUS[@]}")
set -e
deploy_status="${pipe_statuses[0]:-1}"; tee_status="${pipe_statuses[1]:-0}"
if [ "$tee_status" != "0" ] && [ "$deploy_status" = "0" ]; then deploy_status="$tee_status"; fi
outcome="$(classify_outcome "$deploy_status" "$JOD_ATTEMPT_LOG")"
if [ "$deploy_status" -ne 0 ]; then
  final_summary "$outcome" "deploy (cf deploy)" "cf deploy exited $deploy_status. See the deploy output above and in $JOD_ATTEMPT_LOG." "NOT CONFIRMED live - do not assume the new version is serving. Check before trusting either version." "Run 20-status.sh, then fix the cause and redeploy; run 14-after-deploy.sh after any deploy."
  exit "$deploy_status"
fi
final_summary SUCCESS none "cf deploy exited 0." "the new version is deployed, but confirmed serving only after 14-after-deploy.sh passes" "Run 14-after-deploy.sh now."
