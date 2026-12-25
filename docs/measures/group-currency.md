# Group currency EUR

Status: **rules agreed to build from; built for Invoiced lines only, the other reports follow; not reconciled to SAP.** Every point marked "to be confirmed by
Finance" is built as written here until Finance says otherwise (decisions 37 and 38).

## Definition

With group currency EUR selected, every report that shows money shows it in EUR. The server works out the EUR amount
of each line when the report is built, rounds it to 2 decimals and stores it once for each of the rate types EURX, M
and P. A total is the sum of these stored line amounts. The browser never converts or adds.

## Tooltip

"Group currency EUR. Companies with books in EUR show their books amount. Other companies are converted from the
document currency with SAP's exchange rates. The rate type is set by an administrator."

## Source fields

The load must bring these. The load change is a change of its own and names the exact fields.

| Field | Source | Use |
|---|---|---|
| Rate rows | `TCURR` | Rate by type, pair and valid-from date (`GDATU`, stored inverted) |
| Rate type settings | `TCURV` | Whether the opposite direction may be used (`XINVR`) |
| Factors and alternative type | `TCURF` | `FFACT`, `TFACT`, `ABWCT`, `ABWGA` |
| Currency decimals | `TCURX` | Real decimal places of the amount before it is converted |
| Translation date | `BKPF-WWERT` | Rate date of an accounting document |

These names are standard SAP names. Each needs its evidence in `docs/field-evidence.md` before code uses it (README
rule 8).

## Rules

`T` is the chosen rate type, `C` the currency of the amount, `D` the rate date. The first matching step wins.

| # | Rule |
|---|---|
| 1 | **Source amount.** A company with books in EUR uses its company currency amount; nothing is converted. Every other company uses the document currency amount. One shared function answers this for every report. To be confirmed by Finance |
| 2 | Down-payment chains and intercompany convert the document currency amount for every company |
| 3 | `C` = EUR: the amount is already EUR. No rate is used or shown; it is not a rate of 1 |
| 3a | **Zero amount.** A line in another currency than EUR whose document amount and company amount are both exactly zero is 0.00 EUR: no rate is looked for or used, it is not missing, and its status is `no_rate_needed`. If one of the two is not zero (such as an exchange difference) the line needs a rate. Where a report holds one of the two amounts only, that one is tested. The test is per line, before rounding and adding up; an empty amount is not zero |
| 4 | **Type used, `U`.** If the newest `TCURF` row of `T`, `C` to EUR, valid on `D`, names another type in `ABWCT`, and `D` is on or after `ABWGA`, then `U` is that type; otherwise `U` = `T`. An empty `ABWGA` means the alternative applies from the date of its `TCURF` row; one that cannot be read as a date means the rate is missing, with that reason. `ABWGA` is expected to be stored inverted like `GDATU` (to be checked). Followed once. `T` is not tried again when `U` has no rate |
| 5 | The newest `TCURR` row of `U`, `C` to EUR, valid on or before `D` and at most 366 days old |
| 6 | Only if step 5 finds nothing and `TCURV-XINVR` is set for `U`: the newest row of `U`, EUR to `C`, under the same age limit |
| 7 | Otherwise the rate is **missing**, with its reason: no rate, rate too old, first rate is from a later date, or only a rate from EUR exists |
| 8 | Factors come from the newest `TCURF` row of `U` and the direction used; if there is none, from the `TCURR` row when both are above zero; otherwise the rate is missing. They are never assumed to be 1. If both hold factors and they differ, `TCURF` is used and the difference is listed for the administrator. A converted amount with more than 15 digits before the point comes from an absurd rate or factor: the rate is missing, with the reason `unreadable` |
| 9 | A rate more than 31 days old is used with a warning; one more than 366 days old is not used. To be confirmed by Finance |
| 10 | Never a later rate, a rate through a third currency, the rate on the document, `BKPF-KURS2` or `DMBE2` as input |

## Sign and currency basis

The sign of the source amount is kept. All arithmetic is in whole numbers as one fraction and is rounded once, half
away from zero, to 2 decimals.

| Case | EUR amount |
|---|---|
| Rate above zero | amount × rate × `TFACT` ÷ `FFACT` |
| Rate below zero (indirect) | amount × `TFACT` ÷ (rate without sign × `FFACT`) |
| Opposite direction, rate above zero | amount × `FFACT` ÷ (rate × `TFACT`) |
| Opposite direction, rate below zero | amount × rate without sign × `FFACT` ÷ `TFACT` |
| Rate zero | missing |

The sign, direction and factors are read from each row, never taken from the type.

**Rate date for each report.** The rate date never moves a line: months, periods and date filters keep the posting
date. Where the accounting document or its translation date is not found, the posting date is used, the line is
marked, and the label counts such lines.

| Report | Rate date |
|---|---|
| Invoiced, supplier classes, fiscal periods, incomplete origin | Translation date of the accounting document |
| Paid | Translation date of the payment document |
| Received | Posting date of the receipt |
| Committed, allocation, order status, People | Order date |
| Open commitment and commitment ageing | Key date of the report, the same for both |
| Supplier invoice ageing | As-of date of the report |
| Down-payment chains | End of the period, for every figure. To be confirmed by Finance |
| Intercompany | Translation date of each document |
| Order counts, delivery timing | No amounts |

Further rules: a reversal uses its own rate date (to be confirmed by Finance). Allocation splits the rounded line EUR
with the existing largest-remainder rule. An order line has one EUR value in Committed, order status, allocation and
People. Down-payment chains convert awaiting release, payable, retention held and paid, and calculate the other
columns from those in EUR, so that the columns add up. No screen subtracts EUR figures of different reports.

**The rate on a line.** Every EUR line list and its export name the rate the line was converted at: `rate`, its
valid-from date, the rate type really used (another one where SAP points the pair to it), the direction and the factors.
They are empty for an amount that was EUR already and for a line without a rate.
`rate` is written as SAP holds it: a rate below zero divides where one above zero multiplies. `opposite` in the
direction means that the rate from EUR to the currency was used, not the one from the currency to EUR.

**Missing rate.** Never zero, never 1, never another rate type picked by the app. A total with a missing line is
marked incomplete, shows the converted part (never called "total") and names what was not converted, in its original
currency and with the number of lines (to be confirmed by Finance). A missing rate does not stop publication of the
document and company currency figures.

## Parity cases

Made-up data only. Each is a test of the pull request that builds the part.

| Case | Expected |
|---|---|
| 1,000.00 GBP, rate -0.85233, factors 1 and 1 | 1173.25 |
| 1,000.00 GBP, rate 1.17325, factors 1 and 1 | 1173.25 |
| Both directions present | The wanted direction is used |
| Only the opposite direction, without `XINVR` | Missing |
| Rate 31, 32, 366 and 367 days old | Used; used with warning; used with warning; missing |
| Alternative type before its valid-from date | Not followed |
| Alternative type without a rate | Missing; the chosen type is not tried |
| Many small lines | Sum of rounded lines, not the rounded sum |
| Source currency with 0, 2 and 3 decimals | Shifted to real decimals before conversion |
| Company with books in EUR, empty rate table | EUR equals company currency for all three types |

## Reconciliation test

For each report and each rate type, before EUR is shown:

| Check | Rule |
|---|---|
| E1 | Companies with books in EUR: EUR equals company currency line by line. For intercompany and down-payment chains, EUR documents equal their document amount |
| E2 | Every line has an EUR amount or is counted as a gap; the numbers match. A line that needs no rate shows 0.00 and is not a gap |
| E3 | Every group equals the sum of its lines exactly |
| E4 | A separate SQL query sums the source amounts per company, currency and rate date, finds the rate by rules 4 to 8 and converts the sum. The difference from the stored sum is at most 0.005 EUR for each line. It does not call the code it checks. It counts the zero lines itself, from both amounts, leaves them out of the rate search and compares their number with the stored lines that need no rate |
| E5 | The total over all companies equals the sum of the company totals |
| E6 | Open commitment and commitment ageing agree for the lines both cover; so do Committed, order status and allocation |

A failed check holds back EUR for that report and rate type and says so. The document and company currency figures are
still published, under their own existing checks.

## Administration

`settings/eurStatus()`, for administrators only, reads the live versions: for each rate type how many reports are
ready, incomplete or held back, each report's state with the failed checks, and the missing rates by rate type, currency
and reason, with their months, reports, companies and number of lines. A gap read by two reports (Invoiced and Fiscal
periods) counts once. It holds no amounts. A report with no state was built without EUR and is in none of the counts.

## Open points

All are built as recommended and are to be confirmed by Finance:

- Source amount: books for companies in EUR, document currency for the others.
- One rate at the key date for open commitment and ageing.
- One rate at period end for down-payment chains.
- A reversal uses its own rate date.
- A total with a missing rate shows the converted part, marked incomplete.
- Warning after 31 days, not used after 366 days.
- One rate type for all reports.

Not yet known: whether each of EURX, M and P holds every rate needed for 2025; the administration screen must show the
gaps of each type before the type is changed. A comparison with the EUR report the business uses today has not been
made.
