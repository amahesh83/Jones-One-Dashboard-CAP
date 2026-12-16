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
| 6 | `13-deploy.sh` | `cf deploy mta_archives/jod_1.0.0.mtar -e deploy/test.mtaext --version-rule ALL`; asks for `yes`; refuses another space |
| 7 | `14-after-deploy.sh` | Apps started, database task SUCCEEDED, bootstrap line, `/` and `/index.html` answer |
| | `16-deploy-everything.sh` | Steps 2, 3, 4, 6, 7 in one go (still asks before the deploy) |
| | `15-rollback.sh` | Redeploys the previous archive; asks first |

## A test run, and finding what went wrong

| Step | Shortcut | What it does |
|---|---|---|
| 1 | `25-check-config.sh` | Shows `jod.load` and `execution` from `CDS_CONFIG`; admin ids hidden; **never prints `cf env`** (it holds the database password) |
| 2 | `22-logs-start.sh` | Saves the app log to `~/jod-logs/` before the run (the recent log keeps only a few lines) |
| 3 | `28-print-run-snippet.sh canary <code>` or `28-print-run-snippet.sh rebuild [received,paid]` | Prints the console snippet for Run now (a canary, a resume, or a rebuild of every measure / the named measures). Paste it in the signed-in app tab (type `allow pasting` first). Run now needs your browser session, so a terminal cannot start it |
| 3b | `26-run-task.sh next` | Only if `jod.load.execution` is `task`: starts the load as a 4 GB CF task (`cf run-task ... -m 4G -k 2G`, from `cf-task-run.md`); asks first |
| 4 | `27-task-status.sh`, `20-status.sh` | Task state and exit code (0 done, 1 failed, 2 refused, 3 partial), app memory, services |
| 5 | `23-find-errors.sh` | Problem lines, run steps and highest memory from the saved log |
| 6 | `32-print-sql.sh` | The Database Explorer queries for load log, run and measures (run them in the browser; the schema name is yours to fill in) |
| 7 | `29-debug-bundle.sh` | One text file with commit, apps, tasks, problems and settings, to paste into the thread |
| | `24-logs-stop.sh` | Stops only the log stream these scripts started |
| | `30-restart-app.sh` | `cf restart jod-srv`; asks first. Cuts off a run that lives inside the app |
| | `31-run-checks.sh` | `npm run lint`, `typecheck`, `test` here |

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
