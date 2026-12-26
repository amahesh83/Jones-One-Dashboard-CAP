# Project cost and margin

Status: **draft, synthetic implementation; not certified and not reconciled to SAP.** Finance has not confirmed the
definition. The reference app has no such report, so there is no parity case against it.

## Definition

Revenue, actual cost, margin and commitment of each project that had an actual or commitment posting in the loaded year,
by project, WBS element and cost element. The main figures run from the project's start to the end of the loaded year;
the loaded year is shown beside them. Commitment is the sum of the fiscal years up to the loaded year. It is not a consolidated margin: sales and costs between group companies are
included.

## Tooltip

"Project costs as SAP holds them in its project totals, in EUR (SAP's own stored amounts, not the app's exchange
rates). Margin is revenue less actual cost, to the end of the loaded year. Commitment is what is dated up to the loaded
year, purchase orders and requisitions apart, and is not the app's Open Commitment. Not a consolidated margin: sales and costs between group
companies are included."

## Source fields

| Field | Source | Use |
|---|---|---|
| `WLP00`-`WLP16` | `RPSCO` | Amount of a row in ledger currency; the 17 columns are added |
| `WRTTP`, `BELTP` | `RPSCO` | Actual (04) or commitment (21, 22); cost (1) or revenue (2) |
| `LEDNR`, `VERSN` | `RPSCO` | Ledger 0001 and version 000 only |
| `GJAHR` | `RPSCO` | Fiscal year |
| `ACPOS` | `RPSCO` | Cost element |
| `PSPNR`, `PSPHI`, `PBUKR`, `OBJNR` | `PRPS` | WBS element, its project and company |
| `PSPID`, `POST1` | `PROJ` | Project number and name |
| `KTEXT`, `LTEXT` | `CSKU` | Cost element name |
| `SETNODE`, `SETLEAF`, `SETHEADERT` | sets of class 0102 | Cost groups |

## Rules

| # | Rule | Reference file and lines |
|---|---|---|
| 1 | Revenue is minus the sum of actual rows with `BELTP` 2; actual cost is the sum of actual rows with `BELTP` 1 | none: new report |
| 2 | Margin is revenue less actual cost. Margin % is margin over revenue, one decimal, blank when revenue is zero or less | none |
| 3 | Commitment adds up over fiscal years: it is the sum of all years up to the loaded year, so it is labelled "dated up to" that year; later years are not read. Purchase orders and requisitions stay apart, and neither is added into cost | owner's SAP check, 25 December 2026 |
| 4 | A project is shown when it has an actual or commitment row in the loaded year; then all its years up to that year and all its WBS elements count | owner, 25 December 2026 |
| 5 | Statistical postings (`WRTTP` 11) are left out | none |
| 6 | A project belongs to the company of its WBS element (`PBUKR`). A person sees only the companies they hold | none |
| 7 | Cost groups are the sets directly under the set the deployment names (`jod.load.costGroups`). An element in two groups is shown as in both and counted once; an element in none keeps its own name | none |
| 8 | What is in no figure is counted and kept for the report: WBS elements with no company, actual postings marked neither cost nor revenue (by company, with their amount) and totals whose WBS element is not in the load | none |
| 9 | Order lines of a WBS element are the loaded year's only and do not add up to the project's figures. A line's part on the element is that of the app's allocation, and order lines are shown only when a checked allocation of the same load exists; received, invoiced and open are split in the same proportion. A line of a company the person does not hold is only counted | none |
| 10 | The stored lines of the loaded fiscal year are shown one row per WBS element and cost element, with the cost group; they add up to the year columns by WBS element and project. Individual SAP postings and monthly periods are not stored, so they are not shown. Requisitions and purchase orders on a year's line are that year's only, not the commitment dated up to the year | none |

## Sign and currency basis

SAP stores revenue as a negative amount; the report shows it positive. EUR only (ledger 0001). Amounts are added as
exact decimals and rounded only for display. No total across companies.

## Read service, screen and files

`ProjectCostsService` (`srv/project-costs-service.cds`/`.ts`) exposes the read actions `projects`, `project`, `lines` and
`orderLines`; they re-add every figure from the stored lines and check company scope, the live version and audit. `lines`
returns the stored cost and revenue lines of the loaded fiscal year, optionally one WBS element, 50 rows to a page with a
marker; it refuses with `WAITING` when the stored lines and totals disagree, and shows no individual SAP postings or
monthly periods because they are not stored. `ProjectFile` and `LineFile` are projections of the published MART views (`db/mart-project-costs.cds`). They cannot be
read as entities (405) and are used only by `exportProjectFile` and `exportLineFile`. A file holds every project or
line row of the companies held, not only the search or page shown, of the version named in the request; a stale version
is refused with 409 and no file. Names (`project_name`, `wbs_name`, `cost_element_name`, `cost_group_name`) are in a
file only for the roles that may see names. Files are CSV or Excel (500,000 rows for CSV, 5,000 for a workbook), and
each export is audited with a filter hash, never the filter or result data. The build stores margin and margin % beside
the totals (`srv/measures/projectFigures.ts`); margin % has one decimal and is blank when revenue is zero or less, and
the files hold those stored values. The `#/report/project-costs` page shows the figures marked draft, a `Show 2025 lines`
panel for the loaded year's stored lines, and an Exports tab. Tests: `test/project-costs.test.js`,
`test/project-costs-service.test.js`, `test/project-costs-screen.test.js`, `test/export-contracts-v3.test.js`,
`e2e/project-costs.spec.js`.

## Parity cases

Synthetic cases in `test/project-costs.test.js`: signs, ledger and version filters, years, commitment years,
cost groups including an element in two groups, the three forms of a cost element number, and the stored margin and
margin % values.

## Reconciliation test

At publication, revenue, cost and commitment by company and fiscal year of the stored lines must equal the same totals
added up by the database from the loaded project totals. Against SAP, the project totals of chosen projects are compared by hand.

## Open points

- Whether this is Finance's definition of margin (posted revenue, no work in progress or accrual adjustment).
- Commitment of later fiscal years is not read, so it can differ from a report that counts them.
- Whether `RPSCO-ACPOS` holds the single cost element for every project, and how the cost group sets are stored.
- Which revenue cost elements are sales between group companies.
