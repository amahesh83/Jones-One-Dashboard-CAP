# QAS FY2025 source counts and sizing, 2026-12-14

**What this is.** Counts and sizes only, read on QAS client 300 for the FY2025 load. No row, name,
document number or credential is recorded here. A count is not a measure check.

- **Authority:** the owner approved reading QAS data for 2025 only (thread message, 2026-12-14),
  with QAS already logged on in SAP GUI. Display and reporting only.
- **Route:** SAP GUI session on QAS client 300, transaction `DB02`, SQL Editor, `SELECT` only. SE16N
  was used once for the `T001` count. Nothing was written, no transaction was changed.
- **Source:** QAS client 300, HANA database schema `SAPABAP1`.
- **Rows read:** aggregates only. No business row was displayed or kept.

## 1. Checks against the open items

| Check | Result | Note |
|---|---|---|
| `T001` company codes (SE16N, number of entries) | **25** | Matches the 25 in `docs/sap-access.md` section 5 |
| Company codes with FY2025 documents (`BKPF`) | 19 | 6 of the 25 have no FY2025 posting |
| Company codes with FY2025 purchase orders (`EKKO`) | 18 | |
| Fiscal year variant `K4` in `T009` | 1 row | `T009B` has 0 rows for 2025, so `K4` carries no year-specific periods here. Not checked further |
| Posting periods used in `BKPF` for 2025 | 12 | |
| FY2025 `BSEG` lines without a `BKPF` header (same client, company code, document, year) | **0** | Header and lines load as a consistent set |

## 2. FY2025 row counts, client 300

Filter per table. `MANDT = '300'` everywhere (`RCLNT` for `FAGLFLEXA`).

| Table | FY2025 rows | Filter | Share of all rows in table |
|---|---:|---|---:|
| BKPF | 369,700 | `GJAHR = 2025` | 12.0% |
| BSEG | 1,285,489 | `GJAHR = 2025` | 12.2% |
| BSIK (open vendor items) | 12,609 | `GJAHR = 2025` | 22.9% |
| BSAK (cleared vendor items) | 275,829 | `GJAHR = 2025` | 12.2% |
| RBKP | 116,134 | `GJAHR = 2025` | 11.0% |
| RSEG | 369,625 | `GJAHR = 2025` | 11.1% |
| RBCO | 369,625 | `GJAHR = 2025` | 11.1% |
| FAGLFLEXA | 1,284,073 | `RYEAR = 2025` | 12.2% |
| EKKO | 65,942 | `BEDAT` 2025-01-01 to 2025-12-31 | 10.0% |
| EKPO (via EKKO) | 306,896 | header `BEDAT` in 2025 | 10.6% |
| EKKN (via EKKO) | 306,902 | header `BEDAT` in 2025 | 10.6% |
| EKET (via EKKO) | 306,896 | header `BEDAT` in 2025 | 10.6% |
| EKBE (via EKKO) | 689,138 | header `BEDAT` in 2025 | 10.6% |
| EKBE (by its own `GJAHR`) | 711,702 | `GJAHR = 2025` | 11.0% |
| EBAN | 238,063 | `ERDAT` in 2025 | 11.6% |

Points to settle before the load:

| Point | Why it matters |
|---|---|
| `BSIK` counts open items posted in 2025 only | Decision 19: no older open items, so open and unpaid totals leave out older items |
| `EKBE` differs by 22,564 rows between "PO dated 2025" and "document year 2025" | Receipts and invoices in 2025 for POs dated earlier are inside the second filter only. A decision is needed on which one is FY2025 |
| `EKPO`, `EKKN`, `EKET` follow their PO header date | The TST record (2026-11-27) used each table's own creation date; the counts differ. The header join keeps lines with their header |
| `/SAPPCE/TDPC01`, `TDPC20`, `TDPC21`, `TDPC22` not counted | Reached through `BKPF` (see `docs/field-evidence.md`); to do with the load design |
| Master and customizing tables (`LFA1`, `LFB1`, `LFM1`, `MARA`, `MAKT`, `T001`, `TBSL`, `TCURR`, `T024`) | Small, not year-based; load whole (section 3) |

## 3. Whole-database size (all years, all clients), for sizing

From `SYS.M_TABLES` (metadata, not business data). `TABLE_SIZE` is the HANA memory size in bytes
on the source, which is a size guide only, not the size after loading into the target.

| Table | Rows, whole table | Size, MB |
|---|---:|---:|
| FAGLFLEXA | 10,522,760 | 635.1 |
| EKBE | 6,491,876 | 530.6 |
| BSEG | 10,540,957 | 506.2 |
| BSAK | 2,268,052 | 281.0 |
| EKPO | 2,902,314 | 230.4 |
| BKPF | 3,085,369 | 186.0 |
| EKET | 2,902,508 | 119.6 |
| EBAN | 2,050,355 | 114.4 |
| RSEG | 3,317,412 | 105.4 |
| EKKN | 2,900,108 | 101.4 |
| RBCO | 3,317,477 | 95.2 |
| RBKP | 1,053,624 | 69.8 |
| /SAPPCE/TDPC21 | 1,456,641 | 49.4 |
| EKKO | 662,624 | 28.1 |
| /SAPPCE/TDPC20 | 506,642 | 20.2 |
| BSIK | 55,051 | 7.7 |
| MAKT | 73,116 | 4.5 |
| LFA1 | 22,900 | 3.7 |
| MARA | 73,116 | 3.4 |
| /SAPPCE/TDPC01 | 40,195 | 2.9 |
| LFB1 | 30,068 | 1.5 |
| LFM1 | 16,210 | 0.9 |
| T001 | 153 | 0.6 |
| TCURR | 18,528 | 0.5 |
| TBSL | 195 | 0.1 |
| T024 | 76 | 0.1 |

**Estimate for FY2025 (14 transaction tables above): about 6.0 million rows and about 350 MB**,
taken as each table's FY2025 share of rows times its whole-table size. A guess to plan with. The
real size in the target is measured after the first load (build plan 3.7).

## 4. What the shares say about 2012 to 2026

FY2025 is 10% to 12% of every year-based table. **Inference, not checked:** if the whole-table rows
are mostly client 300, QAS holds roughly 8 to 10 years of documents, not 15, so the table counts
above would be an upper limit for what QAS can supply. Section 3 counts all clients and years; no
other year was read. Taking those totals as the whole history, the 14 transaction tables are about
**52 million rows and about 3.0 GB** on the source. This is a ceiling set by what QAS holds today. Loading
time is measured in section 5, with the full-history estimate in section 5.1.

## 5. Load benchmark (measured 14 Dec 2026, UTC)

Path: SAP ECC QAS client 300 (read only) to DP Agent (ABAP adapter, Streaming Read off) to virtual tables
to real column tables in the pilot schema `JOD_PILOT` on the shared HANA Cloud instance. Every table
below was loaded with a filter for client 300 and FY2025 (see section 7 for the filters). "Rows" is the
count after loading; for every table that has a SAP count in section 2 the two numbers are identical.

| Table | Start (UTC) | Seconds | Rows | MB in HANA | Rows per second | Chunks | Errors or retries |
|---|---|---:|---:|---:|---:|---|---|
| T001 | 13:26:09 | 0.7 | 25 | 1.2 | 36 | 1 | none |
| TBSL | 13:26:08 | 0.5 | 65 | 0.2 | 133 | 1 | none |
| TCURX | 13:26:09 | 0.4 | 62 | 0.1 | 149 | 1 | none |
| TCURF | ~14:40 | 0.4 | 1,871 | 0.2 | 4,214 | 1 | none |
| RBKP | 13:26:42 | 22.1 | 116,134 | 7.2 | 5,264 | 1 | none |
| BSIK | 13:27:40 | 3.9 | 12,609 | 1.7 | 3,273 | 1 | none |
| EKKO | 13:27:44 | 10.9 | 65,942 | 2.1 | 6,039 | 1 | none |
| BSAK | 13:27:55 | 57.3 | 275,829 | 14.1 | 4,815 | 1 | none |
| EBAN | 13:28:52 | 46.3 | 238,063 | 11.3 | 5,142 | 1 | none |
| BKPF | 13:29:39 | 49.1 | 369,700 | 13.2 | 7,532 | 1 | none |
| RSEG | 13:30:28 | 41.5 | 369,625 | 6.6 | 8,902 | 1 | none |
| RBCO | 13:31:09 | 31.1 | 369,625 | 5.7 | 11,878 | 1 | none |
| EKPO | 14:00:13 | 169.6 | 306,896 | 23.8 | 1,809 | 69 | 1 failed try (see below) |
| EKKN | 14:03:03 | 77.3 | 306,902 | 7.4 | 3,971 | 69 | none |
| EKET | 14:04:20 | 78.3 | 306,896 | 8.9 | 3,920 | 69 | none |
| EKBE | 14:05:38 | 124.9 | 689,138 | 30.7 | 5,515 | 69 | none |
| BSEG | 14:14:20 | 843.1 | 1,285,489 | 42.1 | 1,525 | by company code and document block | none |
| FAGLFLEXA | 14:28:23 | 349.3 | 1,284,073 | 42.4 | 3,676 | by company code and document block | none |
| SAPPCE_TDPC20 | ~14:40 | 16.3 | 64,015 | 1.8 | 3,939 | 25 (company codes) | none |
| LFA1 | ~14:40 | 5.2 | 7,087 | 1.8 | 1,368 | 1 | none |
| SAPPCE_TDPC21 | ~14:46 | 225.3 | 181,797 | 36.1 | 807 | 283 | none |
| SAPPCE_TDPC01 | ~14:50 | 157.2 | 5,755 | 0.6 | 37 | 283 | none |
| **Total** | | **2,311 s (38.5 min)** | **6,257,598** | **259** | **2,708 average** | | |

Notes on the table:

- **One failed try.** The first EKPO load asked for all 307k rows in one request and the DP Agent stopped
  with "No more memory available to add rows to an internal table". Nothing was committed. The load was
  repeated in 69 small requests and worked. The PO item tables (EKPO, EKKN, EKET, EKBE) were then loaded
  twice by mistake; the second run is shown. First run for comparison: EKPO 182.5 s, EKKN 72.8 s, EKET 80.9 s,
  EKBE 125.5 s. The two runs are within 8% of each other, so the timings are repeatable.
- **TDPC21 and TDPC01 fetch too much.** The chunks are blocks of 100 chain numbers; the loader fetched
  1,007,666 TDPC21 rows and 23,012 TDPC01 rows and then deleted what was not in the FY2025 chains. At the
  fetched volume the speed is about 4,470 rows per second, but only 18% of TDPC21 rows were needed.
  A production loader should select the exact chain keys instead (section 7).
- **TDPC21 and TDPC01 headers** have no independent SAP count yet (PR 105 open point). The loaded rows are
  every row of the FY2025 chains in TDPC20 (64,015 rows, 5,755 chains).
- MB in HANA is the column-store memory size after loading, from the HANA system view.
- Only the load itself is timed; the time to write the SQL, the wrong start and the duplicate run are not.

### 5.1 Estimate for a full 2012 to 2026 load

Rows are the whole-database counts from section 3 (all years, all clients, so a ceiling) divided by the
rate measured above for the same table. This assumes the speed stays the same on bigger volumes.

| Table | Rows (section 3) | Measured rows per second | Estimated time |
|---|---:|---:|---|
| BSEG | 10,540,957 | 1,525 | 1 h 55 min |
| FAGLFLEXA | 10,522,760 | 3,676 | 48 min |
| TDPC21 (as loaded now) | 1,456,641 | 807 | 30 min |
| EKPO | 2,902,314 | 1,809 | 27 min |
| TDPC01 (as loaded now) | 40,195 | 37 | 18 min |
| EKET | 2,902,508 | 3,920 | 12 min |
| EKKN | 2,900,108 | 3,971 | 12 min |
| EKBE | 6,491,876 | 5,515 | 20 min |
| BSAK | 2,268,052 | 4,815 | 8 min |
| BKPF | 3,085,369 | 7,532 | 7 min |
| EBAN | 2,050,355 | 5,142 | 7 min |
| RSEG | 3,317,412 | 8,902 | 6 min |
| RBCO | 3,317,477 | 11,878 | 5 min |
| RBKP | 1,053,624 | 5,264 | 3 min |
| Others (EKKO, TDPC20, BSIK, LFA1) | 1,247,217 | 1,400 to 6,000 | 5 min |
| **Total** | **about 54.1 million** | | **about 5.4 hours** |

Read this as 5 to 8 hours, not as a promise: it ignores more chunks and bigger company-code blocks, and
it was measured with one stream, at one time of day, with the agent on a laptop (deviation D2). With exact
chain keys for the two DPC tables the total drops by about 40 minutes. Streaming Read stays off by owner
decision (14 Dec); it was not tested. A nightly full reload is not realistic at this speed; a nightly
delta is (section 4 and the delta layers in the build plan).

## 6. Coverage against the raw tables the app needs (`db/raw.cds`)

All 20 raw tables are loaded for FY2025. Two more were loaded for analysis. Nine were left out on purpose.

| Table | In raw.cds | Loaded rows | Note |
|---|---|---:|---|
| T001, TCURX, TCURF, TBSL | yes | 25, 62, 1,871, 65 | small reference tables, whole table for client 300 |
| LFA1 | yes | 7,087 | only vendors that appear in the FY2025 data |
| RBKP, RSEG, RBCO | yes | 116,134, 369,625, 369,625 | GJAHR 2025 |
| BKPF, BSEG | yes | 369,700, 1,285,489 | GJAHR 2025 |
| BSIK, BSAK | yes | 12,609, 275,829 | GJAHR 2025; open items from older years are not loaded (decision 19) |
| EKKO, EKPO, EKKN, EKET | yes | 65,942, 306,896, 306,902, 306,896 | purchase orders with document date in 2025, with all items |
| EKBE | yes | 689,138 | all history lines of those POs (the GJAHR filter would give 711,702, open point in section 1) |
| SAPPCE_TDPC01 / 20 / 21 | yes | 5,755 / 64,015 / 181,797 | chains with a posting date in 2025 |
| EBAN | no | 238,063 | purchase requisitions, created in 2025 |
| FAGLFLEXA | no | 1,284,073 | new G/L line items, RYEAR 2025 |
| Left out | | | MARA, MAKT, T009, COEP, PRPS, EKBZ, CDHDR, CDPOS, TDPC22: not in `db/raw.cds` and not requested |

## 7. Loader design requirements (owner rule, 14 Dec 2026, 14:51 UTC)

The app loader (build plan 3.2) and production must use the design that worked here.

1. **Small requests, never whole tables.** One big pull ran the agent out of memory. Each request must be a
   slice that returns a few thousand rows.
2. **Slice keys per table.**

| Table(s) | Slice key | Slice size |
|---|---|---|
| EKPO, EKKN, EKET, EKBE | first 7 characters of the PO number (from the loaded EKKO headers) | about 1,000 POs, 69 slices |
| BSEG, FAGLFLEXA | company code and first 6 characters of the document number (from the loaded BKPF headers) | up to 10,000 documents |
| SAPPCE_TDPC20 | company code, posting date in the year | 25 slices |
| SAPPCE_TDPC21, SAPPCE_TDPC01 | company code and first 8 characters of the chain number, from loaded TDPC20 | 100 chain numbers; production should use the exact chain keys instead (18% of the rows fetched here were kept) |
| Headers and small tables | one request with the year filter | up to 370k rows worked |

3. **Year filter goes into the SAP request.** Use literal values in the request text; variables were not proven to be pushed down.
4. **Client 300 filter on every table.** Read only, never write to SAP.
5. **Count check per table.** The loaded count must equal the SAP count for the same filter. A mismatch fails the run.
6. **Timing log per table.** Start, end, seconds, rows, slice count and a note, as in section 5.
7. **Streaming Read stays off** (owner decision, 14 Dec).
8. **One stream at a time** until a parallel test shows the agent memory holds.
9. The pilot schema `JOD_PILOT` and its virtual tables are throwaway. Drop them once the loader is live.
