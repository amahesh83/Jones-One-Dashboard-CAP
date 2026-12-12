# Open commitment parity

This small synthetic ledger translates `tests/test_open_commitment.py` at reference commit `0446c82`. It covers the default decision table, both branches of delivery completion, final invoice, no invoice expected, deleted and settings-excluded lines, over-invoicing floored per line before grouping, return sign applied after flooring, and separate groups for two document currencies within one company, two companies sharing a currency, and both selected categories. The golden asserts totals and contributing row keys; a scoped case excludes the second company. `expected.json` was generated with the reference `datastore.committed.open_commitment` implementation and its validated ledger rows.

No SAP or business values are included. Reference rule tests: `tests/test_open_commitment.py:83-103` and `tests/test_open_commitment.py:107-127`.
