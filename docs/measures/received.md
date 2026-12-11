# Received

Status: synthetic calculation only; SAP fields and the measure have not been reconciled.

## Definition

Each included goods receipt event (EKBE `VGABE=1`) is valued at the current PO price: `BPMNG × NETPR ÷ PEINH` in the PO document currency, then converted to the company currency using the PO's own exchange rate and the TCURF factors valid on the PO date. Round each event half up at the respective currency precision. `SHKZG=H` subtracts both amounts. The document and local currency groups stay separate. A missing price, quantity, price unit, or required exchange-rate input is an error; no substitute field or fallback rate is used.

## Rules

| # | Rule | Reference |
|---|---|---|
| R1 | Value an individual receipt event as `BPMNG × NETPR ÷ PEINH`; never use `MENGE`, `NETWR`, `WRBTR`, or `DMBTR` as a fallback | Reference `backend/po_line_publish.py:120-128, 375-417`; `datastore/migrations/0068-a39-received-valuation.sql:7-13` |
| R2 | `BPMNG` and `PEINH` are quantities and receive no currency scaling; `NETPR` is in external PO currency units (TCURX shift happens before this pure calculation) | Reference `docs/metric-definitions.md:539-542`; `backend/po_line_publish.py:288-295` |
| R3 | Round each event half up to document-currency decimals before conversion | Reference `backend/po_line_publish.py:120-128, 394-410`; `tests/test_po_line_publish.py:243-252` |
| R4 | Local value uses the PO's own `WKURS` and rate-type-M TCURF factors for the PO date: positive/direct rate multiplies by TFACT/FFACT; negative/indirect rate divides by its absolute value and FFACT, then multiplies by TFACT | Reference `backend/po_line_publish.py:88-105, 112-118`; `tests/test_po_line_publish.py:333-350` |
| R5 | Round local value half up to company-currency decimals. If PO and company currencies are equal, local value is document value; an unused PO rate on a same-currency line is ignored | Reference `backend/po_line_publish.py:314-319, 408-410`; `tests/test_money_publish_guard.py:139-168` |
| R6 | `SHKZG=S` adds and `SHKZG=H` subtracts both currency values | Reference `backend/po_line_publish.py:426-433, 486-501`; `docs/metric-definitions.md:543-545` |
| R7 | Missing or invalid quantity, price, positive price unit, rate, or positive factors refuses valuation; zero quantity is still zero and does not trigger a fallback | Reference `backend/po_line_publish.py:375-417`; `tests/test_po_line_publish.py:243-271` |

## Parity

Synthetic events and expected values are in `parity/received/`. They include document rounding before foreign conversion, indirect rates with non-unit factors, same-currency lines carrying an unused rate, zero BPMNG, and a credit rounded to zero. Expected event strings follow the reference collector's `unsigned_zero` normalization. The calculation is a pure event valuation; inclusion/category/date filtering and SAP field extraction belong to the later load/wiring step. Reference tests: `tests/test_po_line_publish.py` (goods receipt valuation, zero handling, and rate cases), `tests/test_money_publish_guard.py` (currency rounding).
