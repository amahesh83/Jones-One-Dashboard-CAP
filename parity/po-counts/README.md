# PO counts parity

This synthetic case follows reference commit `0446c82`, using the implementation in
`datastore/po_header_count.py` and cases in `tests/test_po_header_count.py`. Expected counts are
derived from the reference's `po_header_count` rule: distinct PO document keys and eligible line
rows grouped by company. It covers a forty-line PO, inclusive date bounds, category and state
selection, deleted lines, and distinct same-number documents in different companies.
