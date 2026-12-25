# App loader (build plan 3.2): claim and contract

Builder: Claude Code, `claude-sonnet-5-5`, effort high. Claimed 14 Dec 2026 18:30 UTC on the owner's
instruction (issue #58). Codex Backend no longer builds 3.2, the run-now job or the HDI grants.

## What this PR series delivers

| PR | Content |
|---|---|
| 1 (this) | Loader: slice planner, executor, count check, load log, discard of failed loads. Tested with synthetic source tables in SQLite |
| 2 | Run-now job: load, build, stage, publish; admin-only trigger; control totals from an outside source |
| 3 | Lift the `synthetic` source guard in the eight canonical-ledger builders (real label, provenance kept) |

## Contract with the HDI grants thread (step 2.1)

The loader reads the source only through **relations in the app's own HDI container**, one per SAP table,
named `SRC_<TABLE>` (the slash is dropped: `SRC_SAPPCE_TDPC20`). Columns carry the SAP field names.
Each relation is a synonym or virtual table that points at `ECC_QAS` (QAS) or at `JOD_PILOT` (the throwaway
pilot copy). The loader never names `ECC_QAS` or `JOD_PILOT` itself. Names can be overridden in
`cds.env.jod.load.sources` (table to relation name) so the grants thread is free to pick other names.

## Rules built in (owner rule, 14 Dec 14:51 UTC)

Small slices, literal filters, client 300 on every client table, FY filter in the SAP request, count check per
slice against the source with the same predicate, one log row per table, Streaming Read untouched (a
setting of the remote source, not of the loader), one slice at a time, EKBE by its own posting year.

## How a load runs (PR 1)

`loadFromSource(db, { year, client, source, schema?, relations? })` in `load/loader.ts`; the slice list is in `load/plan.ts`.

| Table | Slices | Why |
|---|---|---|
| T001, TCURF, TBSL, T074T | whole table, `MANDT` | small |
| TCURX | whole table, no client (SAP's TCURX has none) | small, 62 rows in the pilot |
| BKPF, RBKP, BSIK, BSAK, BSID, BSAD | one per company code, `GJAHR` = year | about 15k rows each |
| BSEG | company code x first 6 characters of `BELNR`, from the loaded BKPF | pilot design |
| RSEG, RBCO | first 6 characters of `BELNR`, from the loaded RBKP | same pattern |
| TDPC20 | one per company code, posting date in the year | pilot design |
| TDPC21, TDPC01 | exact chain keys (`DPCNR`) per company code, from the loaded TDPC20, 200 per request | the pilot fetched five times what it kept |
| EKBE | `GJAHR` = year, in 7-day posting-date windows plus one slice before and one after, so every row of the year is covered | decision of 14 Dec: by own posting year, not PO date (PR 119) |
| MSEG | `MJAHR` = year, one slice (MSEG has no posting date: `BUDAT` belongs to MKPF) | evidence work |
| EKKO | company codes with `BEDAT` in the year, then the older POs that the year's EKBE names, by exact key | PR 124 |
| EKPO, EKKN, EKET | first 7 characters of `EBELN` for the year's POs (cut back to those POs), then older POs by exact key | pilot design plus PR 124 |
| LFA1 | suppliers that appear in the loaded EKKO, RBKP, BSIK or BSAK, 200 per request | data minimisation |
| PROJ, PRPS | whole table, `MANDT` (no fiscal year); cut by digits of `PSPNR` only if the agent runs out of memory | project and WBS element masters |
| RPSCO, load year | one per value type 04, 21 and 22, WBS element objects, ledger 0001 and plan version 000; cut by digits of `OBJNR` only if out of memory | one count check per value type |
| RPSCO, earlier years | every fiscal year before the load year (no later year) of all WBS elements of the projects with a row of value type 04, 21 or 22 in the load year, the same ledger, version and value types, 200 elements per request | owner, 25 Dec: the years before, for active projects |
| SETHEADER, SETHEADERT, SETNODE, SETLEAF | whole, `MANDT` and set class 0102 (English texts) | cost element groups; all of them, so no group name is in the code |
| CSKU | English names for the loaded companies' charts of accounts | cost element names |

Each slice is one transaction: insert from the source, count RAW with the slice filter, count the source with the same
filter, compare (a difference rolls the slice back), then cut back rows fetched only because the slice was wider
than the key set. A failure is tried once more; an out-of-memory failure cuts the slice smaller (next prefix character,
half the list, half the date window). Anything left over removes every RAW row of the load, and the `jod.raw.Loads` row
is written only at the end. `jod.load.LoadLog` keeps one row per table (start, end, seconds, slices, retries, source rows,
loaded rows, trimmed rows, status, note), also for a failed load.

The EKBE slices for dates before and after the year cannot be cut smaller; an out-of-memory failure there fails the load. That is fine at FY2025 volumes (the pilot had no such rows to speak of) and is a known limit.

Not in this PR, on purpose: `EBAN` and `FAGLFLEXA` (loaded in the pilot, but not in `db/raw.cds`, and no measure reads
them); the delta mode (decision 30, after the full load works); the run-now job (PR 2).

## Not proven by this PR (needs the first run on `jod-dev`)

| Point | Why it is open |
|---|---|
| Date columns | Slices compare `BUDAT`, `BEDAT`, `PSTNG_DATE` with `'YYYYMMDD'` text, as RAW stores them. If the ABAP adapter shows `DATS` as a date type, HANA converts the literal; not tested here |
| `LIKE 'prefix%'` and `IN (...)` pushed to SAP | The pilot used both and they worked; whether the adapter pushes them down is unproven (Codex Backend review, #58) |
| `COUNT(*)` against the source | Runs once per slice. If the adapter fetches rows to count, the run takes about twice as long. It is on by default and cannot be switched off |
| Time | Pilot: 38.5 min for 22 tables. This load has more slices and a second count per slice; expect more, measure it |

## Run now (second PR): `load/run-now.ts`, `srv/run-service.ts`

An admin starts `POST /odata/v4/run/runNow` (no parameters); `GET /odata/v4/run/runs()` shows the 20 newest runs with
one result per measure. The run goes on in the background (a load takes tens of minutes), commits slice by slice, and
holds one lock (`jod.load.RunLock`): a second start answers 409 `RunInProgress`; the running process writes a heartbeat
on its run (`Runs.heartbeat_at`) every minute, and a lock whose run has not beaten for 5 minutes is a dead process's and is taken over (the run behind it is
failed, compare-and-swap on the beat it saw). A sweep every minute does the same for runs nobody tries to start over. Only a stale lock is ever taken, so several instances or a separate worker can share it. Year, client, source label, schema or relations and the totals relations come from the
deployment setting `jod.load` in `CDS_CONFIG`, never from the caller. Every start writes an audit row (`run:<id>`).

Steps: load into RAW (fails the run if any slice fails); then, per measure, build CORE, stage against the
**outside** control totals and publish only a `checked` version. A measure that cannot be built or checked does not
stop the others, and never goes live. Measures wired so far: Invoiced.

Control totals (`load/controls.ts`): the expected totals must come from outside the loaded rows
(`srv/publish.ts`). The source is a relation named in `jod.load.controls.invoiced` with the columns company, month
(`YYYYMM` or `YYYY-MM`), basis, currency, lines and total; rows of one group are added. With nothing configured
the measure is staged as failed ("No control totals from the source") and nothing goes live. Decision 30 names
SAP's own totals tables (`FAGLFLEXT`, `LFC1`) as the source once probe P9 confirms them; until then a relation
filled from the independent FY2025 oracle can be named for testing.

Example (`CDS_CONFIG`):
`{"jod":{"load":{"year":"2025","schema":"JOD_PILOT","controls":{"invoiced":{"relation":"\"JOD_TESTREF\".\"EXP_INVOICED\"","columns":{"company_code":"BUKRS","period":"PERIOD","basis":"BASIS","currency":"CCY","lines":"LINES","total":"AMOUNT"}}}}}}`

## Resume per table (15 Dec 2026)

A load writes a `jod.load.LoadHeader` row (year, client, source, a hash of the plan's table order, state `loading`) before its first RAW
write, and marks a table's `LoadLog` row `complete` only when every plan of that table has finished. If the process dies or the run is
displaced, `runNow(resume: true)` carries on **the same load id**: tables marked complete are kept, everything else the attempt wrote
(RAW rows, log rows, progress rows of the other tables) is removed, then those tables are loaded again. Redoing the whole unfinished
table, not the unfinished slice, is what makes a crash between a slice's commit and its log row harmless (nothing is doubled).

| Rule | Why |
|---|---|
| Only the same year, client, source and plan | A different plan or source would mix two loads under one id |
| Only within 24 hours (`RESUME_WINDOW_MS`) | The source moves; older partial loads are removed by the start-up cleanup |
| Only when the earlier run is not still running | The live run owns the load |
| A displaced run (lost its lock) leaves its rows | The process that took over may be resuming that load; every slice also checks the lock row inside its own transaction (`fenceLock`), so a slice of a displaced run cannot commit after the takeover |
| A failed count check still discards the whole load | A data failure is not a crash; it is not resumable |

Not covered: the source changing between the two attempts (the per-slice count check catches rows that differ in the tables redone, not in the
tables kept). Measure builds are not resumed; they are minutes, not tens of minutes, and a resumed run rebuilds every measure.
