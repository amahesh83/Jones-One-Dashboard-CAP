#!/usr/bin/env bash
# JOD-MENU: Deploy | 5. Check the deploy worked (read-only)
# jod-dev-redeploy-preflight.md section 5: apps started, database task SUCCEEDED, bootstrap line, "/" answers.
set -uo pipefail
. "$(dirname "${BASH_SOURCE[0]}")/common.sh"
require_cf

step "Apps"
cf apps
step "Database deploy task (latest must be SUCCEEDED)"
cf tasks "$JOD_DB_DEPLOYER_APP" 2>&1 | head -n 8
step "App log: start-up and admin bootstrap (last lines)"
cf logs "$JOD_SRV_APP" --recent 2>&1 | grep -E -i 'Bootstrap|jod_event":"app.start|jod.admins|ERR_|Error:' | tail -n 10 || true
step "Route answers (no sign-in)"
route="$(cf app "$JOD_APPROUTER_APP" 2>/dev/null | awk '/^routes:/ {print $2}')"
if [ -n "$route" ] && command -v curl >/dev/null; then
  for p in / /index.html; do printf '%s%s -> ' "$route" "$p"; curl -s -o /dev/null -m 20 -w '%{http_code}\n' "https://$route$p" || echo "no answer"; done
  echo "Expected: / is 302, /index.html is 200. A 5xx or no answer means the app is not up: 20-status.sh and 23-find-errors.sh."
else warn "Could not read the route."; fi
echo
echo "By hand: sign in as an admin in a fresh browser tab; /odata/v4/information/ must answer 200."
