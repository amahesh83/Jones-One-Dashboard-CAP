# PO counts parity

This synthetic case follows reference commit `0446c82`, using the implementation in
`datastore/po_header_count.py` and cases in `tests/test_po_header_count.py`. Expected counts are
derived from the reference's `po_header_count` rule: distinct PO document keys from eligible
Committed ledger rows and line counts from those exact same eligible rows, grouped by company. The
measure does not count independent EKKO headers. It covers a forty-line PO, inclusive date bounds,
category and state selection, deleted lines, and distinct same-number documents in different
companies.
