# Lifecycle parity (B8)

This synthetic case exercises the pinned reference decision tables at `0446c8235969bc92adc828580976dcfe87aaba07`. PO-line rows and net/progress controls reuse `parity/open-commitment/input/scenario.json`; invoice/payment cases are local synthetic rows in this folder. The reference lifecycle tests and `docs/metric-definitions.md` B8 define expected precedence, reversals, non-cash settlement, mixed PO/non-PO origins, down-payment exclusion, and the UNKNOWN vocabulary boundary. `npm run parity` runs `test/lifecycle.test.js` for this case.

No SAP data or source mapping is included. The complete canonical ledgers currently produce no UNKNOWN; this parity asserts that UNKNOWN stays distinct in the accepted delivery/invoice vocabulary and is never added to payment.
