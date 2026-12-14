# Nightly run: what exists and what is missing (build plan 3.3, 7.6)

Read from `main` at `45d6746`. Document only. **There is no running scheduler**: nothing on `main` loads,
checks or publishes by itself, and no screen or service calls publish or rollback. Only tests do.

## Map

| Need | On `main` | Missing |
|---|---|---|
| Load from SAP | Synthetic loader only (`load/synthetic.ts`), with load id, source, client, load time | SAP loader (3.2) |
| Staged batch | `stageMeasure` stores a version as `checked` or `failed` (`srv/publish.ts`) | |
| Control totals | Compares amounts and line counts exactly by company, month, basis, currency | Totals taken from SAP itself; today tests state them by hand |
| Publish only when checked | `publishMeasure` refuses failed and older versions; one pointer moves | Something that calls it |
| Keep last good figures | A failed version never reaches the screen views; covered by `test/publish.test.js` | |
| Go back | `rollbackMeasure`, one step, deletes nothing | Operator action to run it; a second step back |
| All measures together | Each measure has its own pointer (12 today) | A rule for one night: all move, or show which lag |
| All companies together | One version holds one load | One load for all companies, or a new publish model |
| Schedule | None | Run time, time zone, one job at a time, cancel |
| Re-load window | None | How far back to re-read for late postings, reversals and clearing changes |
| Retry | Decision rule on branch `codex/batch-retry-decision`, **not merged** | Merge, then wire it to a runner |
| Missed run | Decision rule on branch `codex/missed-run-decision`, **not merged** | Merge, wire, add a grace period and a "started but never finished" case |
| Run history | Staged versions only | A record for every attempt, including one that crashes before staging |
| Alerts | None | Who is told, how, for failed, missed, stuck and mismatch (7.6, 0.19) |
| "Data as of" on screen | Version number and posting dates covered; timing page shows load time | Publish time and "last run failed" on every page |
| Bounded statements | Screen reads are capped in places | The build step reads each raw table of a load whole (`srv/core-invoiced.ts`); size this for real volumes |
| Raw data growth | Raw rows are kept (decision 6) | Size check and a retention rule (7.5) |
| Database recovery | Written rule in `setup/README.md` | Drill (8.6) |

## What the two unmerged rules decide

| Rule | Input | Answer |
|---|---|---|
| Retry | Outcome, attempt number, maximum attempts | Success: done. Totals differ: stop. Temporary failure: retry until the maximum |
| Missed run | Due time, check time, started or not | Missed when the due time has arrived and it has not started |

Both are pure functions. Neither has a clock, a schedule, storage or an alert.

## How to tell a run failed and the last good figures stayed

**Today**, only by looking in the database (app's own container, administrator access):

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
