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
