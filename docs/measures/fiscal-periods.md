# Fiscal periods and period-over-period

Status: **synthetic implementation; SAP field mapping not verified; not reconciled to SAP.**

## Definition

Assign a posting date to the inclusive ordinary fiscal period configured for that company code
and fiscal-year variant. A report can compare a measure with the immediately preceding fiscal
period and the same numbered period in the previous fiscal year. The calendar is supplied as
company-specific fiscal-year and period boundaries, so non-calendar years and year-dependent
boundary changes can be represented without assuming a month offset.

Tooltip: "Periods follow your company code's fiscal calendar. Comparisons are available only
when both period values are present, and currencies are compared separately."

## Source fields

| Field | Source | Use |
|---|---|---|
| `PERIV` | `T001` | Company code's fiscal-year variant identifier; synthetic configuration only until field evidence is recorded. |
| Fiscal year, period number and period boundaries | `T009`, `T009B` plus verified year-dependent configuration | Build a company-specific mapping from fiscal year and period number to inclusive dates. Exact SAP field mapping remains open. |
| Posting date | Measure-specific source | Map ordinary posting dates into the configured period. The specific date field depends on the measure and its approved rule sheet. |
| Fiscal year and period number | Measure-specific source where provided | Preserve explicit assignment, including SAP special periods 13–16. |

## Rules

| # | Rule | Reference |
|---|---|---|
| F1 | Use each company's fiscal-year variant and configured fiscal period boundaries. Do not assume calendar years or a shared calendar across companies. | `PROJECT_BRIEF.md:123,168,185,189`; synthetic configuration contract in `srv/measures/fiscal-periods.ts` |
| F2 | Period date ranges are inclusive; date lookup covers ordinary periods only. Invalid or overlapping boundaries are rejected, and a date outside configured coverage has no period. | Synthetic implementation in `srv/measures/fiscal-periods.ts` |
| F3 | Periods 13–16 are special adjustment periods with no date range. They are assigned only from an explicit fiscal-year and period key, never inferred from a posting date. | SAP special-period model; exact source mapping remains open |
| F4 | Period-over-period returns the immediately preceding configured period, including special periods and the preceding year's final available period. The prior-year comparison uses the same period number in the prior fiscal year. | `PROJECT_BRIEF.md:273`; synthetic implementation in `srv/measures/fiscal-periods.ts` |
| F5 | Missing current data refuses comparison; a missing prior amount or unavailable prior period returns unknown (`null`), not zero. | `README.md` unknown-is-never-zero rule; synthetic implementation in `srv/measures/fiscal-periods.ts` |
| F6 | Compare exact decimal amounts within one currency series. The caller must build one series per company, measure, filters and currency; do not sum across currencies. | `README.md` money and currency rules; `srv/measures/decimal.ts` |

## Sign and currency basis

This module does not change measure signs, rounding, or currency conversion. It uses exact decimal
subtraction for period changes. Each comparison is for one explicit currency; document and local
currency remain separate series. No exchange-rate conversion or cross-currency total is produced.

## Group currency EUR

The pure module above converts nothing. The published periods of Invoiced also have their amounts in EUR (decision 37):

- The build adds up the stored EUR of each Invoiced line into its period, once for each rate type, and keeps the number
  of lines without a rate. No rate is applied here.
- Before the figures are shown, the periods of each company must add up to its EUR lines, and each period and origin
  must hold as many lines as in company currency. A failure holds back EUR for that rate type only.
- `trend` with `currency_view` `EUR` gives one row for each period and origin over the chosen companies, with basis
  `EUR`, at the administrator's rate type. A row with lines without a rate is not a total; a row with none converted has
  no amount.
- `PeriodsEur` and its export hold the same periods per company.
- `compare` answers in company and document currency only.

## Parity cases

There is no reference-app fiscal-calendar calculation or matching test in the reference commit.
These are synthetic regression cases, not parity claims: separate company variants; an April
fiscal-year boundary; explicit adjustment periods; fiscal-year rollover; unavailable prior-year
coverage; missing prior amount; exact large decimal changes; invalid and overlapping boundaries;
and independent currency series.

## Reconciliation test

For a future verified SAP calendar, compare the configured period assignment and row counts and
amounts per company code, fiscal year, period and currency against bounded SAP controls. Refuse
certification if variant coverage, year-dependent boundaries, special-period mapping, or any
control total is incomplete or mismatched. No SAP extraction or reconciliation is included here.

## Open points

- Confirm exact `T009`/`T009B` fields and the year-dependent calendar join from TST/QAS metadata.
- Confirm how each measure's source exposes fiscal year and period, especially for special-period postings.
- Confirm whether period 13–16 should each be separate report buckets and which measure sources carry them.
- Synthetic behavior is not certified against SAP or the reference application.
