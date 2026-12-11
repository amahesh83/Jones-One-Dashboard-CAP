# Received parity

These synthetic inputs exercise the same event cases as the reference `tests/test_po_line_publish.py` (A39 quantity/price-unit formula, zero quantity, H reversal, direct and indirect PO rates with factors) and `tests/test_money_publish_guard.py` (currency precision). Expected outputs were calculated with the reference implementation's `received_value` and `local_value` functions at commit `0446c82`; no new calculation code was used to create the golden values.

No SAP or business values are included. Load wiring is not part of this calculation step, so `test/received.test.js` checks this parity case.
