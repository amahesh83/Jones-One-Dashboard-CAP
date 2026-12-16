# Before any full run on `jod-dev`: checklist

Written 15 Dec 2026 after the first run failed twice (HANA column-name case, then out of memory). Every row is a thing that was not tested
anywhere except on `jod-dev` itself. Do the rows in order; stop at the first one that fails and tell Claude.

| # | Check | Pass when | How |
|---|---|---|---|
| 1 | All PRs for this run are merged, `npm test` green on the merge head | `verify` green on `main` | GitHub |
| 2 | Redeployed from that head; apps started | `cf apps` shows `jod-srv` and `jod-approuter` started | `end-to-end-test-day.md` |
| 3 | `jod.load` and `jod.load.controls` are in jod-srv's `CDS_CONFIG` | both appear | `cf env jod-srv` (and `deploy/test.mtaext` in step) |
| 4 | The JOD_TESTREF read grant exists for the current runtime users | one control view can be read by the app | re-run the GRANT script if a redeploy rotated the users |
| 5 | DP Agent connected | the remote source answers | DBX: `SELECT COUNT(*) FROM <container>.SRC_T001` is 25 (run as the app's runtime user via the first canary in inline mode, not as DBADMIN; under `execution=task` there is no canary — see row 6) |
| 6 | **Canary run** passes **(inline mode only)**: `POST /odata/v4/run/runNow` with `{"canary":"<company>"}` — **under the go-day config (`execution=task`) skip the canary**: `srv/run-service.ts` (line 56) rejects a canary in task mode with 400 "A canary run needs inline execution". The rebuild path (`{"rebuild":true}`, queued then claimed by a CF task) is unaffected | status `canary`, no table failed, peak memory well under 512 MB, only expected tables empty — or, in task mode, an explicit note that the canary was skipped for this reason | `end-to-end-test-day.md`, section "Canary run" |
| 7 | Four quick facts proven on `jod-dev` (below) | each answered and written down | DBX / the canary log |
| 8 | Memory for the full run: the run is started as a CF task with 4 GB | `cf run-task ... -m 4G -k 2G` | `cf-task-run.md` |
| 9 | `cf logs jod-srv > file` is streaming | the file grows | BAS terminal, started before the run |

The four facts (from the audit, section 3):

| Fact | Why it matters | How to prove it |
|---|---|---|
| `LIKE 'prefix%'` and `IN (200 values)` are pushed down to SAP by the DP Agent | if not, one BSEG slice pulls the whole 10.5M-row table | canary log: seconds per slice (seconds = pushed, minutes = not), or `M_REMOTE_STATEMENTS` |
| Blank SAP fields arrive as `''`, `' '` or NULL | Paid's reversal and clearing rules test `!item.UMSKZ`, `!header.STBLG`, `!item.AUGBL` | DBX on `JOD_PILOT`: `SELECT COUNT(*) FROM BKPF WHERE STBLG = ' '`, `= ''`, `IS NULL` |
| Control amounts print as plain decimals | `CAST(SUM(x) AS NVARCHAR)` can give `1.5E3`, which the app refuses | `SELECT CAST(SUM(AMOUNT) AS NVARCHAR(40)) FROM JOD_TESTREF.CTL_OPEN` |
| IN lists of 2,000 values in CAP queries work on HANA | PO ledger, Received and Timing use them | covered by the first build on `jod-dev` |

A canary proves the load only. It does not show full-volume memory, full-year timing, or any build, publish or control-view SQL on HANA.
