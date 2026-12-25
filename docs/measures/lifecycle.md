# Lifecycle statuses (B8)

Status: synthetic calculation only; source mappings have not been certified or reconciled to SAP.

## Grain and independence

Delivery and invoice are calculated per canonical PO line. Payment is calculated per invoice document, grouped by origin; it cannot be attributed to a PO line because the canonical invoice ledger has no PO document/line reference. The three dimensions are independent and are never collapsed into one sequence. Amounts stay in document currency and are never added across companies or currencies. Down payments remain separate from invoice payment status.

## Decision tables

First matching row wins. Values are from the canonical PO-line v2 ledger. Delivery compares received document amount with the line's net document amount; invoice compares invoiced document amount with that same net amount.

| Dimension | Precedence | Status |
|---|---|---|
| Delivery | Item state is DELETED | CANCELLED |
| Delivery | Delivery completed flag is Y | COMPLETED |
| Delivery | Received amount is zero | NOT_DELIVERED |
| Delivery | Received amount is below net | PARTIALLY_DELIVERED |
| Delivery | Otherwise, including over-delivery | DELIVERED |
| Invoice | Item state is DELETED | CANCELLED |
| Invoice | No invoice is expected | NOT_EXPECTED |
| Invoice | Final invoice flag is Y | FINAL |
| Invoice | Invoiced amount is zero | NOT_INVOICED |
| Invoice | Invoiced amount is below net | PARTIALLY_INVOICED |
| Invoice | Otherwise, including over-invoicing | INVOICED |
| Payment | Any linked settlement uses a different document currency | CURRENCY_MISMATCH |
| Payment | Invoice is fully reversed to zero | REVERSED |
| Payment | Net cash plus other settlement is zero or less | UNPAID |
| Payment | Net settlement is below invoice net | PARTIALLY_SETTLED |
| Payment | Net settlement covers invoice and has cash | PAID |
| Payment | Net settlement covers invoice without cash | SETTLED_WITHOUT_CASH |

A deleted line always retains history as CANCELLED. PO category and state filters come from Committed settings; deleted lines are included even when their state is not selected. Return lines have negative amounts in delivery and invoice status groups. A deleted line's group amount is its signed net (`SG * NET_DOC` in `EXP_LIFECYCLE`), not the consumed value Committed counts for the same line (`CONS_DOC`/`COMMIT_DOC` in `TR_LINE_EXP`); the two measures deliberately carry different amounts for a deleted line. A group whose signed amounts cancel to zero is still reported (lines counted, net zero), never treated as absent.

Payment status uses invoice events only, plus reversals of those invoice events. Credit memos and their reversals do not receive a payment status. A document's status is decided from its full net and settlement; a mixed PO/non-PO invoice shares that status, with its amount reported under each origin. Reversal payments subtract on their own event. A linked down payment is not an invoice settlement and stays in the separate down-payment count.

Both source ledgers must be complete and bounded before statuses are returned. Payment input also declares which companies have a complete payment-ledger extract, including companies with zero rows; a wholly empty payment extract has no row controls, and an invoice company without explicit coverage is unavailable, never UNPAID. Invoice counts and signed totals, plus payment counts and gross/net totals, reconcile by basis, company, and currency before any company or date filter. The reversal flag negates every payment entry type, including clearing and credit offsets. Inclusive date bounds select invoice documents by their earliest original invoice-line posting date and down payments by their payment date; settlements and reversals for an in-range invoice count regardless of their dates.

## Unknown and source limits

`UNKNOWN` is an explicit delivery/invoice status accepted by the vocabulary. The current canonical ledgers require complete progress flags, values, currencies, and source controls, so no producer emits `UNKNOWN` yet. A whole ledger whose completeness cannot be established is rejected/unavailable; a dimension must not be relabelled `NOT_DELIVERED`, `NOT_INVOICED`, or `UNPAID` when its facts are unknown. Payment has no `UNKNOWN` status in the reference vocabulary; incomplete payment publication is unavailable. Services and limits remain `NOT_DELIVERED` if their canonical line has no received value because the current PO-line model has no GR-expected flag; this known source-model limit is not guessed around here.

The stage compares the CORE status groups (and down-payment counts) with the calculated result after
canonicalizing both sides the same way: field names in lower case, counts as exact safe integers, amounts as
injective normalized plain decimals (whole and fraction separately, no rounding), codes trimmed, fields in a
fixed order. A driver that answers a Decimal at the column's nine places, string counts, upper-case field names
or padded codes therefore cannot read as a different row; a genuinely different count, amount, status or group
still refuses.

## Group currency EUR

- PO-line delivery and invoice statuses only. Each order line is converted at its order date by the rule of Committed,
  once, and counts in both of its statuses. A company with books in EUR keeps its books amount.
- `StatusesEur` and its export give one row for each company, category, dimension and status, at the administrator's
  rate type, with the lines that have no rate counted. A group with no rate at all has no amount.
- Payment statuses have no EUR figure. Down payments are counts.
- A failed EUR check holds back EUR for that rate type only. A load without rates gives no EUR figure.

## Parity

`parity/lifecycle/` checks independent delivery and invoice statuses, their precedence, return sign and currency grouping, payment outcomes, reversals, non-cash settlement, down payments, PO/non-PO sharing, and explicit UNKNOWN vocabulary behavior against the reference at commit `0446c8235969bc92adc828580976dcfe87aaba07` (`datastore/lifecycle.py`, `tests/test_lifecycle.py`, `docs/metric-definitions.md` B8).

No SAP field mapping is asserted here. SAP reconciliation and any data-model change to emit UNKNOWN remain future gates.
