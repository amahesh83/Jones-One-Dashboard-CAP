# PO header and line counts

Status: **synthetic implementation; SAP source mapping not certified; not reconciled to SAP.**

## Definition

F07 counts distinct PO documents from the eligible rows of Committed's canonical PO-line ledger v2,
grouped by company. It does not count independent EKKO header rows. Both `po_headers` and `po_lines`
use exactly the same eligible line population: `po_headers` counts distinct `document_key` values,
while `po_lines` counts those eligible ledger rows. A PO with forty eligible lines contributes one
header and forty lines; joined row multiplicity never increases the header count.

The separate `vendor_po_counts` result counts distinct ORDERED PO documents per company, vendor and
currency from normalized vendor PO-line facts. It never changes F07's company-only header/line groups.
The vendor grouping preserves the reference's company/document identity and keeps currency groups
separate; the Vendors 360 screen in step 5.12 consumes this result. Vendor ORDERED counts exclude
deleted PO items under owner decision A24b, even though F07 retains Committed's deleted-line exception.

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
| For vendor counts, count distinct ORDERED documents in each company/vendor/currency group; multiple PO lines do not increase the document count. | Reference `datastore/vendor_pilot.py:141-146,168-180`; `tests/test_vendor_pilot.py:27-40` |
| Exclude deleted PO items from vendor ORDERED counts; this differs from F07's Committed deleted-line exception. | Owner decision A24b; reference `datastore/vendor_pilot.py` input contract; CAP regression in `test/po-counts.test.js` |
| Include company in document identity, so an otherwise identical document key in another company remains a separate count; preserve currency partitions. | Reference `datastore/vendor_pilot.py:137-160`; `tests/test_vendor_pilot.py:67-80` |
| Apply company scope, inclusive PO document-date bounds, configured Committed categories, and included states; `DELETED` lines remain eligible independently of the state list. | Reference `docs/metric-definitions.md:700-708`; `datastore/po_header_count.py` (`PO_LINES_SOURCE`, `scoped_lines`); Committed inclusion is `datastore/committed.py` (`scoped_lines`) |
| Validate settings and canonical classifications as Committed does: require `committed-v1` and `ACTIVE`, allow only selectable categories/states, and refuse unknown ledger classifications. | CAP `srv/measures/committed.ts` (`validateSettings`, canonical `categories` and `states`); reference `datastore/committed.py:140-153,252-275`; regression tests in `test/po-counts.test.js` |
| Return one group per company and omit companies without eligible lines. | Reference `datastore/po_header_count.py` (`po_header_counts`); `tests/test_po_header_count.py` (`test_counts_are_per_company_and_two_companies_are_two_groups`, `test_no_matching_lines_is_no_groups_never_a_zero`) |

The reference code is authoritative where prose and code differ. The calculations and synthetic
CORE/MART publication, scoped OData reads, and exports are implemented. Publication requires complete
independent row-count controls for both inputs and includes every eligible vendor group; SAP mapping
and reconciliation remain separate work.

The stage compares the CORE rows with the calculated result after canonicalizing both sides the same
way (counts as numbers — coverage source rows included — dates as ISO days, codes trimmed, fields in a
fixed order), so a driver that answers counts as strings, dates as Date objects, or codes padded cannot
read as a different row. PO counts carry no amounts, so there is nothing to round. A refusal reports
counts only (rows and groups per dataset, split into only-in-CORE, only-in-calculated, differing and
duplicate keys); it never prints a vendor code or a row value.

## Scope note

The build plan assigns both F07 company header/line counts and unique POs per vendor to step 4.7
(`docs/build-plan.md:193,519`), with Vendors 360 as the consumer in step 5.12
(`docs/build-plan.md:225`). They are separate outputs because F07 groups only by company while the
reference vendor `po_count` is grouped by company, vendor and currency.

## Parity

`parity/po-counts/input/lines.csv` and `expected.json` contain synthetic canonical PO lines and the
reference F07 result. The largest PO in that CSV has three lines; the forty-line F07 regression is
generated separately in `test/po-counts.test.js`. `parity/po-counts/input/vendor-lines.csv` and the
vendor counts in `expected.json` follow `datastore/vendor_pilot.py`'s ORDERED document fold, with
expected counts generated by its `summarize_2025` implementation. The fixtures cover inclusive dates,
category/state selection, deleted lines, repeated lines per PO, and a same document key in separate
companies. Reference tests: `tests/test_po_header_count.py` and `tests/test_vendor_pilot.py`.

## SAP evidence

None used. Synthetic data only; do not certify against SAP until the canonical PO-line source mapping
and a bounded reconciliation are evidenced.
