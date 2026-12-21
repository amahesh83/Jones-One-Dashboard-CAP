#!/usr/bin/env bash
# JOD-MENU: Check | Pre-deploy checks (read-only, nothing is changed)
# Mirrors docs/runbooks/jod-dev-redeploy-preflight.md section 2 and pre-run-checklist.md where a terminal can check it.
set -uo pipefail
. "$(dirname "${BASH_SOURCE[0]}")/common.sh"
fails=0
pass() { ok "$1"; }
fail() { printf '%s\n' "${R}FAIL${N} $1"; fails=$((fails+1)); }

git fetch -q origin main 2>/dev/null || warn "git fetch failed (open a NEW terminal if you see ECONNREFUSED ...vscode-git...sock)"
[ "$(git rev-parse --abbrev-ref HEAD)" = main ] && pass "On branch main" || fail "Not on main: $(git rev-parse --abbrev-ref HEAD)"
[ -z "$(git status --porcelain)" ] && pass "Working tree clean" || fail "Uncommitted changes (git status)"
if git rev-parse origin/main >/dev/null 2>&1; then
  [ "$(git rev-parse HEAD)" = "$(git rev-parse origin/main)" ] && pass "Same commit as origin/main ($(head_sha))" \
    || fail "HEAD $(head_sha) differs from origin/main $(git rev-parse --short=12 origin/main): run 10-update-code.sh"
fi
want="$(cat .node-version 2>/dev/null | tr -d 'v\r\n')"; have="$(node -v 2>/dev/null | tr -d 'v')"
[ "${want%%.*}" = "${have%%.*}" ] && pass "Node $have (repository wants $want)" || fail "Node $have, repository wants $want"
command -v mbt >/dev/null && pass "mbt found" || fail "mbt not installed"
[ -f "$JOD_MTAEXT" ] && pass "$JOD_MTAEXT present" || fail "$JOD_MTAEXT missing"
if [ -f "$JOD_MTAEXT" ]; then
  grep -q '"load"' "$JOD_MTAEXT" && pass "mtaext has jod.load" || warn "mtaext has no jod.load: a run would publish nothing (pre-run-checklist row 3)"
  grep -q 'REPLACE_ME' "$JOD_MTAEXT" && fail "mtaext still has REPLACE_ME placeholders"
fi
if [ -f "$JOD_MTAR" ] && [ -f mta_archives/BUILT_FROM.txt ]; then
  built="$(awk '{print $1}' mta_archives/BUILT_FROM.txt)"
  [ "$built" = "$(head_sha)" ] && pass "Archive built from this commit" || fail "Stale archive: built from $built, code is $(head_sha). Run 12-build.sh to rebuild"
else warn "No archive built yet"; fi
[ -f mta_archives/jod_1.0.0.previous.mtar ] && pass "Previous archive kept (for rollback)" || warn "No previous archive kept yet"
if cf apps >/dev/null 2>&1; then
  [ "$(cf_space)" = "$JOD_CF_SPACE" ] && pass "cf targets $JOD_CF_SPACE" || fail "cf targets '$(cf_space)', expected $JOD_CF_SPACE"
else fail "cf not logged in (01-cf-login.sh)"; fi

echo
[ "$fails" -eq 0 ] && ok "Ready to deploy (still check the READY FOR REDEPLOY note on issue #58 for this commit)." || die "$fails check(s) failed."
