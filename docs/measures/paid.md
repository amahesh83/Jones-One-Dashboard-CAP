# Paid

Status: **synthetic implementation; SAP source mapping not certified; not reconciled to SAP.**

## Definition

Paid is the signed vendor payment posting amount for payment document types ZP and KZ, grouped by its event month, company, currency and basis. Reversals subtract on the reversal document's own date. Key-21 non-cash postings and other unclassified settlements are reported in separate classes; down payments are separate from Paid. Observed settlement-only and key-21-only months retain `Paid = 0`; a down-payment-only month retains its down-payment class but has no Paid total, matching the reference monthly query. A month with no observed rows stays absent. ZR is excluded.

## Tooltip

"Paid uses ZP and KZ vendor payment amounts, with reversals on their own dates. Non-cash, unclassified and down-payment amounts are separate. Document and local currencies are shown separately. Net Paid is withheld."

## Source fields

| Field | Source | Use |
|---|---|---|
| Company, document and line keys | BSIK/BSAK: `BUKRS`, `BELNR`, `BUZEI` | Identity and contributing row keys |
| Document type, date and reversal reference | BKPF: `BLART`, `BUDAT`, `STBLG` | ZP/KZ inclusion, event month and reversal event |
| Posting key, debit/credit, special G/L | BSIK/BSAK: `BSCHL`, `SHKZG`, `UMSKZ` | Payment, key-21, unclassified and down-payment classes and signs |
| Amounts and currencies | BSIK/BSAK: `WRBTR`, `DMBTR`, `WAERS`; T001 `WAERS` | Gross document/local amounts and separate currency groups |
| Clearing and invoice references | BSIK/BSAK: `AUGDT`, `AUGBL`, `REBZG` | Settled payment and attribution; no invoice amount substitution |

## Rules

| # | Rule | Reference file and lines |
|---|---|---|
| P1 | Only ZP/KZ payment document's own posting amount counts as Paid; ZR is excluded. | `backend/paid_rules.py` P1; `tests/test_paid_rules.py` payment and ZR cases |
| P2/P4 | Use the payment amount, not cleared invoice totals; date each reversal on its own event date. | `backend/paid_rules.py` P4/P8; `tests/test_paid_rules.py` reversal case |
| P3 | Gross cash is used; net-of-tax Paid is withheld until component separation is verified. | `backend/paid_rules.py` P3; `tests/fixtures/canonical-payment-golden.json` (legacy net fields withheld) |
| P5 | Posting key 21 is its own confirmed non-cash class; other clearing amounts remain unclassified. | `backend/paid_rules.py` P1/P5; `tests/test_paid_rules.py` key-21 and unclassified cases |
| P7 | Down payments are shown separately; requests are excluded. | `backend/paid_rules.py` P7; `tests/test_paid_rules.py` down-payment case |
| P10 | Keep document and local amounts and currencies apart; never convert or total across currencies. | `backend/paid_rules.py` P10; `datastore/paid_monthly.py` `PAID_MONTHS`; `tests/test_paid_monthly.py` |

## Sign and currency basis

Amounts are exact decimal strings. Vendor payment is positive; a reversal is negative on its own date. Key-21 and unclassified classes keep their source sign. Document and local currencies are grouped independently; there are no cross-currency totals or FX conversion. No `PAID_NET` field or total is exposed.

## Parity cases

`parity/paid/input/ledger.csv` and `expected.json` adapt the canonical payment fixture and reference rule cases. Expected groups include the contributing payment and line keys. The case covers ZP and KZ, ZR exclusion, a reversal in its own month, settlement/key-21-only months with observed zero Paid, down-payment-only month without a Paid total, three-decimal BHD, zero-decimal JPY and separate local currency.

## Reconciliation test

Compare the vendor-payment totals with the canonical payment golden controls and each class with the reference rule cases; all row keys must contribute exactly once to their class. Missing payment types, amounts or currency precision are unavailable, never zero. Real reconciliation requires bounded, owner-run SAP evidence and Finance sign-off.

## Open points

- Verify the production source mapping for BSIK/BSAK fields, posting key 21 and payment document types with owner-run TST/QAS evidence.
- Reconcile gross Paid and down-payment classes to Finance; verify net components before exposing `PAID_NET`.
