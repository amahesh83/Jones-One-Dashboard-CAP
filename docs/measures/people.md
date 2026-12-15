# People (B11)

Status: **synthetic implementation; SAP source mapping unverified; not reconciled to SAP.**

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
