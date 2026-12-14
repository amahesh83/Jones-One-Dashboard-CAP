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
3. Point the app's measure tests at `EXP_*` for the company, month and currency of interest; read the tolerance and the "lower bound" flags in [test-cases.md](test-cases.md).

## Important caveat: EKBE was loaded by PO date

The pilot's EKBE holds history for POs dated in 2025, so it misses 48,521 invoice lines (13.2%) for older POs invoiced in 2025 (PR 119). Anything that depends on invoice or receipt events is a **lower bound** until EKBE is reloaded by invoice/posting year: Invoiced (PO origin), Received, Timing, and the Invoiced-based Supplier classes and Incomplete origin. Committed, Open commitment, PO counts, Ageing, Allocation and Lifecycle by PO cohort are complete for POs dated in 2025.
