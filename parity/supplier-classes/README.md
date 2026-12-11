# Supplier-class parity

This synthetic case translates `FOLD_FIXTURE` and its supplier numbers from
`tests/test_supplier_spend.py` at reference commit `0446c8235969bc92adc828580976dcfe87aaba07`.
Expected bucket totals and row keys follow `groups()` in `backend/supplier_spend.py`, which calls
`classify()` in `backend/vendor_classification.py`. It covers each class, a credit, a missing key,
an unmatched key, a second basis and a second currency. The reference's
`tests/test_vendor_characteristic.py` confirms that the A53 characteristic mapping is pending and
does not change spend buckets; only the IC prefix currently classifies intercompany.

`test/supplier-classes.test.js` loads this case and compares the exact grouped result.
