# Interim copy: `JOD_PILOT` into the app's RAW tables

Paper only, written 14 Dec 2026 on `main` `c037248`. Nothing here was run. **Unverified** marks anything recalled
rather than read in the repository or on screen. No credential, host, user id or real value is in this file
(`[SQUARE BRACKETS]` are placeholders). Counts come from `docs/qas-fy2025-source-counts-2026-12-14.md` and
`docs/test-evidence/README.md`.

**What this is.** The FY2025 pilot data (6,257,598 rows, counts matched SAP) already sits in `JOD_PILOT`. A one-off
copy into the app's RAW tables under one new `load_id` gives the app real data without the DP Agent and without the
step 3.2 loader. **What it is not:** a test of the loader. The loader still has to be proven separately.
The owner decides whether to use it. `JOD_PILOT` stays until this copy is done and checked; do not drop it first.

## 1. Four blockers found on `main`, before any SQL

| # | Blocker | Basis | Whose |
|---|---|---|---|
| 1 | **Eight measure builders refuse any load whose source is not `synthetic`:** `core-lifecycle`, `core-dpc`, `core-po-counts`, `core-allocation`, `core-open-commitment`, `core-commitment-ageing`, `core-timing`, `core-received` (each has `load.source !== 'synthetic'` and throws). `core-dpc` even hard-codes `source: 'synthetic'` in its reads. Invoiced, Paid, Committed and Fiscal have no such line. **Do not label real rows `synthetic` to get past it:** it breaks the provenance rule and `admin-feeds` would report real data as "synthetic only". The honest fix is a reviewed change in those builders | Verified by search at `c037248` | Codex Backend (`srv/core-*.ts`) |
| 2 | **Nothing runs build, stage and publish.** Only tests call `stageMeasure` and `publishMeasure` (`nightly-run-gaps.md`) | Verified | Codex Backend (3.3) |
| 3 | **Stage needs expected control totals from the source**, never totals derived from the loaded rows (`srv/publish.ts` comment). The decided source is row counts plus SAP's own totals tables, probe P9 not yet run (decision 30). The `JOD_TESTREF` oracle holds independent expected values per company, month and currency; **Unverified** whether it can be shaped into `ControlTotal` rows without being a circular check, because it was computed from the same copy | Verified (publish.ts, decision 30); oracle fit is an inference | Codex Backend with owner |
| 4 | **The app container must be allowed to read `JOD_PILOT`.** Same grant mechanism as `hdi-source-access-proof.md` (the pilot schema is just another source schema) | Verified: no such access exists | Owner and Codex Backend |

Until 1 to 3 are done the copy gives rows in RAW, not numbers on screen. Invoiced, Paid, Committed and Fiscal are the
measures that do not carry blocker 1.

## 2. The 20 RAW tables against the 22 pilot tables

The pilot loaded 22 tables; `db/raw.cds` and `db/raw-committed.cds` declare 20. Compared by name (verified): the two
**not** in RAW are `EBAN` (238,063 rows) and `FAGLFLEXA` (1,284,073 rows). No current measure reads them (G/L spend and
requisitions are later phases). They are not copied. The pilot tables hold every SAP column (`SELECT *`); RAW keeps a
subset, so the copy names its columns.

| RAW table | Key columns | Pilot rows (14 Dec) | Notes |
|---|---|---:|---|
| `T001` | MANDT, BUKRS | 25 | |
| `TCURX` | CURRKEY | 62 | No `MANDT` in RAW or SAP. Needs a completeness proof per Codex Backend's comment on #58 (do not hard-code 62 in code) |
| `TCURF` | MANDT, KURST, FCURR, TCURR, GDATU | 1,871 | |
| `TBSL` | MANDT, BSCHL | 65 | |
| `LFA1` | MANDT, LIFNR | 7,087 | Only vendors seen in FY2025 data |
| `RBKP` / `RSEG` / `RBCO` | MANDT, BELNR, GJAHR (+ BUZEI, COBL_NR) | 116,134 / 369,625 / 369,625 | |
| `BKPF` / `BSEG` | MANDT, BUKRS, BELNR, GJAHR (+ BUZEI) | 369,700 / 1,285,489 | |
| `BSIK` / `BSAK` | MANDT, BUKRS, BELNR, GJAHR, BUZEI | 12,609 / 275,829 | FY2025 only (decision 19) |
| `EKKO`, `EKPO`, `EKKN`, `EKET`, `EKBE` | PO number, item, and each table's own keys | **Changed by the 14 Dec reload**, see below | |
| `SAPPCE_TDPC01` / `20` / `21` | MANDT, BUKRS, DPCNR (+ DCPNR, DPNRB, DPNRS) | 5,755 / 64,015 / 181,797 | Pilot name has no slashes (**Unverified**: check the real names with the query in section 4) |

**PO family after the EKBE reload.** EKBE was reloaded by its own posting year (711,702 rows, 71,177 POs), together
with EKKO, EKPO, EKKN and EKET of the 10,497 older POs it references (EKPO 346,877, EKKN 346,930, EKET 346,879 for those
POs, all matching SAP; `docs/test-evidence/README.md`). So the pilot's PO tables hold **more than the "BEDAT in 2025"
counts** in section 2 of the counts record. The copy takes the pilot's own current counts, and the check is pilot count
equals RAW count. **Risk (inferred, not tested):** PO-cohort measures such as Committed, Open and Ageing may now count
the 10,497 older POs, unlike the oracle, which keeps a `BEDAT` filter. Compare the first published numbers with
`JOD_TESTREF` before trusting them.

## 3. Prerequisites

| Need | Done when |
|---|---|
| `JOD_PILOT` readable from the app container | The grant from `hdi-source-access-proof.md` works, count of `T001` is 25 |
| RAW tables exist in the container | The 14 Dec deploy created them (**Unverified**: check section 4 query 2) |
| Owner signed in to Database Explorer, own session | Agents never enter credentials |
| Real data handling | Build plan 0.10 rules apply; rows stay in HANA, never in the repository, PRs, logs or screenshots (README rule 9). Record counts only |

## 4. Steps (owner runs in Database Explorer; read each statement before running)

1. **Look at what is there** (metadata only):

```sql
-- pilot tables and their column types
SELECT TABLE_NAME, COLUMN_NAME, DATA_TYPE_NAME, LENGTH, SCALE
FROM SYS.TABLE_COLUMNS WHERE SCHEMA_NAME = 'JOD_PILOT' AND TABLE_NAME IN ('T001','EKPO')
ORDER BY TABLE_NAME, POSITION;
-- RAW tables in the app container (CAP writes names like JOD_RAW_T001; Unverified)
SELECT TABLE_NAME FROM SYS.TABLES WHERE SCHEMA_NAME = '[CONTAINER_SCHEMA]' AND TABLE_NAME LIKE 'JOD_RAW_%'
ORDER BY TABLE_NAME;
```

   Check, per table, that every column RAW declares exists in the pilot table, dates are 8-character text
   (`YYYYMMDD`, `00000000` kept; RAW keeps them as text), and amounts have 2 decimals. **Unverified:** the pilot's column
   types; if a date arrived as a date type, convert with `TO_VARCHAR(col, 'YYYYMMDD')` and say so in the record.
2. **One new load row.** The id is any text up to 36 characters; **Unverified** that no code assumes a UUID. The
   source label is truthful and is 20 characters at most:

```sql
INSERT INTO "[CONTAINER_SCHEMA]"."JOD_RAW_LOADS" (LOAD_ID, SOURCE, CLIENT, LOADED_AT)
VALUES ('[LOAD_ID]', 'qas-pilot-copy', '300', CURRENT_UTCTIMESTAMP);
```

   The loader, when built, will set `source` and `client` itself (`load/synthetic.ts` comment: "set here and nowhere
   else"). This is a manual exception for a throwaway copy; record it in the PR or hand-off.
3. **Copy each table, smallest first**, with the column list RAW declares and a client filter (shown for `T001`; repeat
   per table, no `MANDT` filter for `TCURX`):

```sql
INSERT INTO "[CONTAINER_SCHEMA]"."JOD_RAW_T001" (LOAD_ID, SOURCE, MANDT, BUKRS, BUTXT, WAERS)
SELECT '[LOAD_ID]', 'qas-pilot-copy', MANDT, BUKRS, BUTXT, WAERS
FROM "JOD_PILOT"."T001" WHERE MANDT = '300';
```

   Large tables (`BSEG` 1.29 M rows, `EKBE`, `BSAK`): these are plain column tables inside HANA, so no DP Agent limit
   applies, but run one table at a time and watch memory. If a statement runs long, split by `BUKRS` or by the first
   characters of the document number as the pilot did. **Unverified:** how long each takes; the pilot's inside-HANA rates
   are not recorded.
4. **Check each table straight after copying:**

```sql
SELECT COUNT(*) FROM "[CONTAINER_SCHEMA]"."JOD_RAW_T001" WHERE LOAD_ID = '[LOAD_ID]';
SELECT COUNT(*) FROM "JOD_PILOT"."T001" WHERE MANDT = '300';
```

   The two numbers must be equal. A mismatch means stop, not retry: delete only rows with that `LOAD_ID` for that
   table (`DELETE ... WHERE LOAD_ID = ...`), find the cause, copy again.
5. **Keep a table of counts** (table, pilot count, RAW count, seconds) in a private file. In the repository record only
   "N tables, all counts equal".
6. **Spot-check amounts without exposing values:** compare one digest per table between pilot and RAW, for example the
   sum of `HASH_SHA256` over the key columns. Record only equal or not equal.
7. **Do not drop `JOD_PILOT`** until the loader is live. The copy is repeatable from it.

## 5. After the copy

| Next | Whose |
|---|---|
| Fix blocker 1 (the eight builders), then run build, stage and publish for one measure | Codex Backend |
| Compare the first published figures with `JOD_TESTREF` (`docs/test-evidence/test-cases.md`) | Owner with Claude on request |
| Check `admin-feeds` shows `qas-pilot-copy` as "loaded", not "synthetic only" | Verified in `srv/admin-feeds.ts` line 46 |
| Delete the copy load when the real loader's first load replaces it | Owner |

## 6. What can go wrong

| Risk | Basis |
|---|---|
| Core builders read each RAW table of a load whole (`nightly-run-gaps.md`). `BSEG` at 1.29 M rows has never been built on HANA | Verified in docs; the failure is inferred |
| Older POs (10,497) change PO-cohort measures | Inferred |
| Source label could be refused by a gate other than the eight above (for example a sign-in or scope rule) | Not searched beyond `srv/core-*.ts`, `srv/admin-feeds.ts` and `srv/*publish.ts` |
| Names, vendors and documents are real: names stay hidden for non-admins (decision 14) only if the screens enforce it. Checked in the app, not here | Unverified |
