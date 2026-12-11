# Down payment chains parity

Synthetic input and expected measures follow `backend.dpc_rules.derive` and `datastore.dpc_serving.chains` at reference commit `0446c8235969bc92adc828580976dcfe87aaba07`. Reference tests: `tests/test_dpc_rules.py` (`CertificateToPayment`, `ReversalDocumentCancelsTheReversedOriginal`, `FailingChainIsSkippedNotFatal`, `NoPurchaseOrder`, and `IdentitiesHold`) and `tests/test_dpc_serving.py` (`Measures`, `Identities`, and `Chains`).

The case covers all seven measures, the separate Certified running total, a status 3/4 reversal pair, a no-PO chain, an identity break, exact contributing segment keys, separate EUR/USD groups, and FI 39 K/J reconciliation. The FI controls include signed open rows; a missing account control remains unavailable rather than zero. All company, supplier, document, chain, date, and amount values are synthetic. The checked in expected result was derived from the reference rule and reconciliation code, not from the CAP implementation.
