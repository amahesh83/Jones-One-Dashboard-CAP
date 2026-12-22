# Nightly run: what exists and what is missing (build plan 3.3, 7.6)

Read from `main` at `e72479a` (22 Dec 2026; first written against `45d6746`). Document only.
**There is no deployed scheduler or launcher**: nothing on `main` loads, checks or publishes on a
schedule by itself. The loader, run-now, rebuild and task code now exist on `main`
(`load/loader.ts`, `load/plan.ts`, `load/run-now.ts`, `load/task.ts`, `load/rebuild.ts`,
`load/lock.ts`, `load/events.ts`, `load/progress.ts`, `srv/run-service.*`); an admin can start a run
in the app, but a real scheduled/nightly load, push-down, timing and volume are not proven
(`docs/loader-3-2.md`, `docs/runbooks/cf-task-run.md`).

## Map

| Need | On `main` | Missing |
|---|---|---|
| Load from SAP | SAP loader exists: `load/loader.ts` (`loadFromSource`), slice plan in `load/plan.ts`, one INSERT…SELECT per slice with a source count check; synthetic tests in `test/loader.test.js` | A real SAP load (push-down, timing and volume unproven) |
| Staged batch | `stageMeasure` stores a version as `checked` or `failed` (`srv/publish.ts`) | |
| Control totals | Compares amounts and line counts exactly by company, month, basis, currency (`load/controls.ts` reads the configured source relation; synthetic tests) | Production control relations configured and owner-run evidence |
| Publish only when checked | `publishMeasure` refuses failed and older versions; one pointer moves (`srv/publish.ts`) | A scheduled caller |
| Keep last good figures | A failed version never reaches the screen views; covered by `test/publish.test.js` and source control tests | |
| Go back | `rollbackMeasure`, one step, deletes nothing (`srv/publish.ts`); rebuild is also available (`load/rebuild.ts`) | Operator action to run it; a second step back |
| All measures together | 14 run-now job entries in `load/run-now.ts` (`JOBS`); each measure has its own pointer | A rule for one night: all move, or show which lag |
| All companies together | The publish guard refuses a version that drops a live company or month group (`srv/publish.ts`); T1–T7 and T9 tests in `test/multi-company-publish.test.js`; one version holds one load | A proven all-company full-scope load (loader test T8 is still `todo`, line 148) |
| Schedule | `load/task.ts --scheduled` can start a run when an external launcher calls it | Run time, time zone, launcher/scheduler (task mode queues and expires unclaimed requests), cancel |
| Re-load window | None (resume within 24 hours exists for an interrupted load; that is not a nightly re-load window) | How far back to re-read for late postings, reversals and clearing changes |
| Retry | Loader retries each slice once (`load/loader.ts`); the decision rule is on branch `codex/batch-retry-decision`, **not merged** | Merge, then wire it to a runner |
| Missed run | Decision rule on branch `codex/missed-run-decision`, **not merged** | Merge, wire, add a grace period and a "started but never finished" case |
| Run history | `jod.load.Runs`, `RunMeasures`, `LoadLog`, `RunProgress` and structured event lines (`load/events.ts`); admin Data Feeds run panel / `GET /odata/v4/run/runs()` shows the 20 newest runs | A record for every attempt, including one that crashes before staging (partly covered; not complete) |
| Alerts | None deployed; `load/events.ts` writes lines a future alert could watch and `load/task.ts` exits non-zero on failure | Who is told, how, for failed, missed, stuck and mismatch (7.6, 0.19) |
| "Data as of" on screen | Version number and posting dates covered; run history shows load time | Publish time and "last run failed" on every page |
| Bounded statements | The loader reads SAP in bounded slices (`load/plan.ts`, `load/loader.ts`); the measure build step still reads each RAW table of a load whole (`srv/core-invoiced.ts`; `cf-task-run.md` records Invoiced reading nine RAW tables whole, peak 1,814 MB on synthetic rows) | Size the build step for production volume and reduce its memory |
| Raw data growth | Raw rows are kept (decision 6) | Size check and a retention rule (7.5) |
| Database recovery | Written rule in `setup/README.md` | Drill (8.6) |

## What the two unmerged rules decide

| Rule | Input | Answer |
|---|---|---|
| Retry | Outcome, attempt number, maximum attempts | Success: done. Totals differ: stop. Temporary failure: retry until the maximum |
| Missed run | Due time, check time, started or not | Missed when the due time has arrived and it has not started |

Both are pure functions. Neither has a clock, a schedule, storage or an alert.

## How to tell a run failed and the last good figures stayed

**Today**, through the Admin Data Feeds run panel / `GET /odata/v4/run/runs()` (the 20 newest runs
with each measure's outcome), or directly in the database (app's own container, administrator access):

```sql
SELECT measure, version, status, problem, staged_at FROM jod_mart_Versions ORDER BY staged_at DESC;
SELECT measure, version, previous, changed_at FROM jod_mart_Active;
```

| You see | It means |
|---|---|
| Newest version `failed`, with `problem` naming the groups | Totals did not match; nothing was published |
| `Active.version` lower than that failed version, `changed_at` from an earlier night | Last good figures are still live |
| Newest version `checked` but higher than `Active.version` | Checked but never published |
| No new row at all for last night | The run did not start, or crashed before staging. You cannot tell which |

On screen the version number stays the same. That alone does not show a failure: the covered dates are
posting dates, not the load time.

**When 3.3 is built**, a failed night should show all of these:

1. An alert naming the measure, the reason and the last good version.
2. A run record: started, finished, attempts, outcome.
3. On every page: "Data published on <date and time>. Last night's update failed."
4. The same totals as yesterday, at the same version number.

## Recover safely

| Case | Action |
|---|---|
| Totals differ | Do not publish. Find the cause, then make a **new** load; a staged load cannot be staged again |
| Temporary failure | Retry with a new load, up to the limit |
| Bad figures already live | Roll back that measure one step, then check the other measures are on the same night |
| Missed run | Start it once by hand, after checking no run is still going |

## Choices needed before building

| Choice | Suggested starting point |
|---|---|
| Run time and time zone | After SAP's night jobs, Irish time |
| Grace period before "missed" | 60 minutes |
| Attempts for a temporary failure | 3 |
| Re-load window | All of FY 2025 while volume allows; measure it at step 3.7 |
| Measures move together | Yes: publish all or none |
| Alert channel | Email or Teams (step 0.19) |

These are suggestions, not decisions.
