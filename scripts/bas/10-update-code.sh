#!/usr/bin/env bash
# JOD-MENU: Deploy | 1. Get the latest code (git pull)
# Moves aside an untracked approuter/package-lock.json (it blocked the pull once). git asks you to approve a GitHub device code in a browser tab.
set -euo pipefail
. "$(dirname "${BASH_SOURCE[0]}")/common.sh"

branch="$(git rev-parse --abbrev-ref HEAD)"
[ "$branch" = main ] || { warn "You are on '$branch', not main."; confirm "Pull this branch anyway?"; }
[ -z "$(git status --porcelain --untracked-files=no)" ] || die "Tracked files are modified. Look at 'git status' first."
if [ -f approuter/package-lock.json ] && ! git ls-files --error-unmatch approuter/package-lock.json >/dev/null 2>&1; then
  mv approuter/package-lock.json "approuter/package-lock.json.moved-$(date +%s)"
  warn "Moved an untracked approuter/package-lock.json aside."
fi
before="$(head_sha)"
git pull --ff-only || die "git pull failed. If it says ECONNREFUSED ...vscode-git...sock, close this terminal and open a NEW one (+). Approve the GitHub device-code tab when it appears."
ok "Commit $before -> $(head_sha)"
git log -5 --format='  %h %s'
echo "Next: 11-install.sh (always after a pull)."
