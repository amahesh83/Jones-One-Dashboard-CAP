# BAS shortcuts: deploy and debug `jod-dev` without remembering the commands

Written 15 Dec 2026. Scripts are in `scripts/bas/`. **Nothing here was run against `jod-dev`**: the scripts were tested in the
repository with a stand-in `cf`. The first real use is yours; if a script misbehaves, paste its output into the thread.
Commands are the ones from `jod-dev-deploy-2026-12-14.md`, `jod-dev-redeploy-preflight.md`, `pre-run-checklist.md` and `cf-task-run.md`.

## Start here (once)

| # | In a BAS terminal, in the repository folder | Why |
|---|---|---|
| 1 | `git pull` | Get these scripts |
| 2 | `cp scripts/bas/bas.env.example scripts/bas/.env` and fill in the two values | So `cf login` does not ask for the API and org. Names only, no password. Git ignores `.env` |
| 3 | `bash scripts/bas/03-install-run-task-menu.sh` | Adds all shortcuts under **Terminal > Run Task** (writes `.vscode/tasks.json`, which git ignores) |
| 4 | `bash scripts/bas/menu.sh` | Or use the numbered menu in the terminal |

## Three ways to run a shortcut

| Way | How | Notes |
|---|---|---|
| Run Task list | Terminal menu > Run Task, or `Ctrl+Shift+P` > Tasks: Run Task, then type `JOD` | Entries are named `JOD 13 · Deploy: 4. Deploy to jod-dev ...`. Click the terminal to answer a question. Three of them ask for an extra word in a box (log file, `next`/`scheduled`, `canary <code>`) |
| Numbered menu | `bash scripts/bas/menu.sh` | Works with no extension. Type the number |
| Copy or drag | Any line in the tables below | Select the command text and drag it into the terminal, or copy it |

A **sidebar** with buttons is not built in to BAS or VS Code. A task-list extension (for example "Task Explorer") would show these
tasks in a side panel. I could not check whether BAS's extension registry offers one, so **unverified**; the Run Task list works without it.

## A normal redeploy

Wait for READY FOR REDEPLOY on issue #58 for the commit you will deploy. Then:

| Step | Shortcut | Command behind it |
|---|---|---|
| 1 | `01-cf-login.sh` (you paste the passcode) | `cf login --sso -s jod-dev` |
| 2 | `10-update-code.sh` | `git pull --ff-only`; moves a stray `approuter/package-lock.json` aside |
| 3 | `11-install.sh` | `npm ci` |
| 4 | `12-build.sh` | `mbt build`; keeps the last archive as `jod_1.0.0.previous.mtar` and notes the commit |
| 5 | `02-preflight.sh` | Read-only checks (main, clean, Node, mbt, mtaext, archive, space) |
| 6 | `13-deploy.sh` | `cf deploy mta_archives/jod_1.0.0.mtar -e deploy/test.mtaext --version-rule ALL`; asks for `yes`; refuses another space; fails before deploying if `BUILT_FROM.txt` is absent (the version cannot be proven) |
| 7 | `14-after-deploy.sh` | Apps started, latest database task SUCCEEDED, bootstrap line present, `/` and `/index.html` not 5xx; **fails non-zero if any check fails or is missing** |
| | `16-deploy-everything.sh` | Steps 2, 3, 4, 6, 7 in one go (still asks before the deploy) |
| | `15-rollback.sh` | Redeploys the previous archive; asks first |

## A test run, and finding what went wrong

| Step | Shortcut | What it does |
|---|---|---|
| 1 | `25-check-config.sh` | Shows `jod.load` and `execution` from `CDS_CONFIG`; admin ids hidden; **never prints `cf env`** (it holds the database password) |
| 2 | `22-logs-start.sh` | Saves the app log to `~/jod-logs/` before the run (the recent log keeps only a few lines) |
| 3 | `28-print-run-snippet.sh canary <code>` or `28-print-run-snippet.sh rebuild [received,paid]` | Prints the console snippet for Run now (a canary, a resume, or a rebuild of every measure / the named measures). Paste it in the signed-in app tab (type `allow pasting` first). Run now needs your browser session, so a terminal cannot start it |
| 3b | `26-run-task.sh next` | Only if `jod.load.execution` is `task`: starts the load as a 4 GB CF task (`cf run-task ... -m 4G -k 2G`, from `cf-task-run.md`); asks first |
| 4 | `27-task-status.sh [task-id]`, `20-status.sh` | Only the **current** task (the id you pass, else the latest `cf tasks` row): its state, its own log lines, and its outcome — success, partial (3), crashed/failed (1), still active, or missing result. `20` shows the current task per app only |
| 5 | `23-find-errors.sh [logfile] [run-or-task-id]` | Problem lines, run steps and highest memory from **one** saved log, scoped to the given id (or the id in that log's header). An old error in a different log cannot condemn this run |
| 6 | `32-print-sql.sh` | The Database Explorer queries for load log, run and measures (run them in the browser; the schema name is yours to fill in) |
| 7 | `29-debug-bundle.sh` | One text file with commit, apps, tasks, problems and settings, to paste into the thread |
| | `24-logs-stop.sh` | Stops only the log stream these scripts started |
| | `30-restart-app.sh` | `cf restart jod-srv`; asks first. Cuts off a run that lives inside the app |
| | `31-run-checks.sh` | `npm run lint`, `typecheck`, `test` here |

## Reading the output: what you can trust (17 Dec hardening)

Output used to be able to mislead: a stale "FAILED with exit code 2" line from an earlier task could sit next to a clean current run, and a deploy could report "commit unknown". The rules now:

| Rule | How |
|---|---|
| Every attempt has its own fresh log | `13`, `14`, `20`, `21`, `26` and `27` first create a **new** file in `~/jod-logs/` (never an old file reused or appended to) and write one header into it: run id, UTC start, space/app, exact git SHA (`git rev-parse HEAD`), deployed version from `BUILT_FROM.txt`. The action's output is captured into that file **before** the action runs. Old logs are never deleted |
| Real exit status survives pipelines | `pipefail` everywhere; deploy/launch output goes through `tee` into the attempt log and the first pipeline status (`PIPESTATUS`) is the script's exit status — never through `tail`. A deploy that times out (default 900 s, `JOD_DEPLOY_TIMEOUT_S`) exits 124. Missing `BUILT_FROM.txt`, a missing task row, a missing bootstrap line or a 5xx route all fail clearly instead of guessing |
| Partial ≠ crash ≠ success | A task/run is classified from **its own** log only: `SUCCESS`, `PARTIAL` (exit 3), `CRASHED`, `FAILED`, `REFUSED` (2, lock held), `TIMEOUT` (124), `MISSING-RESULT`. A crash marker is reported even if a later line says success. `26` reports `LAUNCHED` — launching is not the load succeeding |
| Scoped reads only | `27-task-status.sh <id>` (and `21-logs-recent.sh <id>`, `23-find-errors.sh <file> <id>`) show only lines carrying that id; with no id, `27` uses the latest `cf tasks` row. `20-status.sh` prints only the latest task row per app. Anything that cannot be scoped is labelled **HISTORICAL/UNSCOPED** (the unscoped recent log, or the newest saved log) and is not a verdict on the current run |
| Simple ending | Scripts that act end with: `Result:`, `Stopped at:`, `Why:`, `Last-good:` (whether the last-good version stayed live — after a failed deploy that is *not confirmed*, check `20`/`14` before trusting either version), `Next:`, plus run id and attempt-log path. No stack trace |

`16-deploy-everything.sh` still stops at the first failing step, now including a failed deploy, a timeout, or a failed `14` health check.

## Safety rules built in

| Rule | How |
|---|---|
| No secrets | No script reads a passcode or password; `cf login --sso` asks you directly. `.env` holds only names |
| Test space only | The space (and the app names) are fixed inside `common.sh`; neither the shell nor `.env` can change them. Scripts that change anything stop if `cf target` shows another space. Production has its own runbook (`production-deploy-and-rollback.md`) |
| Ask before change | Deploy, rollback, restart and task start need you to type `yes` |
| Never edit `deploy/test.mtaext` | Only read (and grepped for `jod.load`) |
| No deleting | No `cf delete`, `--delete-services`, `rm -rf`, `git push` or `git reset` in any script. A test enforces it |

## Not covered

| Item | Why |
|---|---|
| Starting "Run now" from the terminal | Needs your signed-in browser session; the snippet is the way |
| SQL execution | Database Explorer is a browser tool; the scripts print the SQL |
| SAP Job Scheduling, Cloud Logging setup, `cf set-env` | Owner steps in `cf-task-run.md` and `cloud-logging-and-alerts.md`; not scripted on purpose |
| `cf` plugin `mta-ops` | Used by `20-status.sh`; if missing, that block shows an error and the rest still runs |
