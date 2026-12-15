#!/usr/bin/env bash
# JOD-MENU: Debug | Start saving the app log to a file (do this before a run)
# cf logs keeps only a few lines, so a crash reason is lost unless you stream it. Runs in the background; stop it with 24-logs-stop.sh.
set -euo pipefail
. "$(dirname "${BASH_SOURCE[0]}")/common.sh"
require_cf
mkdir -p "$JOD_LOG_DIR"
pidfile="$JOD_LOG_DIR/stream.pid"
if [ -f "$pidfile" ] && kill -0 "$(cat "$pidfile")" 2>/dev/null; then
  ok "Already streaming (process $(cat "$pidfile")) to $(latest_log)"; exit 0
fi
file="$JOD_LOG_DIR/jod-srv-$(date -u +%Y%m%d-%H%M%S).log"
nohup cf logs "$JOD_SRV_APP" > "$file" 2>&1 &
echo $! > "$pidfile"
sleep 3
kill -0 "$(cat "$pidfile")" 2>/dev/null || die "The log stream stopped at once. See $file"
ok "Saving the log to $file"
echo "Watch it:  tail -f $file     Errors only:  bash scripts/bas/23-find-errors.sh"
echo "The file grows for as long as the run lasts. It holds counts and names, no row data."
