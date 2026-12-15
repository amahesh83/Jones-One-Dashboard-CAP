#!/usr/bin/env bash
# JOD-MENU: Debug | Print the browser-console snippet for Run now (canary or full)
# JOD-ARGS: canary 1234  |  resume  |  empty for a full run (use your 4-character company code)
# Run now needs your signed-in browser (CSRF token). This only prints text to paste into the app tab's developer console
# (type "allow pasting" there first). Usage: 28-print-run-snippet.sh [canary <company code>] [resume]
set -uo pipefail
. "$(dirname "${BASH_SOURCE[0]}")/common.sh"
body='{}'
if [ "${1:-}" = canary ]; then
  [[ "${2:-}" =~ ^[A-Za-z0-9]{1,4}$ ]] || die "Give a company code of 1 to 4 characters: 28-print-run-snippet.sh canary <code>"
  body="{\"canary\":\"$2\"}"
elif [ "${1:-}" = resume ]; then body='{"resume":true}'; fi
cat <<JS
// Paste in the developer console of the signed-in app tab (type: allow pasting)
const t = (await fetch('/odata/v4/run/', { headers: { 'X-CSRF-Token': 'Fetch' } })).headers.get('X-CSRF-Token');
const r = await fetch('/odata/v4/run/runNow', { method: 'POST', headers: { 'X-CSRF-Token': t, 'Content-Type': 'application/json' }, body: '$body' });
console.log(r.status, await r.text());
JS
echo
echo "// Progress, any time:"
echo "console.log(JSON.stringify(await (await fetch('/odata/v4/run/runs()')).json(), null, 1).slice(0, 3000));"
