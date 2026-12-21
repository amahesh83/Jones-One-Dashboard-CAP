#!/usr/bin/env bash
# JOD-MENU: Deploy | 3. Build the archive (mbt build)
# Keeps the last archive as jod_1.0.0.previous.mtar (rollback) and records which commit the new one came from.
set -euo pipefail
. "$(dirname "${BASH_SOURCE[0]}")/common.sh"
need mbt
[ -d node_modules ] || die "node_modules is missing. Run 11-install.sh first."
[ -z "$(git status --porcelain --untracked-files=no)" ] || warn "Tracked files are modified: the archive will not match the commit."
mkdir -p mta_archives
if [ -f mta_archives/BUILT_FROM.txt ] && [ "$(awk '{print $1}' mta_archives/BUILT_FROM.txt)" = "$(head_sha)" ]; then
  warn "The current archive is already from commit $(head_sha): keeping the earlier previous archive (a rollback needs an older build)."
elif [ -f "$JOD_MTAR" ]; then cp -f "$JOD_MTAR" mta_archives/jod_1.0.0.previous.mtar; ok "Kept the old archive as jod_1.0.0.previous.mtar"; fi
mbt build
[ -f "$JOD_MTAR" ] || die "mbt finished but $JOD_MTAR is missing."
echo "$(head_sha) $(date -u +%Y-%m-%dT%H:%M:%SZ)" > mta_archives/BUILT_FROM.txt
ls -l --time-style=long-iso "$JOD_MTAR" | awk '{print "Archive:", $5, "bytes"}'
ok "Built from commit $(head_sha)."
echo "Next step: Run 13-deploy.sh (after 02-preflight.sh)."
