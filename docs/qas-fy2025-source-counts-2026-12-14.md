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
time is **not** measured yet; section 5 is filled after the load.

## 5. Load benchmark (to fill in after the load)

| Table | Start | End | Seconds | Rows | MB | Rows per second | Errors or retries |
|---|---|---|---:|---:|---:|---:|---|
| (filled during the FY2025 load) | | | | | | | |

The extrapolation to a full 2012 to 2026 load is rows (section 3) divided by the measured rows per
second per table. It will be written here with the measured numbers.
