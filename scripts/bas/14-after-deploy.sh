#!/usr/bin/env bash
# JOD-MENU: Deploy | 5. Check the deploy worked (read-only)
# jod-dev-redeploy-preflight.md section 5: apps started, database task SUCCEEDED, bootstrap line, "/" answers.
# Every check is against a snapshot saved in a FRESH attempt log taken before the checks, and every failed
# or missing check fails this script (non-zero) with a simple summary. A 5xx/no answer is unhealthy; the
# recent-log check is a presence check only (its snapshot is unscoped, so it is never a run verdict).
set -uo pipefail
. "$(dirname "${BASH_SOURCE[0]}")/common.sh"
require_cf
begin_attempt after-deploy "health checks" "14-after-deploy.sh"
reasons=""; stopped_at=""
note_fail() { # step why
  [ -n "$stopped_at" ] || stopped_at="$1"
  reasons="${reasons:+$reasons }$2"
  warn "FAILED check ($1): $2"
}
apps_tmp="$(mktemp)"; tasks_tmp="$(mktemp)"; logs_tmp="$(mktemp)"
step "Apps"
cf apps > "$apps_tmp" 2>&1; call_status=$?
cat "$apps_tmp" >> "$JOD_ATTEMPT_LOG"
if [ "$call_status" -ne 0 ]; then note_fail apps "cf apps exited $call_status."; else
  for app in "$JOD_SRV_APP" "$JOD_APPROUTER_APP"; do
    if awk -v a="$app" '$1 == a && /started/ {found=1} END {exit !found}' "$apps_tmp"; then ok "$app started";
    else note_fail apps "$app is not shown started in cf apps."; fi
  done
fi
step "Database deploy task (latest must be SUCCEEDED)"
cf tasks "$JOD_DB_DEPLOYER_APP" > "$tasks_tmp" 2>&1; call_status=$?
cat "$tasks_tmp" >> "$JOD_ATTEMPT_LOG"
if [ "$call_status" -ne 0 ]; then note_fail database-task "cf tasks for $JOD_DB_DEPLOYER_APP exited $call_status."; else
  db_line="$(latest_task_line "$tasks_tmp" || true)"
  db_state="$(task_state_of "$db_line")"
  echo "Current (latest) $JOD_DB_DEPLOYER_APP task: ${db_line:-none found}"
  [ "$db_state" = "SUCCEEDED" ] || note_fail database-task "the latest $JOD_DB_DEPLOYER_APP task is '${db_state:-missing}', expected SUCCEEDED - the new tables may not be there."
fi
step "App log: start-up and admin bootstrap (presence check in a recent snapshot)"
cf logs "$JOD_SRV_APP" --recent > "$logs_tmp" 2>&1; call_status=$?
cat "$logs_tmp" >> "$JOD_ATTEMPT_LOG"
if [ "$call_status" -ne 0 ]; then note_fail bootstrap "cf logs exited $call_status."
elif grep -Eq 'Bootstrap|jod_event":"app.start|jod.admins' "$logs_tmp"; then ok "start-up/bootstrap line present in the recent snapshot";
else note_fail bootstrap "missing result: no Bootstrap/app.start line in the recent log snapshot (it may have rotated out - start 22-logs-start.sh before the next deploy)."; fi
step "Route answers (no sign-in)"
cf_app_tmp="$(mktemp)"
cf app "$JOD_APPROUTER_APP" > "$cf_app_tmp" 2>&1; cf_app_status=$?
route="$(awk '/^routes:/ {print $2}' "$cf_app_tmp")"
{ echo "--- cf app $JOD_APPROUTER_APP route lookup (exit $cf_app_status, this attempt) ---"; cat "$cf_app_tmp"; } >> "$JOD_ATTEMPT_LOG"
printf 'route lookup: %s -> %s (cf app exit %s)\n' "$JOD_APPROUTER_APP" "${route:-<none>}" "$cf_app_status" >> "$JOD_ATTEMPT_LOG"
rm -f "$cf_app_tmp"
curl_bin="${JOD_CURL_BIN:-curl}" # JOD_CURL_BIN exists only so the synthetic tests can substitute a stand-in curl.
if [ -z "$route" ]; then note_fail route "could not read the $JOD_APPROUTER_APP route from cf app.";
elif ! command -v "$curl_bin" >/dev/null; then note_fail route "curl is not installed, so the route cannot be checked.";
else
  for p in / /index.html; do
    code="$("$curl_bin" -s -o /dev/null -m 20 -w '%{http_code}' "https://$route$p")"; curl_status=$?
    printf '%s%s -> %s\n' "$route" "$p" "$code"
    printf 'curl %s%s -> %s (curl exit %s)\n' "$route" "$p" "$code" "$curl_status" >> "$JOD_ATTEMPT_LOG"
    if [ "$curl_status" -ne 0 ] || [ "$code" = "000" ]; then note_fail route "$p gave no answer (curl exit $curl_status, code $code) - the app is not up.";
    elif [ "${code#5}" != "$code" ]; then note_fail route "$p answered $code (5xx) - the app is unhealthy.";
    elif [ "$p" = "/" ] && [ "$code" != "302" ]; then warn "Note: / answered $code, expected 302 to sign-in. Not fatal by itself; sign-in below is the real check.";
    elif [ "$p" = "/index.html" ] && [ "$code" != "200" ]; then warn "Note: /index.html answered $code, expected 200. Not fatal by itself; sign-in below is the real check."; fi
  done
fi
rm -f "$apps_tmp" "$tasks_tmp" "$logs_tmp"
echo
if [ -n "$reasons" ]; then
  final_summary FAILED "$stopped_at" "$reasons" "NOT CONFIRMED - the new version must not be trusted as serving. The previous version may still be live, or none may be; 20-status.sh shows the truth." "Run 20-status.sh, then 23-find-errors.sh on the saved log from 22-logs-start.sh; fix the cause, redeploy, and run this check again."
  exit 1
fi
final_summary SUCCESS none "apps started, latest database deploy task SUCCEEDED, bootstrap line present, route answers not 5xx." "confirmed serving by these checks (the sign-in check below still applies)" "Sign in as an admin in a fresh browser tab; /odata/v4/information/ must answer 200."
echo "By hand: sign in as an admin in a fresh browser tab; /odata/v4/information/ must answer 200."
