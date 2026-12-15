#!/usr/bin/env bash
# JOD-MENU: Deploy | 2. Install packages (npm ci)
# Always after a pull: stale node_modules caused ERR_MODULE_NOT_FOUND in mbt build before.
set -euo pipefail
. "$(dirname "${BASH_SOURCE[0]}")/common.sh"
need npm
npm ci
ok "npm ci done"
