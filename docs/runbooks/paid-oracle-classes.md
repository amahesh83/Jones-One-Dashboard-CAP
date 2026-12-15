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
| 7 | Map in `jod.load.controls` (names only, no values): `paid` = `CTL_PAID` (`company_code=BUKRS, period=PERIOD, basis=BASIS, currency=CCY, lines=LINES, total=AMOUNT`), `paid_classes` = `CTL_PAID_CLASSES` (same, plus `entry_class=ENTRY_CLASS`) | Do not pass any other relation |
| 8 | Redeploy with the setting and run now (`end-to-end-test-day.md`) | `paid` is `published`, or names the group that differs |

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
