# End-to-end test day on `jod-dev`: deploy, first run, reading the result

Paper only, written 15 Dec 2026. Built from `loader-3-2.md`, `jod-dev-redeploy-preflight.md` and
`oracle-as-control-source.md`; it does not repeat them, it strings them together and says what you will see.
Nothing here was run on HANA. **Unverified** marks anything recalled. No ids, hosts or secrets in this file.

**The owner starts every step.** Claude does not redeploy, does not run the SQL and never sees a passcode.
**No redeploy or rerun without Mahesh's explicit go** (issue #58 Claude→OpenCode handover, 16 Dec 2026, §4; Codex
is paused, so there is no other release gate).

## The order of the day

| # | Step | Where it is written | Done when |
|---|---|---|---|
| 1 | Source access: the app's container can read `JOD_PILOT` (or QAS) and `JOD_TESTREF` | `hdi-source-access-proof.md`, PR #128 runbook | `SELECT COUNT(*)` on one `SRC_` relation from the app's runtime user answers |
| 2 | Oracle control views created and spot-checked | `oracle-control-views.sql`, `oracle-as-control-source.md` | One group checked by hand against `TR_LINE_EXP` |
| 3 | `jod.load` added to `CDS_CONFIG` (year, schema, `controls`, optionally `measures`) | `oracle-as-control-source.md`, preflight section 3 | The filled `deploy/test.mtaext` stays on your machine |
| 4 | Redeploy | `jod-dev-redeploy-preflight.md` sections 2 to 5 | Section 5 checks pass: task SUCCEEDED, 2 admins made, `/odata/v4/information/` answers |
| 5 | **Run now** (below) | this file | A result row per measure |
| 6 | Read the result, send back what refused | this file, last two sections | |

Steps 1 to 3 are the usual cause of a wasted day: a missing grant or a wrong oracle column name fails after the load,
not before it.

## Starting the run

`POST /odata/v4/run/runNow` (no body) as a `DASH_Admin` user. It answers at once with a run id; the work goes on in the
background. Through the App Router the call needs a CSRF token (the route has `csrfProtection`): in a browser tab that is
signed in to the app, open the developer console and run this. Standard App Router behaviour, **Unverified** on `jod-dev`.

```js
const t = (await fetch('/odata/v4/run/', { headers: { 'X-CSRF-Token': 'Fetch' } })).headers.get('X-CSRF-Token');
const r = await fetch('/odata/v4/run/runNow', { method: 'POST', headers: { 'X-CSRF-Token': t, 'Content-Type': 'application/json' }, body: '{}' });
console.log(r.status, await r.text());
```

| Answer | Meaning |
|---|---|
| 200 with a run id | Started. Note the id |
| 409 `RunInProgress` | Another run holds the lock. The lock's heartbeat is written every minute; one with no heartbeat for 5 minutes counts as abandoned and is replaced |
| 403 | The signed-in user is not `DASH_Admin` in the app's access table (preflight section 5, check 6) |

**One run is a full load.** Expect 40 minutes or more (pilot: 38.5 min for 22 tables; the app loader counts each slice
twice, so measure it). Every re-run loads again, so do not start a second run to "see if it was a blip": read the
result first. `measures` in `jod.load` limits the build step to the named measures; it does not skip the load.

## While it runs

**Stream the app log to a file before you start the run** (in a BAS terminal; `cf logs --recent` keeps only the last few lines, so
a crash reason is lost): `cf logs jod-srv > /tmp/jod-srv.log 2>&1 &`. If the app dies, the reason is also written into the run:
`runs()` shows the run as `failed` with a one-line problem starting `Crashed:` (the full error and stack are in the log file) or
`Interrupted:` (the app was stopped from outside, so nothing could be written). On the next start the app marks any run whose lock
heartbeat stopped as failed, frees the lock and removes the RAW rows of unfinished loads, except a cut-off one younger than 24 hours that can be resumed (it logs the row counts per load first; this
data is never used, so no approval is needed). A run killed with the app (no time to write a reason) is failed by the app's sweep, which runs every minute and also at start-up,
once its heartbeat is 5 minutes old (the lock expiry): so it can take up to about 6 minutes after the kill before the run shows `failed`
and the lock is free. Start run now (or a new run request) also takes a stale lock by itself. If the crash handler got to write the reason
first, it is at once.
If the load was cut off, start the next run with `runNow` `{"resume": true}` to keep the tables it finished (under 24 hours old, same year/source); without it a new load starts from the beginning.

`runs()` also has a `progress` block while a run is going: `phase`, `percent`, `eta_seconds`, `rows_loaded`, `tables_done`,
`last_table`, `last_slice`, `last_at`. Percent is rows so far over the rows of the last finished load; on the very first load there
is none, so it is tables finished over tables planned (rough: the ledger tables are most of the time). Both are estimates.
`jod.load.LoadProgress` holds one row per finished slice and survives a crash.

The Data Feeds page, and with it the run panel, opens for an admin who has no company scope yet (before the first publish no company exists). Other report pages still ask for a scope. The console route above stays as the fallback.

The load log has one row per table, written as each table finishes (it is written as the load goes, not at its end). In Database Explorer on the app's container
(schema placeholder `[CONTAINER_SCHEMA]`, as in `interim-pilot-to-raw-copy.md`):

```sql
SELECT TABLE_NAME, STATUS, SECONDS, SLICES, RETRIES, SOURCE_ROWS, LOADED_ROWS, TRIMMED_ROWS, NOTE
FROM "[CONTAINER_SCHEMA]"."JOD_LOAD_LOADLOG"
WHERE LOAD_ID = (SELECT LOAD_ID FROM "[CONTAINER_SCHEMA]"."JOD_LOAD_LOADLOG" ORDER BY STARTED_AT DESC LIMIT 1)
ORDER BY STARTED_AT;
```

Table names are CAP's usual mapping (`jod.load.LoadLog` to `JOD_LOAD_LOADLOG`), **Unverified** until you list them:
`SELECT TABLE_NAME FROM SYS.TABLES WHERE SCHEMA_NAME = '[CONTAINER_SCHEMA]' AND TABLE_NAME LIKE 'JOD_LOAD_%'`.

| What you see | Meaning | What to do |
|---|---|---|
| `STATUS = ok`, `SOURCE_ROWS = LOADED_ROWS + TRIMMED_ROWS` | The table matches SAP for the same filter | Nothing |
| `RETRIES > 0` | A slice failed once and passed on the second try | Note it; send it back if the table is slow |
| `STATUS = failed` | The load stops here; nothing is built; the run ends `failed` | Send back the row (the `NOTE` is the reason) |
| No new row for far longer than the pilot's time for that table | Slow source or a filter not pushed down | `loader-3-2.md`, "Not proven by this PR" lists the three suspects |

## Reading the result

```sql
SELECT r.STARTED_AT, r.STATUS, r.PROBLEM, m.MEASURE, m.STATUS AS MEASURE_STATUS, m."VERSION", m.PROBLEM AS MEASURE_PROBLEM
FROM "[CONTAINER_SCHEMA]"."JOD_LOAD_RUNS" r
LEFT JOIN "[CONTAINER_SCHEMA]"."JOD_LOAD_RUNMEASURES" m ON m.RUN_ID = r.RUN_ID
WHERE r.RUN_ID = '[RUN_ID]' ORDER BY m.MEASURE;
```

Or `GET /odata/v4/run/runs()` for the 20 newest runs with the same fields.

| Run status | Meaning |
|---|---|
| `running` | Not finished. A run whose heartbeat stops for 5 minutes is treated as abandoned |
| `published` | Every measure that was tried went live |
| `partial` | At least one measure went live and at least one did not: normal on a first day |
| `failed` | The load failed (`PROBLEM` starts `Load failed:`), or no measure went live |

| Measure status | Meaning | Whose move |
|---|---|---|
| `published` | Built, checked against the outside totals, live | None |
| `not-published` | Built and staged, but the totals differ or there are none. `PROBLEM` is `Control totals differ: ...` (groups named: company, month, basis, currency; never amounts) or `No control totals from the source` | Check the control relation and the group named |
| `build-failed` | The build refused before staging. `PROBLEM` is the reason, usually "... differ from the source for: ..." or "No ... from the source" | See the table below |
| `publish-refused` | The check passed but the publish step refused it | Send back the text; this should not happen |

`PROBLEM` is cut at 500 characters. A long list of groups ends mid-name: that is a lot of groups, not a bug. Send back
the first 500 and say it was cut.

## What each measure needs, and what a refusal usually means

Controls are mapped in `oracle-as-control-source.md` (one row per measure). The reference for the first day:

| Measure | Passes if | A refusal on day one most likely means |
|---|---|---|
| `invoiced` | `controls.invoiced` maps `EXP_INVOICED` | A wrong oracle column name (check with `SELECT * ... LIMIT 1`); or real groups that differ (the message names them) |
| `committed`, `open-commitment`, `commitment-ageing`, `po-counts`, `allocation` | The views in `oracle-control-views.sql` exist and are mapped | A missing view or set: "No ... from the source". A named group that differs: the oracle and the app disagree on that company, month or currency; send it back |
| `received` | `controls.received` maps `EXP_RECEIVED_EV` | Differences in amount are known for the older `EXP_RECEIVED`; use the event-basis table |
| `down-payment-chains` | `dpc_counts` and `dpc_fi` exist; a zero row for every company with nothing open | "No FI totals for down-payment chains": `dpc_fi` is required |
| `paid` | Cannot pass yet | The oracle lacks the classes `NON_CASH_21` and `UNCLASSIFIED` (see "What would let Paid publish" in the Fiscal periods runbook note, next PR adds the SQL). Expected: `not-published` |
| `fiscal-periods`, `invoice-timing`, `lifecycle` | Built on `main` and part of a normal run once `origin/main` at go time is deployed (all three are wired measures on `main`) | Fiscal: "not a calendar-month variant (K4) for ..." names the company and variant; that is a decision for the owner, not a bug. Lifecycle: statuses differ for the group named |

Not wired, so they never appear in a run: payables ageing, People, Descriptions. **Lifecycle** shows PO-line statuses (delivery, invoice) only: payment statuses and down-payment counts stay empty on purpose in the first test. Payment status compares settled net with invoice net, but Invoiced is net of tax and SAP clearing amounts are gross; the owner and Finance choose how to split them (apportion by net/gross ratio, or compare gross to gross) before it is built.

## Checks that are not in the run

| Check | Why it matters | How |
|---|---|---|
| Lines the PO ledger left out | The views must exclude the same lines or the first net check fails | `SELECT MEASURE, COMPANY_CODE, REASON, ITEMS FROM "[CONTAINER_SCHEMA]"."JOD_CORE_LEDGERNOTES" WHERE LOAD_ID = '[LOAD_ID]'` (the table name is CAP's usual mapping, **Unverified**); compare with the oracle's own exclusions |
| Ageing lines outside the look-back window | The run refuses ("... outside the look-back window") | The message says so; widen the setting only by a decision |
| Screens | A published measure should now show FY2025 numbers | Sign in as an admin; screens with an unpublished measure keep the empty state, not zeros |

A pass proves the app's logic gives the oracle's figures. It does not prove the pilot copy matches SAP; that was
checked in DB02 (`fy2025-pilot-reconciliation.md`). Say so in the test record (preflight section 7).

## What to send back when something refuses

Paste into the thread, no values beyond this:

| Item | Where from |
|---|---|
| The run row: `RUN_ID`, `STATUS`, `PROBLEM`, start and finish times | `JOD_LOAD_RUNS` |
| One line per measure that is not `published`: measure, status, `PROBLEM` (first 500 characters) | `JOD_LOAD_RUNMEASURES` |
| The load-log rows that are `failed`, have `RETRIES > 0`, or ran more than twice the pilot's time: table, seconds, slices, retries, source rows, loaded rows, `NOTE` | `JOD_LOAD_LOADLOG` |
| The head SHA you deployed and `cf tasks jod-db-deployer` result | preflight section 7 |
| For a control mismatch: the **group names** in the message and the result of `SELECT * FROM <control relation> LIMIT 1` (column names only) | your console |

Never paste amounts, document numbers, vendor names, hostnames, ids or passcodes. Group names (company code, month,
currency) are fine. If a refusal needs a figure to understand, say so and give the group; Claude will say which
single aggregate to read.

## Canary run before the full load

> **Canary under the go-day config (`execution=task`): skip the canary.** A canary requires inline execution:
> `srv/run-service.ts` (line 56) rejects it in task mode with 400 "A canary run needs inline execution". The
> instructions below stay valid for inline mode; under `execution=task` do not attempt them. The rebuild path
> is unaffected — `{"rebuild":true}` is queued and claimed by a CF task as usual (`srv/run-service.ts` lines
> 45–46, 55–57; a rebuild cannot be a canary).

The first run on HANA found two bugs that only appear at real volume or on HANA (column-name case, memory). A canary runs the same load code for one company, then throws the rows away. EKBE has no company, so it loads the first 31 days of EKBE for every company, plus the older POs those lines name (EKKO, EKPO, EKKN, EKET) and their suppliers. It does not show full-volume memory (the first crash came at about 66,000 POs), full-year timing, or any build, publish or control-view SQL on HANA: it is a smoke test of the load only. It builds and publishes nothing and registers no load, so it cannot spoil anything. It takes a few minutes.

Start it from the browser console (same route as `runNow`) with a company code that exists in T001 of the client: send `{"canary":"<company>"}` as the body of `POST /odata/v4/run/runNow`. Read the result in `runs()` or the panel: status `canary`, and the problem line says rows, tables, peak memory and which tables stayed empty. A canary is fine when no table fails, memory stays well under 512 MB, and the empty tables are only ones the company really does not use. Then start the full run.
