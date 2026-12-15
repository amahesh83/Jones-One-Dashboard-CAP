#!/usr/bin/env bash
# JOD-MENU: Check | Where am I? (branch, tools, cf target, archive)
# Read-only. Shows what you are about to deploy and from where.
set -uo pipefail
. "$(dirname "${BASH_SOURCE[0]}")/common.sh"

step "Code"
echo "Branch: $(git rev-parse --abbrev-ref HEAD)   Commit: $(head_sha)   $(git log -1 --format=%cd --date=short)"
if [ -n "$(git status --porcelain)" ]; then warn "Uncommitted changes:"; git status --short; else ok "Working tree clean"; fi

step "Tools"
printf 'node %s | npm %s | ' "$(node -v 2>/dev/null || echo missing)" "$(npm -v 2>/dev/null || echo missing)"
printf 'mbt %s | cf %s\n' "$(mbt --version 2>/dev/null | head -n 1 || echo missing)" "$(cf version 2>/dev/null | head -n 1 || echo missing)"
echo "Repository wants Node: $(cat .node-version 2>/dev/null || echo '?')"

step "Cloud Foundry"
if cf apps >/dev/null 2>&1; then cf target; else warn "cf is not logged in. Run 01-cf-login.sh"; fi

step "Deploy files"
[ -f "$JOD_MTAEXT" ] && ok "$JOD_MTAEXT exists (never edited by these scripts)" || warn "$JOD_MTAEXT is missing: a deploy needs it"
if [ -f "$JOD_MTAR" ]; then
  ls -l --time-style=long-iso "$JOD_MTAR" | awk '{print "Archive:", $5, "bytes,", $6, $7}'
  [ -f mta_archives/BUILT_FROM.txt ] && echo "Built from: $(cat mta_archives/BUILT_FROM.txt)"
else warn "No archive yet. Run 12-build.sh"; fi
