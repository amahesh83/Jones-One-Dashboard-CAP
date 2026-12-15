#!/usr/bin/env bash
# JOD-MENU: Deploy | All in one: pull, install, build, deploy, check
# Runs 10 to 14 in order and stops at the first failure. Still asks before the deploy itself.
set -euo pipefail
D="$(dirname "${BASH_SOURCE[0]}")"
bash "$D/10-update-code.sh"
bash "$D/11-install.sh"
bash "$D/12-build.sh"
bash "$D/13-deploy.sh"
bash "$D/14-after-deploy.sh"
