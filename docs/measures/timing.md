# Timing (B9)

Status: synthetic calculation only; no SAP reconciliation or invoice-to-GR link is established.

## Definition

Invoice lag is invoice posting date minus the caller-supplied unambiguous goods-receipt posting date
in days. The calculation does not infer an invoice-to-receipt join or choose among multiple receipts.
Ambiguous multi-receipt invoices are unscored and reported as a separate count for later review.
Missing dates, including SAP's `00000000`, are unknown, not zero. Negative lags remain signed
exceptions.

The separate overdue predicate is true only when the delivery date is more than the configured
tolerance before today. The shipped setting is `timing-v1` with a three-day tolerance.

## Rules

| # | Rule | Reference |
|---|---|---|
| T1 | Lag is invoice date minus GR date in calendar days; a negative lag stays negative and is an exception. | Reference `datastore/timing.py:192-201`; `tests/test_timing_overview.py::InvoiceTimingTests` |
| T2 | A pair missing either date is UNKNOWN and counted outside the median; it does not become zero days. No measured pairs means `no_data` with a null median. | Reference `backend/timing_overview.py::invoice_timing` |
| T3 | Dates must be valid `YYYY-MM-DD` calendar dates. Date subtraction uses whole UTC calendar days, independent of daylight-saving time. | Synthetic input contract and regressions in `test/timing.test.js` |
| T4 | The median keeps half days for even sample sizes. Negative exception count and both signed extremes are reported. | Reference `backend/timing_overview.py::_median` and `invoice_timing` |
| T5 | More than 1,000,000 invoice rows, including the separately counted ambiguous invoices, is refused. The caller owns the date-pair selection; this calculation invents no GR-to-invoice link. | Reference `backend/timing_overview.py::MAX_PAIRS` and `invoice_timing`; synthetic bounded-count rule; the limit was 100,000 until the first FY2025 run on QAS had 373,185 invoice rows (14 Dec 2026 run), then raised |
| T6 | A delivery is overdue only if `(today - delivery date) > overdue_tolerance_days`; equality is not overdue. Tolerance is a whole number from 0 through 30 and comes from `config/timing-settings.json`. | Reference `datastore/timing.py::TimingSettings`, `is_overdue`; `config/timing-settings.json` |
| T7 | Ambiguous invoices on PO lines with multiple goods receipts are excluded from lag statistics and reported in `ambiguous_invoices`; the caller supplies the count. | Owner decision (2026-12-12); synthetic regression in `test/timing.test.js` |

## Output

Invoice timing returns its own `invoice-timing-v1` result: `status`, measured, unknown and ambiguous
invoice counts, exact median-day text, and negative-exception count and extremes. It has no delivery
amount, currency, or schedule-line fields. Delivery timing remains separate.

## Parity

`parity/timing/` uses made-up date pairs and the expected result from the pinned reference tests at
`0446c8235969bc92adc828580976dcfe87aaba07`. `test/timing.test.js` also covers invalid dates,
`00000000`, leap-day and year-boundary subtraction, exact tolerance boundaries, missing inputs,
negative lags, even medians, ambiguous invoice counts, and the bounded input limit.

## Open points

- How to match multi-GR invoices remains deferred; ambiguous invoices stay unscored and counted until revisited.
- Delivery schedule aggregation and delivery performance remain outside this calculation slice. Their
  source date basis and GR-to-schedule-line mapping require separate evidence and decisions.
- The module is synthetic only and has not been reconciled to SAP.
