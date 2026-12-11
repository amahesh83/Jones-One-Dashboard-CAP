# PO header and line counts

Status: **synthetic implementation; SAP source mapping not certified; not reconciled to SAP.**

## Definition

Count distinct purchase-order documents and eligible PO lines by company. A PO with forty eligible
lines contributes one header and forty lines. Header count is based on distinct document keys from
the canonical PO-line ledger; it is never derived from joined rows. Inclusion is Committed's: company
scope, inclusive PO document-date bounds, configured categories, and configured included states,
with deleted lines eligible as Committed defines them. Empty eligible company groups are absent.
Counts have no currency or monetary basis.

## Rules

| Rule | Reference |
|---|---|
| Count each distinct PO document once per company; count lines from the same eligible row population. | Reference `docs/metric-definitions.md:693-712`; `datastore/po_header_count.py` (`PO_HEADER_FOLD`, `po_header_counts`) |
| Use the Committed PO-line population, company/date/category/state filters, inclusive bounds, and deleted-line handling. | Reference `docs/metric-definitions.md:700-705`; `datastore/po_header_count.py` (`PO_LINES_SOURCE`, `scoped_lines`); Committed inclusion is `datastore/committed.py` |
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
