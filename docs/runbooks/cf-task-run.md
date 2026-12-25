# Running the load as a Cloud Foundry task (Opus point 1)

**Status: code and tests on the PR; nothing deployed or launched.** Written 15 Dec 2026. Zero lines of `mta.yaml` change.

## Why
A 40-minute load inside the web app dies with the web app (crash, memory, redeploy) and shares its 512 MB. A CF **task** is a one-off
container started from the same droplet as `jod-srv`, with the same bindings (HDI, xsuaa) and the same environment (`CDS_CONFIG`
with `jod.load`), and its own memory. The code is the same: `load/task.ts` calls `executeRun`.

## Two ways to run, one switch
`jod.load.execution` in `CDS_CONFIG` (default `inline`, today's behaviour):

| Value | What "Run now" does |
|---|---|
| `inline` | Starts the run inside the web process (as before) |
| `task` | Only records a request (`Runs.status = queued`, no lock). A task claims it. A request nobody claims within 30 minutes becomes `failed` with "Not started: no task claimed this run" so a missing launcher is visible. Only one request waits at a time (409 otherwise). `runs()` returns the new status `queued`; the screen needs a label for it (Codex V2) |

## The task command (run from the droplet root, `gen/srv`)
| Command | Does | Use |
|---|---|---|
| `node load/task.ts --next` | claims the oldest queued request and runs it; exits 0 with "Nothing queued" if none | after run-now in `task` mode |
| `node load/task.ts --run <run_id>` | claims that request | exact launch |
| `node load/task.ts --scheduled` | starts a run of its own as `schedule`, resuming a cut-off load of the same year/source | nightly |

Exit codes (CF shows non-zero as a FAILED task, which is what an alert watches): `0` published or nothing queued, `1` failed,
`2` refused (a live run holds the lock, request not queued, bad arguments), `3` partial (some measures not published).

Checking a task in BAS: `26-run-task.sh` launches and reports `LAUNCHED` with the numeric task id and task name (and refuses to launch while another task is
`RUNNING`/`PENDING`, exit 2); it does not mean the load succeeded. Real `cf` v8 facts (see `docs/field-evidence.md`): `cf run-task` prints
`task name:` and a numeric `task id:` (no GUID), `cf tasks` ids are numeric, and task log lines are keyed by the task **name**
(`[APP/TASK/<name>/0]`), which is not unique across launches. So `26` gives every launch a unique name (`load-next-<UTC timestamp>-…`) and
`27-task-status.sh <task-id>` reports **only that task** — its exact `cf tasks` row (id matched on the first column only) and only log
lines under that task's name at/after its start — classified as success, partial, crashed or failed. An unscoped recent log
(`21-logs-recent.sh` with no id) is labelled historical and is never used as a verdict, so a stale exit-code-2 line from an earlier
same-name task cannot condemn a clean run. Every attempt writes a fresh log (run id, UTC start, space, exact git SHA, deployed version)
under `~/jod-logs/`.

A claim takes the run lock in the same transaction that marks the run running, so a request is claimed once, and never while a live
run holds the lock. The task writes the same heartbeat, progress rows and crash reason as an inline run, and a crash handler fails
only its own run.

**Size: 4 GB, not 2 GB.** The Opus run-path audit (15 Dec, `audits/run-path-audit-2026-12-15.md`) measured the builds at FY2025 size on
synthetic rows: Invoiced reads nine RAW tables whole (peak 1,814 MB), Paid 955 MB, the PO ledger 567 MB (rebuilt by six measures). HANA's
driver adds its own buffers, so 2 GB is too tight and the 512 MB web app cannot do it at all. Node's default heap ceiling is also lower than
the container, so the command raises it (V8 flag `--max-old-space-size`, in MB; recalled, check the first task's log line `memory` values).
Check the space quota for 4 GB of memory first. A later change (builds per company code) will bring the need down.

Example (owner, from BAS with `cf` logged in):
```
cf run-task jod-srv --command "node --max-old-space-size=3072 load/task.ts --next" --name load-next -m 4G -k 2G
cf tasks jod-srv
cf logs jod-srv --recent
```

## What the owner must do (nothing here is done by the app)
1. Decide `execution`. Keep `inline` until a launcher exists. To use tasks: add `"execution": "task"` to `jod.load` in `CDS_CONFIG` (and `test.mtaext`) and restart.
2. Launcher. The app holds **no** Cloud Foundry credentials and must not (review by Sol, #58). Something outside the app must start the task:
   - by hand: the `cf run-task` line above after each Run now; or
   - SAP Job Scheduling: **unverified by me**. I found that the service can run a job against an app endpoint or a Cloud Foundry task
     (BMC overview), but could not read SAP's own task documentation (the PDF is robots-blocked). Before building on it, check in the
     SAP Job Scheduling docs whether a job can name an app and a command for a CF task and what the service binding and scopes are.
     An HTTP job against the web app cannot start a task without a CF credential, so it would only suit `inline` mode.
3. Task size: `-m 4G -k 2G` per launch (see above). Lower it only after the logged peak RSS per slice and per measure shows it is safe.
4. Never run two launchers for one app: the lock refuses a second claim, which shows as a task with exit code 2.

## Build again without loading (rebuild)
When the load finished but a measure failed or was refused, fix the code, redeploy, and build on the kept load. Nothing is read from the source.
- Request: `POST /odata/v4/run/runNow` with `{"rebuild": true}` (every measure) or `{"rebuild": true, "measures": "received,paid"}` (comma separated; never more than the deployment's `jod.load.measures`). Then start the task as above. A rebuild cannot be a canary or a resume.
- It uses the newest **complete** load of the same year, client and source that was made by this version's table plan. None: the run fails at once with that reason.
- Per measure it first removes what the earlier attempt left on that load (CORE rows and the failed or never-live version), then builds and checks again. A measure that is **live, or ever was live, on that load is left alone** (the run says which). So a measure that already published is not touched.
- A failed or never-live version is **retired, not deleted**: its load id is replaced and its control totals stay, so a version number in old run history keeps meaning that attempt. The new build gets the next number.
- Invoiced and Fiscal periods are rebuilt together (fiscal periods are built from the invoice lines): asking for invoiced adds fiscal periods; if fiscal periods are live on the load, invoiced is left alone too, with the reason in the run's problem line.

## Not done / limits
- No launcher exists, so `task` mode with nothing started shows `queued` then `failed` after 30 minutes. This is deliberate.
- The web app's start-up sweep also covers a run owned by a task (heartbeat), so a killed task is failed after about 5 minutes.
- A task is not retried by CF. A failed task needs a new request (and `resume`, to keep finished tables).
- `mta.yaml` could pin `instances: 1` for `jod-srv` (Sol's suggestion). Not changed here: it is Codex V2's file and not needed by this PR.

## Before the load with project costs (planner version 6)

The same steps as for version 5 below: deploy, `node load/check-new-tables.ts`, a canary of one company, then the
full load. The source relations of the eight new tables must exist in the source catalog, or the deployment stops.
A load made by an earlier planner version is not reused by a rebuild, so the first build after this deployment needs
a new load. The canary takes the earlier fiscal years only for the projects of its company; `PROJ`, `PRPS` and the
load year of `RPSCO` are not filtered by company.

## Before the load for the intercompany report and group currency (planner version 5)

In this order. Nothing here is done by the app.

1. Deploy. The source relations of the eight new tables must exist in the source catalog, or the deployment stops.
2. Set the account groups that mark group companies, in `CDS_CONFIG` under `jod.load`, then restart. The codes are
   never written in the repository. An empty or missing list adds nobody.
   `"accountGroups": { "supplier": ["<code>"], "customer": ["<code>"] }`
3. `cf run-task jod-srv --command "node load/check-new-tables.ts"`. Each new table is asked for at most one row and
   the task prints only yes or no. Go on only when every table the load needs says yes.
4. Upload the account list and the group partner list on Admin Settings. The full load builds the report with
   what they hold at that moment.
5. One canary load of one company (needs `inline` execution): it checks every new column and discards itself.
6. The full load. The account groups decide which documents get line text, so changing them later needs another load
   to add that text.

The load checks every table before it copies the first row. A missing required column, or a source with no exchange
rates, stops it with nothing copied. A missing optional column loads empty and the load log names it.
