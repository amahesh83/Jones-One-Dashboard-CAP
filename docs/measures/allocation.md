# Planned allocation and saved account scopes (B5, B12)

Status: **synthetic calculation, read-only OData service and Allocation dashboard report plus EKKN account-assignment mapping evidence (QAS client 300, 22 Dec 2026); owner accepted Option A for non-positive shares and EKKN unassigned lines; reference rounding and saved-scope grammar remain proposed, not approved for live use; no SAP amount reconciliation yet.**

> **OPEN DECISION — rule vs code conflict on zero shares (flagged 22 Dec 2026, `main` at `e72479a`).**
> `docs/decisions.md` records no owner/Finance decision on zero shares. The rule sections below state
> the strict rule A4 refusal and keep the conditional zero-share Option B design "not approved, not
> implemented". The current load path in `srv/core-allocation.ts` (commits `730d0d6` and `0edb676`,
> present on `main`) nevertheless implements two narrow zero-share exceptions:
>
> - `zero_value_split`: a `DELETED` PO line with settled raw history, exactly one explicit zero share
>   beside positive shares, no negative/blank weight, zero line amount in both `DOCUMENT` and `LOCAL`
>   bases and zero consumed history is emitted with every account row allocated exactly zero (its
>   currency's precision), with a `LIST` data-quality note.
> - `zero_share_assignment`: an `ACTIVE` line with zero share(s) beside positive shares, no
>   negative/blank weight and a positive total weight keeps the zero rows at zero and splits the full
>   line amount over the positive shares with the existing half-even/largest-share rule, with a
>   `LIST` data-quality note.
>
> All other non-positive splits still refuse with the aggregate diagnostic. `test/allocation.test.js`
> exercises both exceptions (its comments call them owner-approved), but the decision is not recorded
> on `main`. **Whether these exceptions are approved, replace rule A4, or should be reverted is an
> open owner/Finance decision.** This sheet's definitions, rules and Option B sections are left
> unchanged on purpose: the code must not be read as approved policy, and the rule text must not be
> silently changed. `srv/measures/allocation.ts` still rejects non-positive shares in the pure
> canonical `split` path.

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

## EKKN account-assignment fields (owner decision 22 Dec 2026: Option A + widen EKKN)

Live `EKKN` assignment fields are loaded as SAP text and carried with each allocated share:
`ANLN1`, `ANLN2`, `AUFNR`, `NPLNR`, `PRCTR`, `KOKRS`, `KBLNR`, `KBLPOS`, `PROJN`, `KSTRG`, `FIPOS`,
`FISTL`, `GEBER`, `GRANT_NBR`, `FKBER`, `LSTAR`, `VBELN`, `VBELP`, `PRZNR`. An account line is
assigned when it has at least one of cost centre, WBS element, asset main number (`ANLN1`),
order (`AUFNR`) or network (`NPLNR`). An account line with no assignment object is still
accepted, whether or not it has a G/L account: its amount is conserved with blank assignment
keys and it is counted and listed as the data-quality exception `unassigned_account_line`
(counts and account line only, no amount or PO key; never guessed, never dropped, never
clamped). An account line with an account-assignment object that derives the G/L account is
valid even when no G/L account is present: an asset main number (`ANLN1`) or a WBS element
(`PS_PSP_PNR`), each nonblank and not all zeros (owner-approved follow-up from fresh DEV load
`d2a85eeb`; SAP account assignment category `A` derives the G/L account from the asset master,
and project/WBS account assignment derives it from the WBS master, so `SAKTO` may be blank
legitimately). The share is conserved with `gl_account` carried as `''` and the asset/WBS fields
as usual. Every other account line with no G/L account (NOGL) stays refused exactly as before:
a blank `SAKTO` with only a cost centre, order or network. An all-zero `ANLN1` or `PS_PSP_PNR`
without another object counts as no assignment object and falls to the conserved unassigned
exception. The refusal names only the count (`Allocation: N account lines have no G/L account`,
counts only). Evidence: `docs/field-evidence.md` section 4.12 (QAS client 300 and fresh DEV
client 300, 22 Dec 2026, metadata/aggregate counts only).

## Saved scope settings requiring owner/Finance confirmation

The initial scope expressions, scope maintainers and optional IT scope are not specified. This implementation requires an explicit HALF_EVEN setting and an explicit saved scope document; it supplies no implicit business default. Finance's live-use decision on preserving each return share's sign is deferred to step 6.2. WBS hierarchy expansion, G/L ranges, storage, audit and actual allocation remain open.

## Non-positive share diagnostic (aggregates only; policy unchanged)

Rule A4 still refuses a split whose chosen distribution (`SINGLE`/`PERCENT`/`QUANTITY`/`VALUE`, in that precedence) yields a zero or negative account-row weight. The refusal is not loosened: no equal split, no normalisation, no dropping of rows and nothing is moved to Unassigned. **Owner decision 18 Dec: Option A - keep the strict refusal.** The treatment of zero/negative weights is decided: the strict rule is in force, no rule or code change is made, and these refusal tests stay. Option B below is kept only as a future design and is not approved.

What changed is only the refusal's text in the load build (`buildAllocationFromLoad`). Instead of naming the PO line, the build now scans every selected line's chosen weights, aggregates the offending lines per company and distribution, and refuses once with counts only, for example:

`Allocation: 2 PO line(s) in company S001 have an account line with no positive quantity share (QUANTITY split; rows positive 3 / zero 1 / negative 0 / blank 0; total weight positive; line conservation true)`

Per company and distribution the diagnostic carries: the number of affected PO lines; the account-row counts by weight sign (positive / zero / negative / blank) over those lines; whether the summed chosen weight is positive, zero or negative (`total weight …`); and `line conservation true` when every affected line's chosen weights total positive (a positive proportional denominator), otherwise `false`. The message starts with `Allocation:` and names the offending distribution. It contains no PO number, line key, share, amount or currency — counts, the company code and the distribution kind only. A blank chosen weight never reaches this diagnostic: it refuses through the named `blank_amount_text` problem (`EKKN`, its field, company and line in the problem record), exactly as before. Which lines are selected and which are allocated is unchanged; a fully positive split allocates exactly as before.

## Conditional zero-share rule: future Option B design (not approved, not implemented)

The recorded #58 BE01 refusal is rule A4's strict refusal. It reproduces on the synthetic `purchasing`
fixture relabelled to company BE01 (PO line 4500000001/00010, QUANTITY weights `0`, `-10`, `33.375`,
total positive): the build refuses before writing with
`Allocation: 1 PO line(s) in company BE01 has an account line with no positive quantity share (QUANTITY split; rows positive 1 / zero 1 / negative 1 / blank 0; total weight positive; line conservation true)`.
Code audit of the current strict path found no demonstrated defect in rounding, share emission or scope
filtering: the refusal is the deliberate A4 guard, and there is no SAP-evidence gate to admit a zero share.
**Owner decision 18 Dec: Option A - the strict refusal stays in force.** Option B below is a future design
only, not approved and not implemented; revisit it only with per-line SAP evidence.

The earlier conditional proposal ("a zero share may carry zero only if SAP evidence confirms no value, the
split carries the full value, and the line stays visible; otherwise the strict rule applies") would need
all of the following. It applies to a **zero chosen weight only** and is not implemented or approved.
Option B would also require `srv/core-allocation.ts` (outside this evidence slice), because its pre-build
diagnostic refuses a zero weight before the pure measure is called.

| Rule | Exact requirement |
|---|---|
| Z1 Evidence gate | Only an account line whose chosen weight is exactly zero may be considered, and only when recorded SAP evidence for that source account assignment confirms there is no value to carry. Missing/unrecorded evidence, a blank weight or a malformed weight never qualifies. |
| Z2 Positive denominator | The line's chosen weights must total greater than zero from positive shares (distribution precedence unchanged: SINGLE, PERCENT total 100, QUANTITY total > 0, else VALUE). An all-zero split has no denominator and stays refused. Any negative weight stays refused, even when the total is positive or evidence exists. |
| Z3 Distribution | SINGLE is unchanged (one account line, share 1; no zero case). PERCENT still requires shares totalling exactly 100. QUANTITY and VALUE accept a mixed zero+positive split only under Z1. |
| Z4 Carry and rounding | The embedded line's signed amount `A` at currency precision `p` is split half-even per positive share: `round_half_even(A * w / W, p)` where `W` is the positive total weight. A zero share contributes exactly `0` at `p` decimals. The residue `R = A - sum(parts)` is added to the largest raw share (first `account_line` on a tie), which is positive, so a zero share never receives residue. Sum of emitted share amounts equals signed `A` exactly. |
| Z5 No workaround | Full value is carried by the positive shares; no normalization, equal split, dropped row or move to Unassigned. Line and group `source_total` equal `allocated_total`. |
| Z6 Visibility | Every account line of the split is emitted once in `account_line` order, including the zero-share row, with its `account_line`, cost centre/WBS, G/L account and category. Its amount is zero text at `p` decimals (`0.000` BHD, `0` JPY). It counts in `account_row_count` and `allocated_share_count`, not `unassigned_line_count`. Saved scopes match it like any row: a matching scope returns the zero-amount row, it is never silently hidden. |
| Z7 Unchanged refusals | Blank chosen weight stays the named `blank_amount_text` problem on EKKN; malformed stays `malformed_value`; a NOGL line with only a cost centre, order or network, inconsistent distributions, duplicate lines/accounts and control-count/source-total mismatches refuse as before. An account line with no assignment object (with or without a G/L account) is conserved blank and listed as `unassigned_account_line` (owner decision 22 Dec), never refused. |

Edge cases: **all-zero shares** refuse (Z2; no equal split); **mixed zero+positive** admits only the zero
rows with evidence, zero carries zero and positives carry all of `A` (for example QUANTITY `0`, `33.375`,
`33.375` on `100.125` BHD gives `0.000`, `50.063`, `50.062` after half-even and residue to the largest
first-tied share); **negative share** refuses even in a positive-total split, mixed with zero or alone;
**rounding residue** follows the largest positive raw share, first account line on a tie, never a zero
share; a **positive weight that rounds to `0.00`** (such as `1` share of `0.01` among many) is ordinary
positive-weight rounding, not a zero share; a **negative signed PO amount** with positive shares keeps the
pinned reference half-even/remainder behavior (individual sign flip remains proposed only); a **zero
signed amount** with positive shares yields zero amounts as today.

## Read service and dashboard report

`AllocationService` (`srv/allocation-service.cds`/`.ts`) exposes read-only `Coverage`, `Groups` and `Lines` projections of the published `jod.mart.Allocation*` views plus `summary(companies)` totals per company, basis and currency and `filterOptions(companies)` distinct scoped filter values from every published group. Company scope, live-version pinning, shared read guards and audit apply on every read; amounts are exact decimal strings and totals are never combined across currencies, bases or companies. Exports are capped at 5,000 rows. The `#/report/allocation` page shows coverage, summary totals, groups, share lines with assignment fields and data-quality notes. This service and screen are read-only; no SAP write path exists and saved scope documents are not applied by the service.

## Parity and evidence

`parity/allocation/expected.json` is a synthetic golden derived from reference `datastore.allocation.split` / `planned_allocation` at commit `0446c82` and synthetic values; `test/allocation.test.js` checks it, including the negative and positive sub-cent split edge cases and a scope that selects the positive first share. Reference tests: `tests/test_allocation.py`, `tests/test_scopes.py`. No SAP evidence or business data is used. Real-data certification requires SAP source evidence and owner/Finance confirmation.

## Group currency EUR

Rule sheet: `group-currency.md` (decisions 37 and 38). Each selected PO line is converted once, at its order date, from the same amount as in Committed, so a line has one EUR value in both reports. That rounded EUR amount is then split over the account lines by the same rule as the line itself (rule A2 and the two zero-share cases), so the shares add up to the line. A line without a rate has no EUR amount in any of its shares; it is counted, never zero. `GroupsEur` and `LinesEur` hold the three rate types and a reader sees the administrator's one; `LinesEur` also gives the rate used on each line. Coverage holds no amounts. A version built from a load without rates has no EUR figure (`EurNotAvailable`).
