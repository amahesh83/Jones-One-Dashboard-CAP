#!/usr/bin/env bash
# JOD-MENU: Check | What would a deploy change? (archive vs HEAD, read-only)
# Compares the archive's BUILT_FROM.txt commit with HEAD and prints the commits and diff --stat
# between them. Read-only: no cf, no SAP, changes nothing.
set -uo pipefail
. "$(dirname "${BASH_SOURCE[0]}")/common.sh"
built_file="$ROOT/mta_archives/BUILT_FROM.txt"
if [ ! -f "$built_file" ]; then
  say "No archive build record: mta_archives/BUILT_FROM.txt is missing, so there is nothing to compare with HEAD."
  echo "Build one with 12-build.sh."
  exit 0
fi
built="$(awk '{print $1}' "$built_file")"
if [ -z "$built" ]; then
  say "mta_archives/BUILT_FROM.txt is empty, so the archive's commit is unknown."
  echo "Build one with 12-build.sh."
  exit 0
fi
if ! [[ "$built" =~ ^[0-9a-f]{7,40}$ ]]; then
  say "BUILT_FROM.txt starts with '$built', which is not a git commit id, so the archive's commit is unknown."
  echo "Build one with 12-build.sh."
  exit 0
fi
if ! git cat-file -e "${built}^{commit}" 2>/dev/null; then
  say "The archive says it was built from commit $built, but git does not know that commit in this checkout."
  echo "Run 10-update-code.sh (git pull), or rebuild with 12-build.sh."
  exit 0
fi
head="$(head_sha)"
if [ "$built" = "$head" ]; then
  ok "The archive matches HEAD ($head). A deploy would deploy exactly the current code."
  exit 0
fi
if ! git merge-base --is-ancestor "$built" HEAD 2>/dev/null; then
  if git merge-base --is-ancestor HEAD "$built" 2>/dev/null; then
    say "The archive was built from commit $built, which is AHEAD of HEAD $head: the archive has code that is not in this checkout, so nothing newer is waiting here."
  else
    say "The archive was built from commit $built, which has DIVERGED from HEAD $head (neither is an ancestor of the other), so there is no simple list of changes a deploy would bring."
  fi
  echo "Check the branch/commit you are on, or rebuild with 12-build.sh."
  echo
  step "Differences between the archive commit and HEAD (diff --stat)"
  git --no-pager diff --stat "$built" HEAD || true
  echo
  echo "Archive build record: $(cat "$built_file")"
  exit 0
fi
say "The archive is from commit $built; the code is now HEAD $head. A deploy would bring these changes:"
step "Commits from $built to HEAD"
git --no-pager log --oneline "$built..HEAD" || true
step "Files changed from $built to HEAD (diff --stat)"
git --no-pager diff --stat "$built" HEAD || true
echo
echo "To deploy the current code instead, run 12-build.sh to rebuild."
echo "Archive build record: $(cat "$built_file")"
