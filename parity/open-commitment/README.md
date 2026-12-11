# Open commitment parity

This small synthetic ledger translates `tests/test_open_commitment.py` at reference commit `0446c82`. It covers the default decision table, both branches of delivery completion, final invoice, no invoice expected, deleted and settings-excluded lines, over-invoicing floored per line before grouping, return sign applied after flooring, and separate document/local currency totals. `expected.json` was generated with the reference `datastore.committed.open_commitment` implementation.

No SAP or business values are included. Reference rule tests: `tests/test_open_commitment.py:83-103` and `tests/test_open_commitment.py:107-127`.
