#!/usr/bin/env bash
# JOD-MENU: Debug | Run lint, type check and tests here (about 1 to 3 minutes)
# Same commands CI uses. Local only, touches no system.
set -uo pipefail
. "$(dirname "${BASH_SOURCE[0]}")/common.sh"
need npm
npm run lint && npm run typecheck && npm test
code=$?
[ $code -eq 0 ] && ok "All checks passed" || die "A check failed (see above)."
