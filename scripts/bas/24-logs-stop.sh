#!/usr/bin/env bash
# JOD-MENU: Debug | Stop saving the app log
# Stops only the stream that 22-logs-start.sh started (process id kept in the log folder).
set -uo pipefail
. "$(dirname "${BASH_SOURCE[0]}")/common.sh"
pidfile="$JOD_LOG_DIR/stream.pid"
[ -f "$pidfile" ] || { ok "No stream was started by these scripts."; exit 0; }
pid="$(cat "$pidfile")"
if kill -0 "$pid" 2>/dev/null && ps -p "$pid" -o args= | grep -q 'cf logs'; then kill "$pid"; ok "Stopped process $pid"; else ok "It was not running."; fi
rm -f "$pidfile"
echo "Log kept: $(latest_log)"
