# Invoiced parity

The input and expected totals come from the reference repository's `tests/fixtures/canonical-invoice-ledger-v1.csv`, `canonical-invoice-controls.json`, and `tests/test_invoiced.py` at commit `0446c82`. It covers PO/non-PO lines, a credit memo, a linked reversal, zero-net groups, and zero- and three-decimal currencies. Expected row keys are the contributing `(document_key, line_key)` pairs from the same fixture. `check.js` also builds the same case from the SAP-shaped tables in `load/synthetic/invoiced`; `sap-keys.json` names the SAP line that stands for each reference row.
