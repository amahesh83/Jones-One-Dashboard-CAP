# Timing (B9)

These synthetic date pairs follow `tests/test_timing_overview.py::InvoiceTimingTests` in the
reference at `0446c8235969bc92adc828580976dcfe87aaba07`. Expected lags are invoice posting date
minus the caller-supplied unambiguous goods-receipt posting date. Missing dates remain unknown; a
negative lag remains a signed exception. The separate `ambiguous_invoices` count follows the
owner's decision: ambiguous multi-receipt invoices are excluded from lag statistics and counted;
the inputs assert no invoice-to-receipt join.
