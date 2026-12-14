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
