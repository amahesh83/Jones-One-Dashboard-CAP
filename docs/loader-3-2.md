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
| T001, TCURF, TBSL | whole table, `MANDT` | small |
| TCURX | whole table, no client (SAP's TCURX has none) | small, 62 rows in the pilot |
| BKPF, RBKP, BSIK, BSAK | one per company code, `GJAHR` = year | about 15k rows each |
| BSEG | company code x first 6 characters of `BELNR`, from the loaded BKPF | pilot design |
| RSEG, RBCO | first 6 characters of `BELNR`, from the loaded RBKP | same pattern |
| TDPC20 | one per company code, posting date in the year | pilot design |
| TDPC21, TDPC01 | exact chain keys (`DPCNR`) per company code, from the loaded TDPC20, 200 per request | the pilot fetched five times what it kept |
| EKBE | `GJAHR` = year, in 7-day posting-date windows plus one slice before and one after, so every row of the year is covered | decision of 14 Dec: by own posting year, not PO date (PR 119) |
| EKKO | company codes with `BEDAT` in the year, then the older POs that the year's EKBE names, by exact key | PR 124 |
| EKPO, EKKN, EKET | first 7 characters of `EBELN` for the year's POs (cut back to those POs), then older POs by exact key | pilot design plus PR 124 |
| LFA1 | suppliers that appear in the loaded EKKO, RBKP, BSIK or BSAK, 200 per request | data minimisation |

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
