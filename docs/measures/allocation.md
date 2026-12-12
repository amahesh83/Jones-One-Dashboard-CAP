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

## Parity and evidence

`parity/allocation/expected.json` is a synthetic golden derived from reference `datastore.allocation.split` / `planned_allocation` at commit `0446c82` and synthetic values; `test/allocation.test.js` checks it, including the negative and positive sub-cent split edge cases and a scope that selects the positive first share. Reference tests: `tests/test_allocation.py`, `tests/test_scopes.py`. No SAP evidence or business data is used. Real-data certification requires SAP source evidence and owner/Finance confirmation.
