# Planned allocation and saved account scopes (B5, B12)

Status: **synthetic calculation only; reference rounding and saved-scope grammar are proposed, not approved for live use; SAP mapping and actual allocation evidence absent.**

## Definition

Split selected planned PO-line amounts across their planned account lines once in proportion to positive shares. Each share is rounded to the currency precision using half-even; any difference is assigned to the largest share (first account line on a tie). The shares reconcile exactly to the signed PO-line amount, but an individual rounded share can have the opposite sign: the pinned reference gives `+0.01, -0.01, -0.01, -0.01, -0.01` for `-0.03 EUR` over five equal shares. This legacy behavior is proposed for synthetic parity and is not approved as the live-use sign rule. A line without account lines remains wholly unassigned. Scopes filter the already allocated shares and never restore or split the original line amount.

Tooltip: “Planned amounts shared across purchase order account assignments exactly once. Saved scopes keep matching allocated shares; actual invoices and payments remain unassigned until actual split evidence is verified.”

## Inputs and rules

| Rule | Detail | Reference |
|---|---|---|
| A1 | A planned measure supplies its selected line amounts and currency; every line and basis occurs once. Actual invoices/payments are not allocated without actual-split evidence. | `datastore/allocation.py` `planned_allocation`; `tests/test_allocation.py` |
| A2 | Positive account-line shares determine proportions. Half-even rounding uses declared currency precision; the remainder goes to the largest share, first on ties. The total reconciles to the signed PO-line amount, but the corrected individual share may flip sign; Finance may specify a sign-preserving product rule for live use in step 6.2. | `datastore/allocation.py` `split`; `tests/test_allocation.py` `test_split_is_exact_and_half_even` |
| A3 | Account lines are deterministically ordered; no assignment preserves full amount in an unassigned group. | `datastore/allocation.py` `planned_allocation`; `tests/test_allocation.py` `test_golden_committed_shares` |
| A4 | All rows in an account split use one known distribution. `SINGLE` requires one share of 1; `PERCENT` shares must total exactly 100; `QUANTITY` and `VALUE` shares must be positive. Reject an incomplete split before allocation. | `datastore/allocation.py` `validate_account_ledger`; `tests/test_allocation.py` |
| S1 | Saved scopes use exact cost centre, WBS and G/L keys, versioned `scope-v1` document, and a positive safe-integer version. Empty dimensions are ignored; at least one criterion is required. | `datastore/scopes.py` `Scope`, `account_scope` |
| S2 | `ALL` matches every listed dimension; `ANY` matches at least one. Unassigned rows match none. | `datastore/scopes.py` `Scope.matches`; `tests/test_scopes.py` |
| S3 | Apply scope only after allocation, returning unchanged allocated shares. | `datastore/scopes.py` `apply_scope`; `tests/test_scopes.py` `test_filters_return_only_matched_shares` |

## Saved scope settings requiring owner/Finance confirmation

The initial scope expressions, scope maintainers and optional IT scope are not specified. This implementation requires an explicit HALF_EVEN setting and an explicit saved scope document; it supplies no implicit business default. Finance's live-use decision on preserving each return share's sign is deferred to step 6.2. WBS hierarchy expansion, G/L ranges, storage, audit and actual allocation remain open.

## Non-positive share diagnostic (aggregates only; policy unchanged)

Rule A4 still refuses a split whose chosen distribution (`SINGLE`/`PERCENT`/`QUANTITY`/`VALUE`, in that precedence) yields a zero or negative account-row weight. The refusal is not loosened: no equal split, no normalisation, no dropping of rows and nothing is moved to Unassigned. The treatment of zero/negative weights remains **OPEN for an owner/Finance decision** (handover P5); until that decision is recorded, the refusal stands and these tests stay.

What changed is only the refusal's text in the load build (`buildAllocationFromLoad`). Instead of naming the PO line, the build now scans every selected line's chosen weights, aggregates the offending lines per company and distribution, and refuses once with counts only, for example:

`Allocation: 2 PO line(s) in company S001 have an account line with no positive quantity share (QUANTITY split; rows positive 3 / zero 1 / negative 0 / blank 0; total weight positive; line conservation true)`

Per company and distribution the diagnostic carries: the number of affected PO lines; the account-row counts by weight sign (positive / zero / negative / blank) over those lines; whether the summed chosen weight is positive, zero or negative (`total weight …`); and `line conservation true` when every affected line's chosen weights total positive (a positive proportional denominator), otherwise `false`. The message starts with `Allocation:` and names the offending distribution. It contains no PO number, line key, share, amount or currency — counts, the company code and the distribution kind only. A blank chosen weight never reaches this diagnostic: it refuses through the named `blank_amount_text` problem (`EKKN`, its field, company and line in the problem record), exactly as before. Which lines are selected and which are allocated is unchanged; a fully positive split allocates exactly as before.

## Parity and evidence

`parity/allocation/expected.json` is a synthetic golden derived from reference `datastore.allocation.split` / `planned_allocation` at commit `0446c82` and synthetic values; `test/allocation.test.js` checks it, including the negative and positive sub-cent split edge cases and a scope that selects the positive first share. Reference tests: `tests/test_allocation.py`, `tests/test_scopes.py`. No SAP evidence or business data is used. Real-data certification requires SAP source evidence and owner/Finance confirmation.
