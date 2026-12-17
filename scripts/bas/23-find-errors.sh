#!/usr/bin/env bash
# JOD-MENU: Debug | Find errors in one saved log (scoped; never a mixed recent log)
# JOD-ARGS: path to a saved log file (empty = newest saved log)
# Usage: 23-find-errors.sh [logfile] [run-or-task-id]
# Reads ONE saved log file only. If the file's own header names a run/task id, or an id argument/env is
# given, only lines carrying that id are judged - an old error in a prior log, or another task's lines in
# the same stream, cannot condemn this run. With no saved log it falls back to a recent snapshot that is
# labelled HISTORICAL/UNSCOPED (it may mix runs) and never reported as a current verdict.
set -uo pipefail
. "$(dirname "${BASH_SOURCE[0]}")/common.sh"
src="${1:-}"
scope="${2:-${JOD_CURRENT_TASK_ID:-${JOD_CURRENT_RUN_ID:-}}}"
scope_label=""
tmp=""; historical=0
if [ -n "$src" ]; then
  scope_label="explicit file $src"
elif [ -n "${JOD_ATTEMPT_LOG:-}" ] && [ -f "${JOD_ATTEMPT_LOG:-}" ]; then
  src="$JOD_ATTEMPT_LOG"; scope_label="current attempt log $src"
else
  src="$(latest_log)"
  if [ -n "$src" ]; then scope_label="newest saved log $src (HISTORICAL CANDIDATE - confirm its header run_id/started_utc matches the run you mean)"; historical=1; fi
fi
if [ -z "$src" ]; then
  require_cf; tmp="$(mktemp)"; cf logs "$JOD_SRV_APP" --recent > "$tmp" 2>&1; src="$tmp"
  scope_label="HISTORICAL recent-log snapshot (unscoped; may mix runs)"
  historical=1
fi
[ -f "$src" ] || die "No such file: $src"
say "Reading $scope_label ($(wc -l < "$src") lines)"
header="$(grep -E '^(JOD-ATTEMPT|run_id=|started_utc=|environment=|git_sha=|deployed_version=|script=)' "$src" | head -n 8 || true)"
if [ -n "$header" ]; then step "Header of this log (which run this is)"; printf '%s\n' "$header"; fi
# Default scope: the run/task id named in this file's own header, when lines carry it.
if [ -z "$scope" ] && [ -n "$header" ]; then
  hdr_id="$(printf '%s\n' "$header" | sed -n 's/^run_id=//p' | head -n 1)"
  if [ -n "$hdr_id" ] && grep -Fq "$hdr_id" "$src"; then scope="$hdr_id"; scope_label="$scope_label, scoped to header run_id $hdr_id"; fi
fi
work="$src"; scoped_tmp=""
if [ -n "$scope" ]; then
  scoped_tmp="$(mktemp)"
  grep -F "$scope" "$src" > "$scoped_tmp" || true
  if [ ! -s "$scoped_tmp" ]; then
    say "Scoped to $scope in $src: no lines carry that id, so no other run's errors are reported as its errors."
    final_summary MISSING-RESULT scoped-log "no lines for $scope in $src." "not applicable (read-only)" "Check the id (header above, or 20-status.sh), or stream the log before the run with 22-logs-start.sh."
    [ -n "$scoped_tmp" ] && rm -f "$scoped_tmp"; [ -n "$tmp" ] && rm -f "$tmp"; exit 1
  fi
  work="$scoped_tmp"
  say "Scoped to $scope: findings below are from its lines only."
fi
outcome="$(classify_content "$work")"
step "Problems (from this log/scope only, last 30)"
grep -E "$ERROR_PATTERN" "$work" | tail -n 30 | cut -c1-400 || true
step "Run steps (from this log/scope only, last 15)"
grep -E 'jod_event":"run\.(start|end|measure)' "$work" | tail -n 15 | cut -c1-300 || true
step "Memory: highest rss_mb seen in this log/scope (the app has 512 MB; a task has 4 GB)"
grep -o '"rss_mb":[0-9.]*' "$work" | cut -d: -f2 | sort -n | tail -n 1 | sed 's/^/  /' || true
[ -n "$scoped_tmp" ] && rm -f "$scoped_tmp"
[ -n "$tmp" ] && rm -f "$tmp"
if [ "$historical" = "1" ]; then
  echo; say "Outcome (historical/unscoped log only, NOT a current-run verdict): $outcome"
  echo "To judge the current run, stream its log first (22-logs-start.sh) and pass that one file here."
fi
echo; say "Outcome (this log/scope only): $outcome"
case "$outcome" in
  CRASHED) exit 1 ;;
  FAILED) exit 1 ;;
  PARTIAL) exit 3 ;;
  *) exit 0 ;;
esac
