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
