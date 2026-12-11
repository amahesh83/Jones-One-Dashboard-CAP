# PO header and line counts

Status: **synthetic implementation; SAP source mapping not certified; not reconciled to SAP.**

## Definition

F07 counts distinct PO documents from the eligible rows of Committed's canonical PO-line ledger v2,
grouped by company. It does not count independent EKKO header rows. Both `po_headers` and `po_lines`
use exactly the same eligible line population: `po_headers` counts distinct `document_key` values,
while `po_lines` counts those eligible ledger rows. A PO with forty eligible lines contributes one
header and forty lines; joined row multiplicity never increases the header count.

Eligibility applies the selected company scope, inclusive PO document-date bounds `[start, end]`,
the configured Committed categories, and configured Committed included states. A line whose state is
`DELETED` is eligible independently of the configured state list, as in Committed's inclusion rule.
The settings must use revision `committed-v1`; selectable categories are `PO` and
`SCHEDULING_AGREEMENT`; selectable states are `ACTIVE`, `BLOCKED`, and `UNRELEASED`, and `ACTIVE`
is required. Canonical ledger categories and states outside Committed's recognized sets are refused,
not silently filtered. Empty input and empty eligible slices return no groups. Counts have no
currency or monetary basis.

## Rules

| Rule | Reference |
|---|---|
| Source distinct PO documents from eligible Committed PO-line ledger v2 rows; do not count independent EKKO headers. | Reference `docs/metric-definitions.md:693-705`; `datastore/po_header_count.py` (`PO_LINES_SOURCE`, `PO_HEADER_FOLD`) |
| Count distinct `document_key` for headers and `count(*)` for lines over the exact same scoped eligible lines. | Reference `datastore/po_header_count.py` (`PO_HEADER_FOLD`, `po_header_counts`); `tests/test_po_header_count.py` (`test_forty_lines_on_one_po_count_once`, `test_forty_lines_produce_one_header_in_real_sql`) |
| Apply company scope, inclusive PO document-date bounds, configured Committed categories, and included states; `DELETED` lines remain eligible independently of the state list. | Reference `docs/metric-definitions.md:700-708`; `datastore/po_header_count.py` (`PO_LINES_SOURCE`, `scoped_lines`); Committed inclusion is `datastore/committed.py` (`scoped_lines`) |
| Validate settings and canonical classifications as Committed does: require `committed-v1` and `ACTIVE`, allow only selectable categories/states, and refuse unknown ledger classifications. | CAP `srv/measures/committed.ts` (`validateSettings`, canonical `categories` and `states`); reference `datastore/committed.py:140-153,252-275`; regression tests in `test/po-counts.test.js` |
| Return one group per company and omit companies without eligible lines. | Reference `datastore/po_header_count.py` (`po_header_counts`); `tests/test_po_header_count.py` (`test_counts_are_per_company_and_two_companies_are_two_groups`, `test_no_matching_lines_is_no_groups_never_a_zero`) |

The reference code is authoritative where prose and code differ. This calculation implements only
the pure count; serving, publication pinning, SAP mapping and reconciliation are separate work.

## Scope note

The build-plan row for 4.7 says “unique POs per vendor,” but the pinned reference implementation,
its API contract and its tests group only by company and contain no vendor grouping. Per the stage
prompt, this implementation follows the reference code; vendor-grouped counts are not returned.

## Parity

`parity/po-counts/input/lines.csv` and `expected.json` contain synthetic canonical PO lines and the
reference result. `tests/test_po_header_count.py` is the source test suite; the case covers forty
lines on one PO, distinct documents per company, date boundaries, category/state exclusions, and the
deleted-line rule. The regression test checks that joined line multiplicity cannot inflate headers.

## SAP evidence

None used. Synthetic data only; do not certify against SAP until the canonical PO-line source mapping
and a bounded reconciliation are evidenced.
