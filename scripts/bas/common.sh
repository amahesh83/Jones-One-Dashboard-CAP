# Shared helpers for the BAS shortcut scripts. Sourced, never run on its own.
# Rules: no passwords, passcodes or tokens anywhere in these files; `cf env` is never printed whole
# (it contains the database password); nothing here touches the production subaccount.

BAS_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$BAS_DIR/../.." && pwd)"
cd "$ROOT" || exit 1

# Optional local settings (git ignores a file named .env): JOD_CF_API and JOD_CF_ORG only.
[ -f "$BAS_DIR/.env" ] && . "$BAS_DIR/.env"
# Fixed on purpose, set AFTER .env and the shell environment so neither can change them: these scripts only ever work in the
# test space, on these apps. Production has its own runbook (docs/runbooks/production-deploy-and-rollback.md).
JOD_CF_SPACE=jod-dev;               readonly JOD_CF_SPACE
JOD_SRV_APP=jod-srv;                readonly JOD_SRV_APP
JOD_APPROUTER_APP=jod-approuter;    readonly JOD_APPROUTER_APP
JOD_DB_DEPLOYER_APP=jod-db-deployer; readonly JOD_DB_DEPLOYER_APP
JOD_MTAR="mta_archives/jod_1.0.0.mtar"
JOD_MTAEXT="deploy/test.mtaext"
JOD_LOG_DIR="${JOD_LOG_DIR:-$HOME/jod-logs}"

if [ -t 1 ]; then B=$'\033[1m'; G=$'\033[32m'; R=$'\033[31m'; Y=$'\033[33m'; N=$'\033[0m'; else B=; G=; R=; Y=; N=; fi
say()  { printf '%s\n' "${B}$*${N}"; }
ok()   { printf '%s\n' "${G}OK${N}   $*"; }
warn() { printf '%s\n' "${Y}WARN${N} $*"; }
die()  { printf '%s\n' "${R}STOP${N} $*" >&2; exit 1; }
step() { printf '\n%s\n' "${B}== $* ==${N}"; }

need() { command -v "$1" >/dev/null 2>&1 || die "'$1' is not installed in this terminal."; }

# Ask for an explicit "yes". Anything else stops the script.
confirm() {
  printf '%s ' "${Y}$1${N} Type yes to go on:"
  read -r answer
  [ "$answer" = "yes" ] || die "Not confirmed, nothing was changed."
}

# Like confirm, but a decline first writes the standard final summary into this attempt's log
# (acting scripts must end with Result:/Stopped at:/... even when the user says no).
confirm_or_stop() { # prompt stopped-at why next
  printf '%s ' "${Y}$1${N} Type yes to go on:"
  local answer=""
  read -r answer || answer=""
  if [ "$answer" != "yes" ]; then
    final_summary REFUSED "$2" "$3" "unchanged - nothing was changed" "$4"
    exit 1
  fi
}

cf_space() { cf target 2>/dev/null | awk '/^space:/ {print $2}'; }

# Logged in, with a live token, and in the expected space. The passcode is pasted by you in 01-cf-login.sh.
require_cf() {
  need cf
  cf apps >/dev/null 2>&1 || die "cf is not logged in (or the login expired). Run 01-cf-login.sh first."
  local sp; sp="$(cf_space)"
  [ "$sp" = "$JOD_CF_SPACE" ] || die "cf is targeting space '$sp', expected '$JOD_CF_SPACE'. Run 01-cf-login.sh."
}

head_sha() { git rev-parse --short=12 HEAD 2>/dev/null || echo unknown; }

# The newest log file started by 22-logs-start.sh, if any.
latest_log() { ls -1t "$JOD_LOG_DIR"/jod-srv-*.log 2>/dev/null | head -n 1; }

# Words that mark a problem in the app log (CAP events are JSON lines with "level":"error" or "jod_event":"run.crash").
ERROR_PATTERN='"level":"error"|run\.crash|run\.lost-lock|Crashed:|Interrupted:|ERR_[A-Z_]+|Error:|out of memory|OOM|Exit status [1-9]|CRASHED|FAILED'

# --- trustworthy output (owner handover, 17 Dec) -------------------------------------------------------
# Every attempt gets a NEW log file (created empty by mktemp, never an old file reused or appended to),
# started BEFORE the action it captures, with one header: run id, UTC start, environment, exact git SHA
# and the deployed version from BUILT_FROM.txt. A script's own stream stays in its own file; historical
# logs are never mixed into it. Exit status is preserved through pipelines and tee (pipefail everywhere;
# callers read PIPESTATUS immediately, never pipe a deploy to tail).
set -o pipefail

jod_now_utc() { date -u +%Y-%m-%dT%H:%M:%SZ; }
jod_git_sha() { git rev-parse HEAD 2>/dev/null || printf 'unknown'; }
jod_built_from() {
  if [ -f "$ROOT/mta_archives/BUILT_FROM.txt" ]; then awk '{print $1}' "$ROOT/mta_archives/BUILT_FROM.txt"; fi
}

new_attempt_id() { printf '%s-%s-%s-%s\n' "$1" "$(date -u +%Y%m%dT%H%M%S)" "$$" "$RANDOM$RANDOM"; }

fresh_attempt_log() { # prefix -> path of a brand-new empty file in the log folder (never an existing file)
  mkdir -p "$JOD_LOG_DIR"
  mktemp "$JOD_LOG_DIR/$1-XXXXXXXX.log"
}

begin_attempt() { # prefix label script-name : fresh log + header, before the action. Sets JOD_ATTEMPT_*.
  JOD_ATTEMPT_ID="$(new_attempt_id "$1")"
  JOD_ATTEMPT_LOG="$(fresh_attempt_log "$1")"
  JOD_ATTEMPT_STARTED_UTC="$(jod_now_utc)"
  local built; built="$(jod_built_from)"
  [ -n "$built" ] || built="unknown (BUILT_FROM.txt absent)"
  {
    printf 'JOD-ATTEMPT header\n'
    printf 'run_id=%s\n' "$JOD_ATTEMPT_ID"
    printf 'started_utc=%s\n' "$JOD_ATTEMPT_STARTED_UTC"
    printf 'environment=space=%s app=%s\n' "$JOD_CF_SPACE" "$JOD_SRV_APP"
    printf 'git_sha=%s\n' "$(jod_git_sha)"
    printf 'deployed_version=%s\n' "$built"
    printf 'script=%s label=%s\n' "${3:-}" "$2"
  } > "$JOD_ATTEMPT_LOG"
  say "Attempt $JOD_ATTEMPT_ID - log: $JOD_ATTEMPT_LOG"
}

# Simple final output, not a stack trace: what stopped, why, whether last-good stayed live, what next.
# Appended to this attempt's own log (if any) and printed. Callers exit with the real status themselves.
final_summary() { # outcome stopped-at why last-good next
  local block
  block="$(printf 'Result: %s\nStopped at: %s\nWhy: %s\nLast-good: %s\nNext: %s' "$1" "$2" "$3" "$4" "$5")"
  [ -n "${JOD_ATTEMPT_ID:-}" ] && block="$(printf '%s\nRun ID: %s' "$block" "$JOD_ATTEMPT_ID")"
  [ -n "${JOD_ATTEMPT_LOG:-}" ] && block="$(printf '%s\nAttempt log: %s' "$block" "$JOD_ATTEMPT_LOG")"
  printf '%s\n' "$block"
  if [ -n "${JOD_ATTEMPT_LOG:-}" ]; then printf 'finished_utc=%s\n%s\n' "$(jod_now_utc)" "$block" >> "$JOD_ATTEMPT_LOG"; fi
}

# Words (in one attempt's own log only) that mark a crash or a partial result.
CRASH_PATTERN='run\.crash|Crashed:|CRASHED|out of memory|OOM|Exit status [1-9]'
PARTIAL_PATTERN='run\.partial|"outcome":"partial"|"status":"partial"'

# classify_outcome EXIT_CODE LOGFILE -> SUCCESS | PARTIAL | CRASHED | FAILED | REFUSED | TIMEOUT | MISSING-RESULT
classify_outcome() {
  local code="${1:-}" log="${2:-}" crash="" partial=""
  [ -n "$code" ] || { printf 'MISSING-RESULT\n'; return; }
  [ "$code" = "124" ] && { printf 'TIMEOUT\n'; return; }
  if [ -n "$log" ] && [ -f "$log" ]; then
    grep -Eq "$CRASH_PATTERN" "$log" && crash=1
    grep -Eq "$PARTIAL_PATTERN" "$log" && partial=1
  fi
  case "$code" in
    3) printf 'PARTIAL\n' ;;
    2) printf 'REFUSED\n' ;;
    0) if [ -n "$crash" ]; then printf 'CRASHED\n'; elif [ -n "$partial" ]; then printf 'PARTIAL\n'; else printf 'SUCCESS\n'; fi ;;
    *) if [ -n "$crash" ]; then printf 'CRASHED\n'; else printf 'FAILED\n'; fi ;;
  esac
}

# classify_content LOGFILE -> the same outcome from the log's own markers alone (no exit code known).
classify_content() {
  local log="$1"
  if grep -Eq "$CRASH_PATTERN" "$log"; then printf 'CRASHED\n';
  elif grep -Eq "$PARTIAL_PATTERN" "$log"; then printf 'PARTIAL\n';
  elif grep -Eq "$ERROR_PATTERN" "$log"; then printf 'FAILED\n';
  elif grep -Eq '"outcome":"success"|run\.success|"status":"success"|load\.published' "$log"; then printf 'SUCCESS\n';
  else printf 'UNKNOWN\n'; fi
}

# cf tasks rows: newest first. The FIRST data row is the current (latest) task; later rows are history
# and must never be reported as the current verdict. State words are the whole fields in the row.
TASK_STATE_RE='(^|[[:space:]])(PENDING|RUNNING|SUCCEEDED|FAILED|CANCELLED)([[:space:]]|$)'
latest_task_line() { awk -v re="$TASK_STATE_RE" '$0 ~ re {print; exit}' "$1"; }
task_state_of() { printf '%s\n' "$1" | grep -Eo "$TASK_STATE_RE" | head -n 1 | tr -d ' ' || true; }
task_id_of_line() { printf '%s\n' "$1" | awk '{print $1}'; }
has_active_task() { grep -Eq '(^|[[:space:]])(PENDING|RUNNING)([[:space:]]|$)' "$1"; }

# --- real CF CLI v8 task shapes (docs/field-evidence.md, 2026-12-17) ----------------------------------
# `cf run-task` prints a NUMERIC id (`task id:     3`, the task sequence id) and the task NAME; there is
# no GUID. `cf tasks` rows are `id name state start-time command` with a numeric first column, matched
# EXACTLY (awk '$1 == id') - never by substring, so id 2 cannot match a line merely containing the digit.
# Task log lines are keyed by the NON-UNIQUE task name: `<ts> [APP/TASK/<task-name>/0] OUT ...`.
# 26 therefore launches with a UNIQUE name per attempt, and log scoping below also applies the row's
# start time as a window, so an earlier same-name task's lines (e.g. a stale "Exit status 2") are
# excluded. Real `cf tasks` start times are RFC1123 (`Thu, 17 Dec 2026 10:00:00 UTC`; CLI v8.7.9
# `tasks_command.go` formats with `t.Format(time.RFC1123)`), NEVER ISO - so the window parses
# RFC1123 (ISO rows are still accepted, cheaply) and compares EPOCH seconds against each log
# line's own timestamp, whose UTC offset (`+0000`, `Z`, ...) is honoured. Pure bash/awk civil-date
# arithmetic below: no `date -d`, whose dialect differs between GNU/BSD/macOS.
task_row_by_id() { awk -v id="$2" -v re="$TASK_STATE_RE" '$1 == id && $0 ~ re {print; exit}' "$1"; }
task_row_by_name() { awk -v n="$2" -v re="$TASK_STATE_RE" '$2 == n && $0 ~ re {print; exit}' "$1"; }
task_name_of_line() { printf '%s\n' "$1" | awk '{print $2}'; }
task_name_row_id() { awk -v n="$2" -v re="$TASK_STATE_RE" '$2 == n && $0 ~ re {print $1; exit}' "$1"; }

# _jod_epoch Y M D H MIN S OFFSET_EAST_S -> epoch seconds (days-from-civil, Hinnant's algorithm).
_jod_epoch() {
  local y=$((10#$1)) mo=$((10#$2)) d=$((10#$3)) h=$((10#$4)) mi=$((10#$5)) s=$((10#$6)) off="${7:-0}"
  local yy=$y; [ "$mo" -le 2 ] && yy=$((yy - 1))
  local era=$(( yy >= 0 ? yy : yy - 399 )); era=$((era / 400))
  local yoe=$((yy - era * 400))
  local mp=$((mo > 2 ? mo - 3 : mo + 9))
  local doy=$(((153 * mp + 2) / 5 + d - 1))
  local doe=$((yoe * 365 + yoe / 4 - yoe / 100 + doy))
  local days=$((era * 146097 + doe - 719468))
  printf '%s\n' $((days * 86400 + h * 3600 + mi * 60 + s - off))
}

# jod_epoch_from_iso TS -> epoch seconds, or nothing. TS: YYYY-MM-DD[T ]HH:MM:SS[.frac][Z|+HHMM|+HH:MM].
jod_epoch_from_iso() {
  local ts="$1" zone="" off=0 sign=1 znum=""
  local re='^([0-9]{4})-([0-9]{2})-([0-9]{2})[T ]([0-9]{2}):([0-9]{2}):([0-9]{2})(\.[0-9]+)?(Z|[+-][0-9]{2}:?[0-9]{2})?[[:space:]]*$'
  if [[ $ts =~ $re ]]; then
    zone="${BASH_REMATCH[8]:-Z}"
    if [ "$zone" != "Z" ]; then
      [ "${zone:0:1}" = "-" ] && sign=-1
      znum="${zone:1}"; znum="${znum//:/}"
      off=$((sign * (10#${znum:0:2} * 3600 + 10#${znum:2:2} * 60)))
    fi
    _jod_epoch "${BASH_REMATCH[1]}" "${BASH_REMATCH[2]}" "${BASH_REMATCH[3]}" "${BASH_REMATCH[4]}" "${BASH_REMATCH[5]}" "${BASH_REMATCH[6]}" "$off"
  fi
}

# jod_epoch_from_rfc1123 TS -> epoch seconds, or nothing. TS: `Thu, 17 Dec 2026 10:00:00 UTC`
# (UTC/GMT, or a numeric +HHMM/-HHMM zone). This is the real `cf tasks` start-time shape.
jod_epoch_from_rfc1123() {
  local ts="$1" mon="" zone="" off=0 sign=1 znum=""
  local re='^[A-Z][a-z]{2},[[:space:]]([0-9]{2})[[:space:]]([A-Z][a-z]{2})[[:space:]]([0-9]{4})[[:space:]]([0-9]{2}):([0-9]{2}):([0-9]{2})[[:space:]](UTC|GMT|[+-][0-9]{4})$'
  if [[ $ts =~ $re ]]; then
    case "${BASH_REMATCH[2]}" in
      Jan) mon=01 ;; Feb) mon=02 ;; Mar) mon=03 ;; Apr) mon=04 ;; May) mon=05 ;; Jun) mon=06 ;;
      Jul) mon=07 ;; Aug) mon=08 ;; Sep) mon=09 ;; Oct) mon=10 ;; Nov) mon=11 ;; Dec) mon=12 ;;
      *) return 0 ;;
    esac
    zone="${BASH_REMATCH[7]}"
    case "$zone" in
      UTC|GMT) off=0 ;;
      *)
        [ "${zone:0:1}" = "-" ] && sign=-1
        znum="${zone:1}"
        off=$((sign * (10#${znum:0:2} * 3600 + 10#${znum:2:2} * 60)))
        ;;
    esac
    _jod_epoch "${BASH_REMATCH[3]}" "$mon" "${BASH_REMATCH[1]}" "${BASH_REMATCH[4]}" "${BASH_REMATCH[5]}" "${BASH_REMATCH[6]}" "$off"
  fi
}

# task_start_epoch_of_line LINE -> epoch seconds of the row's start time (RFC1123 first - the real
# shape - then ISO), or nothing. `task_start_of_line` is kept as an alias returning the same epoch.
task_start_epoch_of_line() {
  local line="$1" e="" rfc="" iso=""
  rfc="$(printf '%s\n' "$line" | grep -Eo '[A-Z][a-z]{2}, [0-9]{2} [A-Z][a-z]{2} [0-9]{4} [0-9]{2}:[0-9]{2}:[0-9]{2} (UTC|GMT|[+-][0-9]{4})' | head -n 1 || true)"
  [ -n "$rfc" ] && e="$(jod_epoch_from_rfc1123 "$rfc")"
  if [ -z "$e" ]; then
    iso="$(printf '%s\n' "$line" | grep -Eo '[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(Z|[+-][0-9]{2}:?[0-9]{2})?' | head -n 1 || true)"
    [ -n "$iso" ] && e="$(jod_epoch_from_iso "$iso")"
  fi
  [ -n "$e" ] && printf '%s\n' "$e"
  return 0
}
task_start_of_line() { task_start_epoch_of_line "$@"; }

# task_next_start TASKSFILE START_EPOCH -> earliest start (epoch) in the file strictly after START,
# or empty. An ISO start bound is converted first. Used as the exclusive upper bound of a task's
# log window: a same-name later task's lines (which a lower bound alone would still include when
# scoping an older task) start no earlier than it.
task_next_start() {
  local file="$1" start="$2" best="" line="" t=""
  case "$start" in *[!0-9-]*|'') start="$(jod_epoch_from_iso "$start")" ;; esac
  [ -n "$start" ] || return 0
  while IFS= read -r line || [ -n "$line" ]; do
    [[ $line =~ ^[0-9]+([[:space:]]|$) ]] || continue
    [[ $line =~ (^|[[:space:]])(PENDING|RUNNING|SUCCEEDED|FAILED|CANCELLED)([[:space:]]|$) ]] || continue
    t="$(task_start_epoch_of_line "$line")"
    [ -n "$t" ] || continue
    if [ "$t" -gt "$start" ] && { [ -z "$best" ] || [ "$t" -lt "$best" ]; }; then best="$t"; fi
  done < "$file"
  [ -n "$best" ] && printf '%s\n' "$best"
  return 0
}

# filter_task_log_lines LOGFILE TASK_NAME [START_EPOCH [END_EPOCH]] -> only lines for that one task:
# exact `[APP/TASK/<name>/0]` prefix, and (when bounds are given and a line carries a timestamp)
# at/after START and before END, compared in epoch seconds (the line's own UTC offset honoured).
# ISO bounds are converted first, so older callers passing ISO still work. Lines without a
# timestamp are kept (name is already exact).
filter_task_log_lines() {
  local log="$1" name="$2" start="${3:-}" end="${4:-}"
  if [ -n "$start" ] && ! [[ $start =~ ^-?[0-9]+$ ]]; then start="$(jod_epoch_from_iso "$start")"; fi
  if [ -n "$end" ] && ! [[ $end =~ ^-?[0-9]+$ ]]; then end="$(jod_epoch_from_iso "$end")"; fi
  awk -v name="$name" -v start="$start" -v end="$end" '
    function dcivil(y, m, d,    era, yoe, mp, doy, doe) {
      if (m <= 2) y -= 1
      era = int((y >= 0 ? y : y - 399) / 400); yoe = y - era * 400
      mp = (m > 2 ? m - 3 : m + 9)
      doy = int((153 * mp + 2) / 5) + d - 1
      doe = yoe * 365 + int(yoe / 4) - int(yoe / 100) + doy
      return era * 146097 + doe - 719468
    }
    function epoch_at(pos,    y, mo, d, h, mi, s, rest, off, sign) {
      y = substr($0, pos, 4) + 0; mo = substr($0, pos + 5, 2) + 0; d = substr($0, pos + 8, 2) + 0
      h = substr($0, pos + 11, 2) + 0; mi = substr($0, pos + 14, 2) + 0; s = substr($0, pos + 17, 2) + 0
      rest = substr($0, pos + 19); off = 0
      if (match(rest, /^\.[0-9]+/)) rest = substr(rest, RLENGTH + 1)
      if (substr(rest, 1, 1) == "+" || substr(rest, 1, 1) == "-") {
        sign = (substr(rest, 1, 1) == "-") ? -1 : 1
        if (substr(rest, 4, 1) == ":") off = sign * (substr(rest, 2, 2) * 3600 + substr(rest, 5, 2) * 60)
        else off = sign * (substr(rest, 2, 2) * 3600 + substr(rest, 4, 2) * 60)
      }
      return dcivil(y, mo, d) * 86400 + h * 3600 + mi * 60 + s - off
    }
    index($0, "[APP/TASK/" name "/0]") == 0 { next }
    {
      if ((start != "" || end != "") && match($0, /[0-9]{4}-[0-9]{2}-[0-9]{2}[T ][0-9]{2}:[0-9]{2}:[0-9]{2}/)) {
        ep = epoch_at(RSTART)
        if (start != "" && ep < start) next
        if (end != "" && ep >= end) next
      }
      print
    }' "$log"
}
