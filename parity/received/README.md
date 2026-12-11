# Received parity

These synthetic inputs exercise the same event cases as the reference `tests/test_po_line_publish.py` (A39 quantity/price-unit formula, zero quantity, H reversal, same-currency rate bypass, direct and indirect PO rates with factors, and document rounding before conversion) and `tests/test_money_publish_guard.py` (currency precision). Expected values were generated using the reference implementation at commit `0446c82`, including its event-boundary `unsigned_zero` behavior; no new calculation code was used to create the golden values.

No SAP or business values are included. Load wiring is not part of this calculation step, so `test/received.test.js` checks this parity case.
