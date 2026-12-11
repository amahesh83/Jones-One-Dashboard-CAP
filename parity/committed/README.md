# Committed parity

The ledger and control totals are copied from the reference repository's `tests/fixtures/canonical-po-line-ledger-v1.csv` and `canonical-po-line-golden.json` at commit `0446c8235969bc92adc828580976dcfe87aaba07`. Default categories and states match `config/committed-settings.json`. The expected groups use the reference golden totals and the contributing `document_key/line_key` pairs from the ledger.

The case covers PO document-date scope, negative returns, deleted lines at consumed value (including an observed zero), default category/state filtering, and independent document/local currencies. Reference rule tests: `tests/test_committed.py` and `tests/test_po_line_publish.py` (unknown `LOEKZ` refusal).
