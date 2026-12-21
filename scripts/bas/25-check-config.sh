#!/usr/bin/env bash
# JOD-MENU: Debug | Check jod-srv settings (CDS_CONFIG), admins hidden
# Never prints `cf env` itself: that output holds the database password. Only the CDS_CONFIG settings, with admin ids replaced by a count.
set -uo pipefail
. "$(dirname "${BASH_SOURCE[0]}")/common.sh"
# Prints the CDS_CONFIG settings except the admin lists. If a secret is ever added to CDS_CONFIG, hide it here too.
require_cf; need node
cf env "$JOD_SRV_APP" 2>/dev/null | node -e '
const lines = require("fs").readFileSync(0, "utf8").split("\n");
const line = lines.find((l) => l.startsWith("CDS_CONFIG:"));
if (!line) { console.log("CDS_CONFIG is not set on this app."); process.exit(0); }
let c; try { c = JSON.parse(line.slice("CDS_CONFIG:".length).trim()); } catch { console.log("CDS_CONFIG is set but is not valid JSON."); process.exit(0); }
const j = c.jod || {};
for (const k of ["admins", "super_admins"]) if (Array.isArray(j[k])) j[k] = "[" + j[k].length + " ids hidden]";
console.log(JSON.stringify(c, null, 2));
console.log("\nCheck: jod.load present =", !!j.load, "| controls =", !!(j.load && j.load.controls), "| execution =", (j.load && j.load.execution) || "inline (default)");
'
