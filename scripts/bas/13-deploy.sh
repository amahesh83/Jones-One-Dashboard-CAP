#!/usr/bin/env bash
# JOD-MENU: Deploy | 4. Deploy to jod-dev (cf deploy, asks first)
# Only the test space. Refuses any other space. Not piped to tail, so you see progress and any question (about 2 minutes).
# Output is captured, before the deploy starts, into a FRESH per-attempt log (header: run id, UTC start,
# environment, exact git SHA, deployed version). The deploy's real exit status is preserved through tee
# (pipefail / PIPESTATUS) and is the script's exit status. When the `timeout` command is available the
# deploy is time-boxed (default 900 s, exit 124 from the timeout wrapper); without it there is no timeout.
# A missing or non-commit BUILT_FROM.txt (including a literal "unknown") fails clearly before deploying.
# A stale archive (BUILT_FROM.txt differs from HEAD) is a HARD STOP with no yes-prompt; the only override is
# JOD_ALLOW_STALE_ARCHIVE=yes for deliberately redeploying a known-good older archive.
set -euo pipefail
. "$(dirname "${BASH_SOURCE[0]}")/common.sh"
require_cf
begin_attempt deploy "cf deploy" "13-deploy.sh"
[ -f "$JOD_MTAR" ] || { final_summary MISSING-RESULT preflight "No archive ($JOD_MTAR). Nothing was deployed." "unchanged - no deploy attempted" "Run 12-build.sh first."; exit 1; }
[ -f "$JOD_MTAEXT" ] || { final_summary MISSING-RESULT preflight "$JOD_MTAEXT is missing. Nothing was deployed." "unchanged - no deploy attempted" "Copy it from your earlier deploy; these scripts never create or edit it."; exit 1; }
[ -f "$ROOT/mta_archives/BUILT_FROM.txt" ] || { final_summary MISSING-RESULT preflight "mta_archives/BUILT_FROM.txt is absent, so the archive version cannot be proven (never guess 'commit unknown'). Nothing was deployed." "unchanged - no deploy attempted" "Run 12-build.sh, then 13-deploy.sh again."; exit 1; }
built="$(awk '{print $1}' "$ROOT/mta_archives/BUILT_FROM.txt")"
[ -n "$built" ] || { final_summary MISSING-RESULT preflight "BUILT_FROM.txt is empty, so the archive version cannot be proven. Nothing was deployed." "unchanged - no deploy attempted" "Run 12-build.sh, then 13-deploy.sh again."; exit 1; }
if ! [[ "$built" =~ ^[0-9a-f]{7,40}$ ]]; then
  final_summary MISSING-RESULT preflight "BUILT_FROM.txt starts with '$built', which is not a git commit id (a literal 'unknown' or any non-hex token is refused - never guess the version). Nothing was deployed." "unchanged - no deploy attempted" "Run 12-build.sh, then 13-deploy.sh again."
  exit 1
fi
if [ "$built" != "$(head_sha)" ]; then
  if [ "${JOD_ALLOW_STALE_ARCHIVE:-}" = "yes" ]; then
    warn "JOD_ALLOW_STALE_ARCHIVE=yes: the archive was built from $built, the code is now $(head_sha). Deploying this older archive on purpose."
  else
    final_summary REFUSED stale-archive "the archive was built from commit $built, but the code is now commit $(head_sha). Run 12-build.sh to rebuild. (Set JOD_ALLOW_STALE_ARCHIVE=yes only to redeploy this known-good older archive on purpose.)" "unchanged - no deploy attempted" "Run 12-build.sh to rebuild, then 13-deploy.sh again."
    exit 1
  fi
fi

step "About to deploy"
cf target 2>&1 | sed -n '1,5p' || true
echo "Archive: $JOD_MTAR (commit $built)"
echo "Extension file: $JOD_MTAEXT"
echo "Check issue #58 for READY FOR REDEPLOY on commit $built before you go on."
confirm_or_stop "Deploy to $JOD_CF_SPACE?" confirmation "you declined the deploy, so nothing was changed." "Run 13-deploy.sh again when ready."
timeout_s="${JOD_DEPLOY_TIMEOUT_S:-900}"
case "$timeout_s" in ''|*[!0-9]*) timeout_s=900 ;; esac
used_timeout=0
set +e
if command -v timeout >/dev/null 2>&1; then
  used_timeout=1
  timeout "$timeout_s" cf deploy "$JOD_MTAR" -e "$JOD_MTAEXT" --version-rule ALL 2>&1 | tee -a "$JOD_ATTEMPT_LOG"
else
  # No `timeout` command on this machine: the deploy runs unbounded (no time box is claimed).
  cf deploy "$JOD_MTAR" -e "$JOD_MTAEXT" --version-rule ALL 2>&1 | tee -a "$JOD_ATTEMPT_LOG"
fi
pipe_statuses=("${PIPESTATUS[@]}")
set -e
deploy_status="${pipe_statuses[0]:-1}"; tee_status="${pipe_statuses[1]:-0}"
if [ "$tee_status" != "0" ] && [ "$deploy_status" = "0" ]; then deploy_status="$tee_status"; fi
outcome="$(classify_outcome "$deploy_status" "$JOD_ATTEMPT_LOG")"
if [ "$deploy_status" -ne 0 ]; then
  if [ "$outcome" = "TIMEOUT" ] && [ "$used_timeout" = "1" ]; then
    fail_why="the timeout wrapper stopped cf deploy after ${timeout_s}s (exit 124 is from timeout, not from cf deploy)."
  elif [ "$outcome" = "TIMEOUT" ]; then
    fail_why="cf deploy exited 124 (no timeout wrapper was used on this machine)."
  else
    fail_why="cf deploy exited $deploy_status."
  fi
  final_summary "$outcome" "deploy (cf deploy)" "$fail_why See the deploy output above and in $JOD_ATTEMPT_LOG." "NOT CONFIRMED live - do not assume the new version is serving. Check before trusting either version." "Run 20-status.sh, then fix the cause and redeploy; run 14-after-deploy.sh after any deploy."
  exit "$deploy_status"
fi
# Exit 0, but honour the classification of this attempt's own log (a crash marker is never SUCCESS).
case "$outcome" in
  SUCCESS)
    final_summary SUCCESS none "cf deploy exited 0." "the new version is deployed, but confirmed serving only after 14-after-deploy.sh passes" "Run 14-after-deploy.sh now."
    echo "Next step: Run 14-after-deploy.sh"
    ;;
  *)
    final_summary "$outcome" "deploy (cf deploy)" "cf deploy exited 0, but this attempt's log classification is $outcome - see $JOD_ATTEMPT_LOG." "NOT CONFIRMED live - check before trusting either version." "Run 20-status.sh and 23-find-errors.sh on $JOD_ATTEMPT_LOG, then 14-after-deploy.sh."
    echo "Next step: Run 20-status.sh and 23-find-errors.sh, then 14-after-deploy.sh"
    ;;
esac
