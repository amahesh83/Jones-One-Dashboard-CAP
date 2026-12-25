# Invoiced

Status: **synthetic implementation in the reference app; source fields verified on TST
(metadata); not reconciled to SAP.**

## Definition

Invoiced = PO-based invoiced + non-PO invoiced. Signed, net of tax, credit memos and exact
linked reversals netted. Grouped by basis (DOCUMENT or LOCAL currency), company code, currency
and origin (PO or NON_PO). Spend is the sum of the two origins within the same group. No total
across currencies. Date basis: posting date, inclusive range.

Tooltip: "Invoiced = PO-based + non-PO. Net of credits and reversals; document and company local
currencies are shown separately. This is not cash paid or clearing."

## Rules

| # | Rule | Reference |
|---|---|---|
| I1 | Only posted invoice documents count (`RBKP-RBSTAT = 5`) | `backend/first_run_command.py:545` |
| I2 | PO and type-B G/L lines: debit adds, credit subtracts (`SHKZG` S = +1, H = -1); type-A vendor lines invert that sign (H = +1, S = -1) | `backend/first_run_command.py:498`, `backend/first_run_non_po.py:313` |
| I3 | Classify origin per line, never per document; a mixed document contributes to both origins | PR #109, `tests/test_invoiced_receipt_attribution.py` |
| I4 | Non-PO includes FI vendor lines with posting keys 21/22 and 31/32, plus posted RBKP/RBCO type-B lines with no RSEG lines; posting key 21 is a credit memo | `backend/first_run_non_po.py:36-37,316-350`, TBSL evidence |
| I5 | Vendor lines posted by invoice verification (`BKPF-AWTYP = RMRP`) are PO-based, never non-PO | `backend/first_run_non_po.py:303` |
| I6 | Special G/L lines never reach Invoiced | `backend/first_run_non_po.py`, `docs/metric-definitions.md` |
| I7 | Type-A FI vendor lines use `WRBTR` less `WMWST`; a line with a tax code but zero tax is flagged as possibly gross. Type-B RBCO lines use signed `WRBTR` | `backend/first_run_non_po.py:221,311,316-350` |
| I8 | Amounts are shifted by `TCURX` decimals exactly once (`scaleb(2 - places)`; missing entry = 2 places); decimals outside 0-6 refuse the run | `backend/first_run_command.py:1752-1757` |
| I8a | A posting date that is not eight digits, or is `00000000`, refuses the run | `backend/first_run_command.py:1745-1749` |
| I9 | Lines in another company's local currency are excluded and counted, with a reason | `tests/test_first_run_local_currency.py` |
| I10 | An invoice receipt with no matching header, or a foreign-company link, is excluded with a reason and a control count, never silently dropped | PR #308, `tests/test_invoiced_receipt_attribution.py:94`, `:153` |
| I11 | A group with no rows is absent (null), not zero | `docs/metric-definitions.md:43` |
| I12 | Drill-through rows sum exactly to the card at the same version, filters and scope | `docs/metric-definitions.md:27-32` |
| I13 | PO-based lines are PO history invoice receipts (`EKBE-VGABE = 2`), checked against their `RBKP` header; document amount `WRBTR`, local amount `DMBTR` | `backend/dashboard_publish.py:126-141` |
| I14 | Only receipts on selected purchasing document categories count; the default is `F` (purchase orders) | `backend/first_run_command.py:931`, `:1797` |
| I15 | A PO invoice document whose lines have different PO vendors, currencies or dates is left out whole, with a count | `backend/first_run_command.py:2321` (`settle_invoiced`) |
| I16 | `RBCO` has no local amount: a type-B line counts only when its currency is the company currency; otherwise it is left out with a count | New: the reference ledger did not publish type B. Open until the source of the local amount is verified (plan step 3.1) |

Before building, re-read each reference line; if the code and this table disagree, the code
and its tests win and this table is corrected in the same PR.

## By calendar month

`invoiced/monthly` gives the same totals split by the calendar month of the posting date: one row per month, company,
basis and currency, PO and non-PO added on the server in exact decimals, currencies never combined. It is summed at read
time from the published Invoiced rows, so it has no published result or control of its own and needs no rebuild. Each row
carries `date_from` and `date_to` (the month, cut to the dates asked for). The Invoiced rows that add up to it are those
of its company, posted on those days, **in its currency** (`currency_document` for DOCUMENT, `currency_local` for LOCAL):
the dates alone are not enough where a company has several document currencies. Lines of unknown origin match the same
filter but are counted only in `notes`, not in `total`. A
month with no rows is absent, not zero (I11). A monthly average is **not** given: Finance has not defined it.

## Over the chosen companies

`summary` and `headline` carry `currency_totals`: one sum for each basis and currency over the chosen companies, counted
as the headline counts (lines of unknown origin are in no sum). `monthly` carries `month_totals`, the same for each
month. Currencies and bases are never added together. In EUR both hold the figure over the chosen companies.

## Parity cases

1. `tests/fixtures/canonical-invoice-ledger-v1.csv` and `canonical-invoice-controls.json`.
2. Translate `test_invoiced`, `test_first_run_non_po`, `test_first_run_local_currency`,
   `test_invoiced_receipt_attribution`.
3. End to end: `test_dashboard_publish`, `test_source_not_published`, `test_report_detail_api`,
   `test_report_export`.

Must cover: PO/non-PO overlap, tax, cross-period reversals, zero- and three-decimal currencies,
large amounts, 0.005 rounding, missing and foreign-company links, access denied, unavailable
versus zero, failed load keeping the last good version.

## Open

- How the owner's 2025 workbook treats credit memos and reversals (reconciliation, not definition).
- Invoicing party (`RBKP-LIFNR`) versus PO vendor (`EKKO-LIFNR`) for supplier views.

## Migration entries

Old items taken over from the former system are booked as document type `ZZ`. They are part of Invoiced (owner's
decision, 24 December 2026), so that Invoiced agrees with SAP's plain total. `summary`, `headline` and `monthly` give
`migration_entries`: for each company that has such lines in the chosen dates, their number and amount by currency
(basis `DOCUMENT` or `LOCAL`; `EUR` in EUR, with the lines that have no rate). Each line keeps its `document_type`
(`BKPF-BLART`), filled when Invoiced is built; a line of an invoice without an accounting document has none.

## Group currency EUR

The rules are in [group-currency.md](group-currency.md). How Invoiced applies them:

- Each stored line keeps its EUR amount for EURX, M and P, the amount converted with its currency, and the date of the
  rate. A rate type without a rate leaves its amount empty, never zero.
- The rate date is SAP's translation date (`BKPF-WWERT`). A supplier invoice has none of its own: it is that of the
  accounting document with `AWTYP` `RMRP` and `AWKEY` = invoice number and year, in the same company (verified on
  DEV). A few invoices have no such accounting document: like any line without a translation date they are converted
  at the posting date, say `posting` in `eur_date_source` and are counted in the label. None is left out.
- A load without rates gives no EUR amount: the reader is told that EUR is available after the next load.
- `summary`, `headline` and `monthly` answer in EUR when `currency_view` is `EUR`, with basis `EUR` and an `eur` block:
  the figure over the chosen companies, each company's (and in `monthly` each month's) state, what could not be
  converted by original currency, and the rates really used. A figure with no converted line has no amount; one with
  some lines missing is `incomplete` and is not a total.
- `LinesEur` and its export hold the rows of the administrator's rate type only. A check that fails at staging holds
  back EUR for that rate type; company and document currency are still published.
