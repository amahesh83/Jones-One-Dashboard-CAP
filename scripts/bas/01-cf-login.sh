#!/usr/bin/env bash
# JOD-MENU: Check | Log in to Cloud Foundry (you paste the passcode)
# The one-time passcode is typed or pasted by you when cf asks. It is never read, stored or logged here.
set -uo pipefail
. "$(dirname "${BASH_SOURCE[0]}")/common.sh"
need cf

if cf apps >/dev/null 2>&1 && [ "$(cf_space)" = "$JOD_CF_SPACE" ]; then
  ok "Already logged in."; cf target; exit 0
fi

args=(login --sso)
[ -n "${JOD_CF_API:-}" ] && args+=(-a "$JOD_CF_API")
[ -n "${JOD_CF_ORG:-}" ] && args+=(-o "$JOD_CF_ORG")
args+=(-s "$JOD_CF_SPACE")
say "cf ${args[*]}"
echo "cf prints a link. Open it, sign in, copy the one-time passcode and paste it below."
echo "(First time only: put JOD_CF_API and JOD_CF_ORG in scripts/bas/.env so cf does not ask. No passwords there.)"
cf "${args[@]}" || die "Login failed."
[ "$(cf_space)" = "$JOD_CF_SPACE" ] && ok "Targeting $JOD_CF_SPACE" || die "Logged in, but the space is not $JOD_CF_SPACE."
