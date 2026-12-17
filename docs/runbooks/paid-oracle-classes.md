# Paid oracle classes: what the owner runs so Paid can publish

Paper only, written 15 Dec 2026 on `main`. The SQL is `docs/test-evidence/sql/66-paid-clearing.sql`; this page says what it
does, in what order to run it, what to expect, and what it does not prove. **Nothing was run on HANA.** Claude does not run it.
Needs only SELECT on `JOD_PILOT` and the right to create tables and views in `JOD_TESTREF` (as for `sql/65`).

## Why Paid does not publish today

The run checks Paid in two ways: by month (events and vendor-payment total) and by class (events and signed total for each
of four classes). The oracle has two classes (`VENDOR_PAYMENT`, `DOWN_PAYMENT`, from `sql/65`). The app also builds
`NON_CASH_21` and `UNCLASSIFIED` from cleared items, so the class check always differs. Both checks are exact.

| Class | What it is (from `docs/measures/paid.md`, P5) | Sign |
|---|---|---|
| `VENDOR_PAYMENT` | ZP/KZ cash line with clearing or invoice reference | plus; a reversal is minus on its own date |
| `DOWN_PAYMENT` | Special G/L A debit line of a ZP/KZ document | as above |
| `NON_CASH_21` | A line with posting key 21 among the items a document cleared | debit plus, credit minus |
| `UNCLASSIFIED` | Any other line among the items a document cleared | credit plus, debit minus |

Which cleared lines count: not ZR clearings; not clearings that are part of a reversed payment; not the clearing
document's own line; not special G/L lines; and when the clearing document is itself a ZP/KZ payment with a cash line, only
its key-21 lines in the currency of that cash line. The event date is the clearing date.

## Steps

| # | Do | Expect |
|---|---|---|
| 1 | Run check **A1** and **A2** from the SQL file | Both return 0. A1 > 0 means key-21 lines also sit in the cash path and `sql/65` would disagree with the app; A2 > 0 means one clearing has two dates and the app's date is order-dependent. In either case stop and send the number back |
| 2 | Replace the placeholders (`<SRC>` `JOD_PILOT`, `<REF>` `JOD_TESTREF`, `<CLIENT>` 300) and run **section B** (`CREATE TABLE ... TR_PAID_CLR`) on its own | Table created. It reads all vendor items of the year, so allow a few minutes |
| 3 | Run the three `CREATE VIEW` statements in **section C**, one at a time | Views created |
| 4 | Run **D1**, both statements | 0 rows each. The vendor-payment part of the new views equals the existing `EXP_PAID` |
| 5 | Run **D2** | 0 |
| 6 | Run **D3** and **D4** | Information only: events per class with first and last month, and how many clearing documents have no header in the copy. Months outside 2025 are normal (a 2025 item cleared in 2026) |
| 7 | Map in `jod.load.controls` (names only, no values): `paid` = `CTL_PAID` (`company_code=BUKRS, period=PERIOD, basis=BASIS, currency=CCY, lines=LINES, total=AMOUNT`), `paid_classes` = `CTL_PAID_CLASSES` (same, plus `entry_class=ENTRY_CLASS`). Set `period_filter: "none"` on both mappings (see below) | Do not pass any other relation |
| 8 | Redeploy with the setting and run now (`end-to-end-test-day.md`) | `paid` is `published`, or names the group that differs |

### Period filter for Paid (only Paid)

By default the reader keeps only periods of the load's year: when a mapping names a `period`
column it adds `WHERE <period> LIKE '<load year>%'`. Paid's control `period` is the **event**
month, not the source document year, so that filter would drop cross-year events (a 2025 item
cleared in 2026, a 2024 item cleared in 2025, a cross-year reversal). Each mapping in
`jod.load.controls` accepts one optional key next to `relation` and `columns`:

| Key | Values | Default | Meaning |
|---|---|---|---|
| `period_filter` | `"load-year"` or `"none"` | `"load-year"` | `"load-year"` keeps only periods that start with the load year. `"none"` skips only that year filter. When the control set needs `period` (Paid's `paid` and `paid_classes` do), the `period` column is still selected, grouped by and returned, so every event month comes through. For a set that does not ask for `period` (a filter-only mapping such as `committed_build`), the period column is only used for the year filter, so with `"none"` it is not selected or grouped and all periods add together: do not set `"none"` there. Any other value, including null, is refused with an error |

Set `"period_filter": "none"` on `paid` and `paid_classes` only; every other mapping keeps the
default (omit the key or use `"load-year"`). Example, with names only and no values:

```
paid:         { relation: "CTL_PAID",         columns: { ... }, period_filter: "none" }
paid_classes: { relation: "CTL_PAID_CLASSES", columns: { ... }, period_filter: "none" }
```

## What a result means

| Result | Meaning |
|---|---|
| `published` | The app's four classes and monthly totals equal the SQL's, group by group. The app code matches its rules |
| `Paid class count or signed amount controls differ` | At least one group differs in count or signed amount. The message does not name the group (the check is a single yes/no). Read both sides for one company and month in DBX: group the app's `JOD_CORE_PAIDLINES` (name **Unverified**) by company, month, class, basis and currency, and compare with `CTL_PAID_CLASSES`. Send back the **first differing group's names and counts**, no amounts |
| `Control totals differ: ...` | The monthly check differs: `lines` (every event) or the vendor-payment total. Groups are named |
| A refusal about a date or currency | A real data problem (invalid clearing date, missing currency); the message names the rule |

## What this does not prove

| Point | Why |
|---|---|
| The rules are right for SAP | The SQL restates the app's rules (`srv/core-paid.ts`, `srv/measures/paid.ts`). The two share the author. A pass shows the code does what the rules say. `docs/measures/paid.md` still reads "SAP source mapping not certified; not reconciled to SAP" for these classes: **Finance must review** a sample of `NON_CASH_21` and `UNCLASSIFIED` before they are shown as meaningful |
| Header-less clearings | A 2025 item cleared in 2026 has its clearing document in a year the copy does not hold, so its type is unknown to both the app and this SQL (they agree: not ZR, not a payment). Whether such a clearing should count is a Finance question; D4 shows how many |
| Reconciliation to DB02 | Only the vendor-payment class was matched to SAP (43,829 payments, PR 119). The two new classes have no SAP-side figure. A DB02 digest by clearing document type and posting key would give one; not written |

The older "What would let Paid publish" section in `oracle-as-control-source.md` (if present on your branch) is replaced
by this page.

## Decision needed: event-date FY vs source-document cohort

**Status: OPEN for Mahesh/Finance. Nothing here is decided, and no rule, loader filter or control has been
changed.** This section only records what the current code does on synthetic data, pinned by three tests in
`test/paid-service.test.js` (`FY attribution (a)/(b)/(c)`), so the decision can be made on evidence.

The question: for a fiscal-year report, does an event belong to the year of its **event date** (the clearing
date `AUGDT`, the posting date `BUDAT`, or the reversal date — the dates `docs/measures/paid.md` P2/P4/P6 already
use to place events in months), or to the year of its **source document** (`GJAHR` of the vendor item)? Today the
two disagree. The loader supplies vendor items and headers for one year only (`load/plan.ts` `mandtYear`:
`GJAHR = <year>` for BKPF, BSIK and BSAK), while `srv/core-paid.ts` places each event by its event date and keeps
`source_year` from the item. So the current load is a source-document cohort whose events can land in months of
another year.

### Observed on synthetic data (current behaviour, pinned by test)

Each case builds the two year-loads the current `GJAHR` loader would make and builds Paid from both, so
"supplied exactly once" is measured across loads:

| Case | Source item / event dates | Which load supplies it today | What the app emits today (once per basis, DOCUMENT and LOCAL) |
|---|---|---|---|
| (a) FY2025 payment cleared in FY2026 | ZP cash line, `GJAHR` 2025, cleared `AUGDT` 2026-02 | FY2025 load only (the 2026 clearing header is not in it; the FY2026 load does not hold the 2025 line) | `VENDOR_PAYMENT` in **2026-02**, `source_year` 2025, event key = the payment document. One event; the FY2026 load contributes nothing |
| (b) FY2024 opening item cleared in FY2025 | KR item, `GJAHR` 2024, cleared 2025-03 | FY2024 load only (the FY2025 load filters the 2024 item out) | `UNCLASSIFIED` settlement in **2025-03**, `source_year` 2024, event key = the 2025 clearing document. One event — but a FY2025-only load would not supply it at all |
| (c) Cross-year reversal | Original ZP posted 2025-11 (`GJAHR` 2025), reversed 2026-01 | FY2025 load only. The FY2026 load holds the reversal document, but its own line is not a payment line, so that load emits nothing for the pair | Posting event `VENDOR_PAYMENT` **+ in 2025-11** and reversal event `VENDOR_PAYMENT` **− in 2026-01** (event key = the reversal document, via the original line's `AUGDT` fallback), both `source_year` 2025. Each event once per basis, none duplicated, none lost across the two loads |

Finding: under the current code no event above is duplicated or lost when both year-loads are built — every
event is emitted exactly once. But it is emitted by its **source-year** load, in its **event-date** month. Case
(b) is the sharp edge: measured against a FY2025 report alone, the event is absent, because the FY2025 loader
never supplies a `GJAHR` 2024 item.

### The two options, and what each would change

| | Option 1: event-date FY reporting | Option 2: source-document cohort attribution |
|---|---|---|
| (a) 2025 item cleared in 2026 | Excluded from FY2025; reported in FY2026. The FY2026 load must newly supply the 2025 line (cleared in 2026), and the FY2025 load must stop contributing it to a FY2025 report | Included in the FY2025 cohort, shown in month 2026-02 — a month outside the report year |
| (b) 2024 item cleared in 2025 | Included in FY2025. Requires a loader change (below); today it is **lost** to a FY2025 load | Excluded from FY2025; belongs to the FY2024 cohort, shown in month 2025-03 |
| (c) Cross-year reversal | Posting in the FY2025 report, reversal in the FY2026 report. The FY2026 load must supply the original line and pair link for the reversal event exactly once, without re-emitting the posting — a cross-load exactly-once design | Both events in the FY2025 cohort (as today): +2025-11 and −2026-01 with `source_year` 2025 |
| Loader filters (`load/plan.ts`) | **Must change**, bounded and keyed — not removed: also supply items cleared in the year whatever their `GJAHR` (`AUGDT` in year), their clearing headers by `AUGBL` key, and cross-year reversal pairs, with a stated exactly-once rule across year-loads | **No change.** `mandtYear` already supplies exactly the cohort. Reporting and controls must instead accept months outside the cohort year |
| Oracle controls (`CTL_PAID`, `CTL_PAID_CLASSES`; `sql/65`, `sql/66`) | **Must change**: redefined/filtered by event month inside the FY, including prior-year-source events cleared in the year and excluding in-year-source events cleared later; the four-class population still applies | Population can stay source-year (as `sql/66` section B already reads "all vendor items of the year"), but the controls must carry the out-of-year months ((a) 2026-02, (b) 2025-03 in a 2024 cohort, (c) reversal month) instead of assuming period year = load year |

### Suggested direction (for Finance to confirm — not a decision)

`docs/measures/paid.md` already defines Paid as events "grouped by event month" with P2/P4/P6 event dates, which
points to **Option 1 (event-date FY)** as the coherent reading — but only together with the bounded loader and
control changes above and a fresh exactly-once proof per case. Option 2 is the cheaper honest alternative if
Finance wants source-year cohorts: it keeps today's loader and only changes what a "FY2025 report" is allowed to
contain. Either way, the year filter must not simply be removed, and app rows must not be dropped to match the old
two-class oracle. **Decision OPEN: Mahesh/Finance to choose; no code change until they do.**
