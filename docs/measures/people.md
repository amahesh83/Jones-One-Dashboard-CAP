# People (B11)

Status: **synthetic implementation; SAP source mapping unverified; not reconciled to SAP.**

Status (real source): **real source is not yet sufficient; creator activity cannot be delivered.**
Today the supported activity is per-company distinct PO header counts on the **document-date basis**
(`EKKO.BEDAT`, explicitly not a creation date); the source-aware build publishes `not_available`
coverage with no groups. PR activity, creator classification, purchasing-group breakdown and
creator detail are not delivered. SAP's `EKKO` has no `ERDAT` creation-date column (`AEDAT` is last
change); `EKKO-BEDAT` is the PO document date. Missing source items: `EKKO-ERNAM` (creator ID),
`EKKO-EKGRP` (purchasing group), `EBAN` (purchase requisitions) and `T024` (purchasing-group text).
The previous project's D7 privacy decision is an owner blocker for any
real creator ID; nothing personal is loaded, extracted or published until it is approved.

## Definition and tooltip

For explicit companies and inclusive creation dates, count PR/PO documents and sum exact
document-currency amounts by company, document kind, creator class and currency. Classes are
technical, business and unclassified. Business is a floor; unmatched creators stay unclassified.
Without a technical key in the identity map or A65 list, return only an unavailable state and the
in-scope document count.

Tooltip: “PR and PO documents created in the selected period, grouped by technical, business and unclassified creator. Business figures are a floor. Amounts stay in document currency.”

## Source fields

| Field | Source | Use |
|---|---|---|
| `company_code`, `document_kind`, `document_key`, `created_on` | Synthetic canonical creator ledger v1 | Scope, PR/PO, duplicate check; key is never returned |
| `currency_code`, `amount` | Synthetic canonical creator ledger v1 | Exact document-currency amount and grouping |
| `creator_id` | Synthetic canonical creator ledger v1 | Classification input; never returned |
| `technicalUsers`, requester-alias targets | Owner identity map | Technical accounts and positive evidence that an ID is a person |
| technical/business creator keys | A65 owner list | Explicit class; internal input only, excluded from audit |

No SAP table or field is claimed; reference code leaves the creator field (ERNAM or AFNAM)
unverified (`backend/creator_overview.py:16–21`).

## SAP source contract and availability

The source-aware build reads `jod.raw.EKKO`/`EKPO` for the load. Today's RAW model has none of the
EKKO creator fields and does not load `EBAN` or `T024`, so it emits only per-company
`not_available` coverage (distinct standard PO headers by `BUKRS`, `BSTYP = 'F'`,
`EKKO.BEDAT` inclusive). `EKKO` has no creation-date field: `EKKO-BEDAT` is the document date and
`EKKO-AEDAT` is last change, never creation. Creator IDs, real identity maps and creator
classifications are not loaded, extracted, published or committed.

| Needed for | SAP table-field | Availability in this project's RAW | Approval needed |
|---|---|---|---|
| Company scope | `EKKO-BUKRS` | Loaded | None (already in source) |
| Supported PO activity date basis (document date, not creation) | `EKKO-BEDAT` | Loaded | None for a document-date-labelled PO count |
| Standard PO eligibility | `EKKO-BSTYP = 'F'` | Loaded | None (existing PO eligibility rule) |
| Distinct PO header | `EKKO-EBELN` | Loaded | None |
| PO currency and line value (future amounts) | `EKKO-WAERS`, `EKPO-NETWR`, `EKPO-EBELP` | Loaded | None |
| Creator ID (classification only, never returned) | `EKKO-ERNAM` | **Missing from `jod.raw.EKKO`** | Owner SAP allow-list addition **and** D7/DPIA owner approval (personal data) |
| Purchasing group | `EKKO-EKGRP` | **Missing from `jod.raw.EKKO`** | Owner SAP allow-list addition |
| Purchasing-group description | `T024` (`EKNAM`) | **Table not loaded** | Owner SAP allow-list addition |
| Requisition document and item | `EBAN-BANFN`, `EBAN-BNFPO` | **Table `EBAN` not loaded** | Owner SAP allow-list addition |
| Requisition creation date and creator | `EBAN-ERDAT`, `EBAN-ERNAM` (also `AFNAM` if approved) | **Table `EBAN` not loaded** | Owner SAP allow-list addition **and** D7/DPIA owner approval for personal fields |
| Requisition value and currency | `EBAN-PREIS`, `EBAN-WAERS` | **Table `EBAN` not loaded** | Owner SAP allow-list addition |
| Requisition-to-order link (independent PR reconciliation) | `EBAN-EBELN`, `EBAN-EBELP` | **Table `EBAN` not loaded** | Owner SAP allow-list addition |

`EKKO-ERDAT` does not exist in SAP EKKO. `EKKO-AEDAT` is the last-change date, not creation, and is
never used as one; PO activity stays on the `EKKO-BEDAT` document date.

## Owner steps to unblock

1. Owner adds `EKKO-ERNAM`, `EKKO-EKGRP`, `EBAN` and `T024` to the source
   allow-list / load plan (owner-only SAP access; TST, QAS or DEV client 300, display/read only,
   bounded reads per `docs/sap-access.md` and `docs/field-evidence.md`; no PRD and no SAP writes).
2. Owner/DPO records the D7 privacy approval for `ERNAM`/`AFNAM` creator IDs: purpose, permitted
   roles, jurisdictions, DPIA/works-council applicability, retention/erasure and approval of the
   creator list/identity map. No creator IDs are extracted before this.
3. Owner runs the normal bounded QAS reload with the added fields/tables, then rebuilds People:
   the source-aware build detects the fields in the RAW model and fills the creator split; the
   requisition path stays unavailable unless `EBAN` carries `ERDAT` and `ERNAM`. Until then no
   personal data is loaded, extracted or published.

## Reconciliation

The only control today is the existing per-company PO header count from the PO-count measure
(`po_headers`). Source-aware People staging builds expected `COVERAGE` markers from those PO counts
and compares them with CORE `PeopleCoverage.documents` (distinct `EKKO` standard-PO headers on the
document-date basis). A matching count stages `checked`; a differing count stages `failed` and a
failed version can never move `jod.mart.Active`. The existing PO-count control (F07 `po_headers`)
counts distinct `EBELN` over eligible `TR_LINE_EXP` lines (`ACTIVE`/`DELETED`), not distinct `EKKO`
header rows, so the two populations can differ and the control is a cross-check, not an
independent `EKKO` extract. No SAP reconciliation is claimed.

There is no independent PR control yet because `EBAN` is not loaded. An independent PR control
would need `EBAN` loaded (company, `BANFN`/`BNFPO`, an approved creation/posting date basis and
scope flags), its own per-company requisition header count as source control, and a bounded
reconciliation to the PR population; People could then stage PO and PR counts side by side.

## Rules

| # | Rule | Reference |
|---|---|---|
| 1 | Require company scope and ordered inclusive dates; preserve printable, unpadded company/document keys exactly and treat `r1` and `R1` as distinct. Bound and validate the complete ledger and reject duplicates/invalid values. | `backend/creator_overview.py:282–305,429–438`; `datastore/imports.py:54–65` |
| 2 | Bound A65 to 5,000 nonblank rows and 256 KiB of UTF-8; accept CR, LF or CRLF. Audit stores counts only. Invalid/duplicate rows are count-rejected; conflicting classes for one key are refused. | `backend/creator_list.py:32–35,100–115,137–218` |
| 3 | Technical comes from the A65 technical list or identity-map technical users. Business comes from the A65 business list or requester-alias targets. Input disagreement in either direction is refused. | `backend/creator_overview.py:151–210` |
| 4 | Keep unmatched creators separate. Without any technical key, report state, reason and document count only; do not emit zero class figures. | `backend/creator_overview.py:20–38,445–473` |
| 5 | Group by company, kind, currency and class; add exact decimals only within a group, supporting 80-digit operands and bounded exponents. Parse Decimal-compatible whitespace/Unicode digits and serialize like Python Decimal. Business is a floor; other class totals are exact. | `backend/creator_overview.py:211–237,317–417` |
| 6 | Creator keys never enter aggregate or audit output. A collision with an output dimension fails closed. | `backend/creator_overview.py:381–427`; `backend/creator_list.py:12–20` |

## Sign and currency

Keep the supplied sign and exact decimal precision; do not invert, round, convert, or add across
currencies. Amounts use document currency.

## Parity and reconciliation

`parity/people/input/ledger.csv` uses synthetic identifiers and reference commit
`0446c8235969bc92adc828580976dcfe87aaba07`. `test/people.test.js` checks the exact output against
`parity/people/expected.json`. Group document counts reconcile to the in-scope document count;
each document lands in one class and currency group. Duplicate documents and class disagreements
refuse the split. No SAP reconciliation is claimed.

## Open points

- Verify the creator field before real-data use. Owner maintains the list and identity map; real keys and mappings stay out of fixtures and audit.
- Synthetic publication stores only aggregate groups and per-company coverage; it adds no service or export. Real creator-source mapping and role-restricted serving remain out of scope. Requester display, release timing, per-person reports, cycle times and fiscal periods also remain out of scope; no technical key means unavailable, not zero.

## Reference-sheet correction

Reference `docs/metric-definitions.md:481–516` describes `datastore.people` activity, requester and
release-coverage functions. B11's creator classification and aggregate behavior are implemented
in `backend/creator_overview.py`: outputs are class/currency aggregates without person keys, and
business is labelled a floor. This sheet follows that code where the rule sheet differs.
