# PO counts parity

This synthetic case follows reference commit `0446c82`. `input/lines.csv` and `expected.json`
cover F07: distinct PO document keys and line counts from the same eligible Committed rows, grouped
by company. The largest PO in that CSV has three lines. The forty-line PO multiplicity regression is
generated separately in `test/po-counts.test.js`; its source tests are
`tests/test_po_header_count.py::test_forty_lines_on_one_po_count_once` and
`test_forty_lines_produce_one_header_in_real_sql`.

`input/vendor-lines.csv` and `expected.json` also cover `PO_COUNT`: distinct ORDERED documents per
company/vendor/currency, from the pinned reference `datastore/vendor_pilot.py::summarize_2025` fold.
Expected groups preserve company in document identity and keep currencies separate. Reference test:
`tests/test_vendor_pilot.py::test_company_and_calendar_bounds_currency_separation_and_document_namespace`.
