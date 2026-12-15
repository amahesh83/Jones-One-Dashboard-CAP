#!/usr/bin/env bash
# JOD-MENU: Debug | Collect a debug bundle to paste to Claude (no secrets)
# Writes one text file: commit, apps, tasks, recent log problems, settings summary (admin ids hidden). Never `cf env`.
set -uo pipefail
. "$(dirname "${BASH_SOURCE[0]}")/common.sh"
require_cf
mkdir -p "$JOD_LOG_DIR"
out="$JOD_LOG_DIR/debug-bundle-$(date -u +%Y%m%d-%H%M%S).txt"
{
  echo "Commit $(head_sha) on $(git rev-parse --abbrev-ref HEAD), $(date -u +%FT%TZ)"
  [ -f mta_archives/BUILT_FROM.txt ] && echo "Archive built from: $(cat mta_archives/BUILT_FROM.txt)"
  bash "$BAS_DIR/20-status.sh" 2>&1 | sed 's/\x1b\[[0-9;]*m//g'
  bash "$BAS_DIR/23-find-errors.sh" 2>&1 | sed 's/\x1b\[[0-9;]*m//g'
  bash "$BAS_DIR/25-check-config.sh" 2>&1
} > "$out"
ok "Written: $out ($(wc -l < "$out") lines)"
echo "Open it, read it once, then paste it into the thread."
