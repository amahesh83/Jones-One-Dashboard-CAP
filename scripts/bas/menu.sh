#!/usr/bin/env bash
# Numbered menu of every shortcut in this folder. Run:  bash scripts/bas/menu.sh
# Pick a number. Scripts that take arguments ask for them.
set -uo pipefail
D="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
meta() { sed -n "s/^# JOD-$2: *//p" "$1" | head -n 1; }

while true; do
  echo
  printf '\033[1m%s\033[0m\n' "Jones One Dashboard: BAS shortcuts (jod-dev)"
  last=""
  for f in "$D"/[0-9][0-9]-*.sh; do
    m="$(meta "$f" MENU)"; grp="${m%% | *}"; lbl="${m#* | }"
    [ "$grp" != "$last" ] && { printf '\n  %s\n' "$grp"; last="$grp"; }
    n="$(basename "$f" | cut -c1-2)"
    printf '   %s  %s\n' "$n" "$lbl"
  done
  printf '\n   q  Quit\n\nNumber: '
  read -r pick || exit 0
  [ "$pick" = q ] && exit 0
  f="$(ls "$D"/"$pick"-*.sh 2>/dev/null | head -n 1)"
  [ -n "$f" ] || { echo "No such number."; continue; }
  hint="$(meta "$f" ARGS)"; args=()
  if [ -n "$hint" ]; then printf 'Arguments (%s): ' "$hint"; read -r -a args; fi
  echo; echo "--- bash scripts/bas/$(basename "$f") ${args[*]:-}"
  bash "$f" "${args[@]}"; echo "--- finished with exit code $?"
  printf 'Press Enter for the menu. '; read -r _ || exit 0
done
