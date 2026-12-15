#!/usr/bin/env bash
# JOD-MENU: Debug | Find errors in the saved log (or the recent log)
# JOD-ARGS: path to a saved log file (empty = newest)
# Usage: 23-find-errors.sh [logfile]. Without a file: newest saved log, else the recent app log.
set -uo pipefail
. "$(dirname "${BASH_SOURCE[0]}")/common.sh"
src="${1:-$(latest_log)}"
tmp=""
if [ -z "$src" ]; then
  require_cf; tmp="$(mktemp)"; cf logs "$JOD_SRV_APP" --recent > "$tmp" 2>&1; src="$tmp"
  warn "No saved log. Reading the recent log only (short)."
fi
[ -f "$src" ] || die "No such file: $src"
say "Reading $src ($(wc -l < "$src") lines)"
step "Problems (last 30)"
grep -E "$ERROR_PATTERN" "$src" | tail -n 30 | cut -c1-400 || true
step "Run steps (last 15)"
grep -E 'jod_event":"run\.(start|end|measure)' "$src" | tail -n 15 | cut -c1-300 || true
step "Memory: highest rss_mb seen (the app has 512 MB; a task has 4 GB)"
grep -o '"rss_mb":[0-9.]*' "$src" | cut -d: -f2 | sort -n | tail -n 1 | sed 's/^/  /' || true
[ -n "$tmp" ] && rm -f "$tmp"
echo; echo "To ask for help, paste the Problems block above (it has no row data)."
