# FY2025 test evidence for every measure

Purpose: a test oracle. When screens and calculations are live, every number can be compared with an expected value
that was computed independently from the FY2025 QAS copy and cross-checked against SAP.

**This folder holds method, SQL and test-case structure only. It holds no real values.**

| File | What it is |
|---|---|
| [measure-inventory.md](measure-inventory.md) | All 17 measures: definition, rules, formulas, source tables, filters, currency, buckets, status rules, oracle table and grain |
| [sap-cross-check-method.md](sap-cross-check-method.md) | How HANA and SAP were compared (digest technique, DB02 SQL editor recipe, WebGUI spot checks, bounds) and what matched |
| [test-cases.md](test-cases.md) | Test-case structure with synthetic placeholders: per measure and per edge case, how to read the expected value |
| [coverage-and-gaps.md](coverage-and-gaps.md) | Coverage table (measure, expected computed, SAP cross-checked, open gaps) and every known difference or gap |
| [sql/](sql/) | Rebuild scripts for the oracle (placeholders for schema and client) and SAP digest templates |

## Where the real values are (not in git)

| What | Where |
|---|---|
| Expected values, row-level reference tables, edge-case samples | HANA schema `JOD_TESTREF` on the shared development instance (29 tables: `EXP_*` expected, `TR_*` reference). It is independent of `JOD_PILOT`: dropping or reloading the pilot schema does not remove it. |
| Headline totals and the table list | Private file `/mnt/project-files/test-evidence/expected-headlines-private.md` (real totals, never attached to a pull request) |

Rules that apply: synthetic data only in git; QAS client 300, FY2025, display only, SELECT only; the owner signs in, no credentials are entered by an agent; row keys (PO numbers, vendors, documents) stay in `JOD_TESTREF` only.

## How to use it

1. After a pilot reload (for example EKBE by invoice year), run `sql/00` to `sql/90` against the new pilot schema into a fresh oracle schema.
2. Compare the new oracle with the previous one (`EXCEPT` both ways) to see exactly what moved.
3. Point the app's measure tests at `EXP_*` for the company, month and currency of interest; read the tolerance flags in [test-cases.md](test-cases.md) (the "lower bound" flags for the EKBE-dependent measures are lifted by the reload above, except Timing for older POs).

## EKBE reload (14 Dec 2026): what changed

The pilot's EKBE was first loaded by PO date and missed 48,521 invoice lines (13.2%) for older POs invoiced in 2025 (PR 119). It was reloaded by its own posting year 2025 (711,702 rows, 71,177 POs) together with EKKO, EKPO, EKKN and EKET of the 10,497 older POs it references. Every count matches SAP (DB02): EKBE 711,702, POs 71,177, EKPO 346,877, EKKN 346,930, EKET 346,879 for those POs.

| Measure | State now |
|---|---|
| Invoiced (PO origin), supplier classes, incomplete origin | Rebuilt by `sql/60`. PO-origin included lines 320,440 to 368,961 (+48,521, the PR 119 finding); non-PO 83,215 unchanged. Earlier tables kept as `*_PREV`. |
| Received, Timing | Event basis in `sql/62` (`*_EV` tables, receipts and invoices posted in 2025). Timing stays partial for older POs whose goods receipt was posted before 2025 (row kind UNKNOWN). |
| Paid | `sql/65`, table `EXP_PAID`. Independent of EKBE (BKPF, BSIK, BSAK, TBSL). |
| Committed, Open, PO counts, Ageing, Allocation, Lifecycle | PO-cohort measures (POs dated 2025). Unchanged: `TR_PO_LINE` keeps the `BEDAT` filter, so the older POs in the pilot do not enter these tables. |

Caution for tests that read the pilot directly: `JOD_PILOT.EKKO/EKPO` now also hold older POs, so any statement on the pilot without the `BEDAT` 2025 filter returns more rows than before.
