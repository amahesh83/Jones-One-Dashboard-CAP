#!/usr/bin/env bash
# JOD-MENU: Debug | Find errors in one saved log (scoped; never a mixed recent log)
# JOD-ARGS: path to a saved log file (empty = newest saved log)
# Usage: 23-find-errors.sh [logfile] [task-id|task-name|run-id]
# Reads ONE saved log file only, and judges only that file (a fresh attempt log is its own scope).
# Scoping matches real CF v8 shapes: a NUMERIC task id is resolved by EXACT first-column match against
# a `cf tasks` row found in the same file (or a live `cf tasks` when available) to the task NAME, then
# scoped to `[APP/TASK/<name>/0]` lines at/after that row's start; a task name scopes by that prefix;
# any other id scopes by literal text in body lines. The file's own header run_id is used as an auto
# scope ONLY when it also occurs in body lines - excluding both the `run_id=` header line AND the
# final_summary footer lines (`Run ID: <id>`, `Attempt log: <path>`) that every completed attempt log
# carries, so a finished attempt log is never reduced to header+footer with its body filtered out.
# An EXPLICIT scope always wins: the whole-file safety net below applies only to the auto/unscoped
# case, and an explicit scope with no outcome marker reports UNKNOWN for that scope only (another
# task's error in the same file is never borrowed). With no saved log it falls back to a recent snapshot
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

work="$src"; scoped_tmp=""
no_scoped_lines() { # detail hint
  say "Scoped to $scope in $src: no body lines carry that scope, so no other run's errors are reported as its errors."
  final_summary MISSING-RESULT scoped-log "$1" "not applicable (read-only)" "$2"
  [ -n "$scoped_tmp" ] && rm -f "$scoped_tmp"; [ -n "$tmp" ] && rm -f "$tmp"; exit 1
}
apply_scope() { # label: build scoped_tmp from the current scope resolution; $work becomes it or exit
  scoped_tmp="$(mktemp)"
  "$@" > "$scoped_tmp" || true
  if [ ! -s "$scoped_tmp" ]; then
    no_scoped_lines "no lines for scope $scope in $src." "Check the id (header above, or 20-status.sh), or stream the log before the run with 22-logs-start.sh."
  fi
  work="$scoped_tmp"
  say "Scoped to $scope ($scope_label): findings below are from its lines only."
}

explicit_scope=0; [ -n "$scope" ] && explicit_scope=1
if [ -n "$scope" ]; then
  case "$scope" in
    *[!0-9]*)
      if grep -Fq "[APP/TASK/$scope/0]" "$src"; then
        scope_label="task name $scope"
        apply_scope filter_task_log_lines "$src" "$scope" ""
      else
        scope_label="literal id $scope in body lines"
        apply_scope grep -F "$scope" "$src"
      fi
      ;;
    *)
      # Numeric task id: resolve to the name-keyed prefix via an exact cf tasks row. Never substring-grep.
      rows_file="$src"; row_tmp=""
      row="$(task_row_by_id "$src" "$scope" || true)"
      if [ -z "$row" ] && command -v cf >/dev/null 2>&1; then
        row_tmp="$(mktemp)"
        if cf tasks "$JOD_SRV_APP" > "$row_tmp" 2>&1; then row="$(task_row_by_id "$row_tmp" "$scope" || true)"; rows_file="$row_tmp"; fi
      fi
      if [ -z "$row" ]; then
        [ -n "$row_tmp" ] && rm -f "$row_tmp"
        no_scoped_lines "no cf tasks row with id $scope in $src (exact first-column match) and none could be read live, so its name-keyed log lines cannot be identified without substring guessing." "Use the task name (from 20-status.sh / 27-task-status.sh), or pass the log saved by 27-task-status.sh which contains the cf tasks snapshot."
      fi
      tname="$(task_name_of_line "$row")"; tstart="$(task_start_epoch_of_line "$row")"
      tend=""; [ -n "$tstart" ] && tend="$(task_next_start "$rows_file" "$tstart")"
      [ -n "$row_tmp" ] && rm -f "$row_tmp"
      scope_label="task $scope (name $tname)"
      apply_scope filter_task_log_lines "$src" "$tname" "$tstart" "$tend"
      ;;
  esac
elif [ -n "$header" ]; then
  # Auto-scope only when the header run_id occurs in BODY lines: exclude the `run_id=` header line
  # AND the final_summary footer (`Run ID: <id>` / `Attempt log: <path>`, appended to every completed
  # attempt log by final_summary in common.sh). Matching either would trivially succeed and filter
  # the whole body out (an attempt log's own errors/outcome lost).
  hdr_id="$(printf '%s\n' "$header" | sed -n 's/^run_id=//p' | head -n 1)"
  # Single awk pass (never filter-then-quiet-grep in a pipeline): under pipefail a log larger than the
  # pipe buffer made grep -Fq exit early, grep -v died with SIGPIPE (141), and auto-scope was
  # silently skipped. awk reads the file itself, so there is no pipeline to break.
  if [ -n "$hdr_id" ] && awk -v id="$hdr_id" '
    /^run_id=/ || /^Run ID:/ || /^Attempt log:/ { next }
    index($0, id) { found = 1; exit }
    END { exit(found ? 0 : 1) }
  ' "$src"; then
    scope="$hdr_id"; scope_label="$scope_label, scoped to header run_id $hdr_id (also present in body lines)"
    apply_scope grep -F "$scope" "$src"
  fi
fi

outcome="$(classify_content "$work")"
findings_from="this log/scope only"
# Safety net (auto/unscoped ONLY): never report empty/UNKNOWN/0 when this file's body contains errors.
# An EXPLICIT scope wins over it: if the explicitly scoped lines carry no outcome marker, report
# UNKNOWN for that scope with an explicit note - another task's/run's error elsewhere in the same
# file is never borrowed and reported as this scope's outcome.
if [ "$outcome" = "UNKNOWN" ] && [ "$explicit_scope" = "1" ]; then
  say "Scoped to $scope: the scoped lines carry no recognised outcome marker, so the outcome is UNKNOWN for this scope only. Errors belonging to other tasks/runs in this file are not borrowed as this scope's errors."
elif [ "$outcome" = "UNKNOWN" ] && grep -Eq "$ERROR_PATTERN" "$src"; then
  say "The scoped lines carry no outcome, but this file's body contains errors: judging the whole file so they are not hidden."
  work="$src"; outcome="$(classify_content "$work")"; findings_from="the whole file (auto/unscoped fallback above)"
fi
step "Problems (from $findings_from, last 30)"
grep -E "$ERROR_PATTERN" "$work" | tail -n 30 | cut -c1-400 || true
step "Run steps (from $findings_from, last 15)"
grep -E 'jod_event":"run\.(start|end|measure)' "$work" | tail -n 15 | cut -c1-300 || true
step "Memory: highest rss_mb seen in $findings_from (the app has 512 MB; a task has 4 GB)"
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
