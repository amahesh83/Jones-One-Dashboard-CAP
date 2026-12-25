# Paid

Status: **synthetic implementation; SAP source mapping not certified; not reconciled to SAP.**

## Definition

Paid follows the pinned reference's payment and clearing events, grouped by event month, company, currency and basis. A ZP/KZ cash posting counts only when it has a clearing document or explicit invoice reference; an open payment on account is excluded. Explicit partial payments use the payment posting date; ordinary cleared payments use the clearing date, falling back to the payment posting date. Reversals reuse the original payment line's amount, currency and source key, subtract on the linked reversal date, and preserve a separate event key. Key-21 non-cash postings and other cleared settlements are reported in separate classes; down payments are separate from Paid. Observed settlement-only and key-21-only months retain `Paid = 0`; a down-payment-only month retains its down-payment class but has no Paid total. ZR clearings are excluded.

## Tooltip

"Paid uses ZP and KZ vendor payment amounts, with reversals on their own dates. Non-cash, unclassified and down-payment amounts are separate. Document and local currencies are shown separately. Net Paid is withheld."

## Source fields

| Field | Source | Use |
|---|---|---|
| Company, document and line keys | BSIK/BSAK: `BUKRS`, `BELNR`, `BUZEI` | Identity and contributing row keys |
| Document type, date and reversal reference | BKPF: `BLART`, `BUDAT`, `STBLG` | ZP/KZ admission, event month, clearing type and reversal event |
| Posting key, debit/credit, special G/L | BSIK/BSAK: `BSCHL`, `SHKZG`, `UMSKZ`; TBSL `XZAHL` | Cash eligibility, key-21, unclassified and down-payment classes and signs |
| Amounts and currencies | BSIK/BSAK: `WRBTR`, `DMBTR`, `WAERS`; T001 `WAERS` | Gross document/local amounts and separate currency groups |
| Clearing and invoice references | BSIK/BSAK: `AUGDT`, `AUGBL`, `REBZG` | Cash admission and event date; no invoice amount substitution |

## Rules

| # | Rule | Reference file and lines |
|---|---|---|
| P1 | Only TBSL payment-key lines in ZP/KZ documents are cash; ZR clearing groups are excluded. | `backend/paid_rules.py` P1; `tests/test_paid_rules.py` payment and ZR cases |
| P2/P4/P6 | Use the payment amount, not cleared invoice totals. Explicit partial payments use BUDAT; ordinary clearing uses AUGDT, falling back to payment BUDAT. | `backend/paid_rules.py` P1/P6; `tests/test_paid_rules.py` partial-payment case |
| P3 | Gross cash is used; net-of-tax Paid is withheld until component separation is verified. | `backend/paid_rules.py` P3; `tests/fixtures/canonical-payment-golden.json` (legacy net fields withheld) |
| P5 | Key 21 is its own confirmed non-cash class; other actual clearing-group amounts remain unclassified. Payment clearing counts only its own cash line and configured key 21; special G/L and the clearing document's own line are skipped. | `backend/paid_rules.py` P1/P5; `tests/test_paid_rules.py` key-21 and unclassified cases |
| P7 | Down payments are shown separately; requests are excluded. | `backend/paid_rules.py` P7; `tests/test_paid_rules.py` down-payment case |
| P8 | A reversed payment contributes its original source line on posting date and a negative event on the linked reversal date; an open payment on account is excluded. A KZ payment may be reversed by a KA document (on QAS FY2025 all 274 reversed KZ payments are: later or same date, reciprocal links; ZP is reversed by ZP, 962 of 962); the payment is then always the original; a KA dated before its KZ is refused. Read from the data, not from T003 customizing: Finance to confirm. | `backend/paid_rules.py` P8; `tests/test_paid_rules.py` reversal and reset cases |
| P10 | Keep document and local amounts and currencies apart; never convert or total across currencies. | `backend/paid_rules.py` P10; `datastore/paid_monthly.py` `PAID_MONTHS`; `tests/test_paid_monthly.py` |

## Sign and currency basis

Amounts are exact decimal strings. Vendor payment is positive; a reversal is negative on its own date. Key-21 and unclassified classes keep their source sign. Document and local currencies are grouped independently; neither view converts or adds across currencies (group currency EUR is below). No `PAID_NET` field or total is exposed.

## Fiscal-year scope and the four classes

Owner decision recorded in issue #58, comment posted 2026-12-17T02:44:42Z UTC: the fiscal-year view attributes every event by its **event date** (payment posting date for down payments and explicit partial payments, clearing date for ordinary cleared payments, reversal date for a reversal), never by the source document year. Cash vendor payments stay in `VENDOR_PAYMENT`; posting-key-21 and other cleared lines stay in `NON_CASH_21` and `UNCLASSIFIED`; down payments stay in `DOWN_PAYMENT` and out of the Paid total. Signs are as above: `VENDOR_PAYMENT`/`DOWN_PAYMENT` are positive and a reversal is negative on its own date; `NON_CASH_21` is debit plus, credit minus; `UNCLASSIFIED` is credit plus, debit minus. The independent oracle restatement is `docs/test-evidence/sql/apply/CTL_PAID_FOUR_CLASSES.sql` (event-month `PERIOD` from `EVT_DATE`, same four classes and signs). Missing reference coverage (no class rows for a class) is reported, never zero-filled; absent or differing class controls hold Paid off.

## By month

`monthly` gives the card month by month and adds each month over the chosen companies, one sum for each basis and
currency. It counts the same entry classes as the card. Every month of the chosen dates counts in full.

`summary` carries `currency_totals`: one sum for each basis and currency over the chosen companies, so the months of
`month_totals` add up to it. Currencies and bases are never added together. In EUR it holds the one EUR figure.

## Group currency EUR

- Each line is converted at the translation date (BKPF `WWERT`) of the document of its event: the payment for a cash
  payment or down payment, the clearing document for another settlement, and the reversal document for a reversal. When
  that document or its date is not in the load, the date of the event is used and the line is counted as such.
- A company with books in EUR keeps its books amount; for the others the document currency amount is converted. A
  reversal has its own rate, so a payment and its reversal need not add up to zero in EUR.
- The month filter is the event month, as in company currency, so EUR moves no line.
- `summary` and `monthly` with `currency_view` `EUR` count the same classes as company currency: `VENDOR_PAYMENT` is
  Paid, a company or month with other settlements only shows 0.00, and down payments alone give no figure.
- In `summary`, a published company with no payment event at all in the chosen months shows zero in both views (in
  company currency in its own currency, basis `LOCAL`). By month, a month without events stays absent.
- A company with down payments only has no Paid figure and no row; `summary` names it in `down_payments_only`, in both
  views, so that a screen can say so.
- A line that needs no rate (both amounts zero) shows 0.00 with status `no_rate_needed`.
- EUR is held back when the `DOCUMENT` and `LOCAL` rows do not hold the same lines and amounts.
- `LinesEur` and its export hold one row for each payment line at the administrator's rate type.
- A line without a rate has no EUR amount and is counted. A failed EUR check holds back EUR for that rate type only.
- A load without rates gives no EUR figure.

## Parity cases

`parity/paid/input/ledger.csv` and `expected.json` adapt the canonical payment fixture and reference rule cases. Expected groups include the contributing payment and line keys. The case covers ZP and KZ, ZR exclusion, a reversal in its own month, settlement/key-21-only months with observed zero Paid, down-payment-only month without a Paid total, three-decimal BHD, zero-decimal JPY and separate local currency.

## Reconciliation test

Compare the vendor-payment totals with the canonical payment golden controls and each class with the reference rule cases; all row keys must contribute exactly once to their class. Missing payment types, amounts or currency precision are unavailable, never zero. Real reconciliation requires bounded, owner-run SAP evidence and Finance sign-off.

When Paid is staged, the class check compares the exact set of company, event month, basis, currency and entry-class groups, with their line counts and signed totals. Its refusal (`Paid class count or signed amount controls differ`) carries a value-free diagnostic: the number of source class controls, source and application group and line counts, and per entry-class/basis counts of only-source groups, only-application groups, line-count mismatches and signed-amount mismatches. It never prints an amount, company code, currency, month or document key, so a missing class reference is distinguishable from a real class mismatch without reading data.

## Open points

- Verify the production source mapping for BSIK/BSAK fields, posting key 21 and payment document types with owner-run TST/QAS evidence.
- Reconcile gross Paid and down-payment classes to Finance; verify net components before exposing `PAID_NET`.
- Event-date fiscal-year reporting is not yet end-to-end: `load/plan.ts:63` still supplies rows by `GJAHR`; `load/controls.ts` now takes `period_filter: "none"` on a mapping (set it on `paid` and `paid_classes`) so Paid's event-month controls are not cut to the load year, and the oracle SQL still flags this as TODO.
