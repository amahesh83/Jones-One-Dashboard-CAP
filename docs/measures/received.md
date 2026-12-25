# Received

Status: synthetic calculation only; SAP fields and the measure have not been reconciled.

## Definition

Each included goods receipt event (EKBE `VGABE=1`) is valued at the current PO price: `BPMNG × NETPR ÷ PEINH` in the PO document currency, then converted to the company currency using the PO's own exchange rate and the TCURF factors valid on the PO date. Round each event half up at the respective currency precision. `SHKZG=H` subtracts both amounts. The document and local currency groups stay separate. A missing price, quantity, or price unit is an error; no substitute field or fallback rate is used. A receipt that cannot be valued is **listed** instead (F4, below): never counted, and never silently dropped either.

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
| R8 | Receipt inclusion follows the PO ledger's eligibility decision for the line, never its received/invoiced figures; its STOPs propagate. A line listed `unknown category` is out of Received. `negative net` and `history currency` never drop a receipt: Received values from `NETPR × BPMNG`, never from the line net, and D3 decides per receipt, not per line history | `srv/po-ledger.ts`, `srv/core-received.ts`; D3 |
| R9 | A receipt is LISTed, never valued, in this precedence: blank PO currency (`blank_po_currency`), no usable PO rate (`no_po_rate`), receipt history currency blank or not the company currency (`history_currency_mismatch`). A listed receipt writes a DataNote and a RunProblem record, never a CORE row | `docs/blank-source-values.md` §12 D1-D4 |
| R10 | Identity keys, `SHKZG`, TCURX places, `BPMNG`/`NETPR`/`PEINH` and both dates are checked before classification. A failure there STOPs the whole build: no partial CORE, DataNotes or list | `docs/blank-source-values.md` §12 F7 |

## Listing and the control totals (F4)

The source's Received control totals hold every in-scope receipt event, pre-exclusion: the ones the build counts and the ones it lists. Before the check, each listed receipt is taken back out, counts and amounts separately:

- **DOCUMENT**: one line and the document amount.
- **LOCAL**: one line, and the local amount when the receipt can be valued by the same PO rate/TCURF rule as a counted receipt (a `history_currency_mismatch` receipt whose PO currency, company currency and rate are known). The local leg is never fabricated from `DMBTR`, the company currency or a guessed rate: a receipt that cannot be valued (`blank_po_currency`, `no_po_rate`) is subtracted by count only, and its money residual stays in the group.
- **Blank PO currency**: no currency group exists on either side, so a count-only `UNVALUED`/`XXX` marker is put on both sides. It carries no amount and keeps the company/month present for the publish guard.
- A group is removed only when it ends with no lines and no money. A listed receipt with no source group, or one that over-subtracts it, refuses the stage by name; this is never a silently failed version.

A money residual after subtraction fails the stage (`Control totals differ: ...`) and the last published version stays live. The marker is exchanged on both sides, so a company/month whose receipts are all listed is still present and can publish.

### Pre-exclusion control contract (handover P1)

The control is read pre-exclusion from one kept load (its client, source and snapshot), after selecting exactly the categories the app builds with (default `BSTYP='F'`, `PO`; never a blanket all-category filter) and at `VGABE='1'`. Every PO line stays in, whatever its `EXCL_REASON`. Only then is it re-aggregated at company, posting month, basis and currency: `CATEGORY` is never an extra published key. A receipt with a blank document currency has no currency group and is exchanged as a count-only `UNVALUED`/`XXX` marker with no amount.

Where the LOCAL excluded contribution can be valued by the same PO rate/TCURF rule as a counted receipt (`history_currency_mismatch`), it is taken out on the LOCAL basis together with its line. Where it cannot (`blank_po_currency`, `no_po_rate`), LOCAL is taken out by count only (one line), never valued from `DMBTR`, the company currency or a guessed rate. A nonzero LOCAL money residual from an unvalued receipt is a counted-money failure, not a LIST failure: the stage holds and the last-good version stays live.

Rows with no usable company, period or currency are structural stops or orphans, not listed receipts: they are counted separately and never folded into the control groups.

### Post-exclusion pitfall: double subtraction

If the control relation is already post-exclusion (the listed receipts are already gone), subtracting them again double-subtracts. The reconciliation must refuse that by name (`over-subtracts source group ...`), never pass silently and never drop the group. A group absent from the source refuses too and is never treated as zero; a group present with zero is kept and distinguished from an absent one. Each listed receipt is taken out exactly once: a repeated listed record cannot increase the reconciled counts -- it is refused when the group has no line left, and otherwise leaves a mismatch that fails the stage, never a pass. A repeated source or actual control group is refused before any map can collapse it, never silently deduplicated.

## Data-quality closures (F4)

| Item | Closed as |
|---|---|
| DQ-1 | Blank PO currency no longer STOPs: the receipt is listed `blank_po_currency` (not `no_po_rate`, which would hide the cause), with a DataNote and the UNVALUED marker |
| DQ-3 | One rule per receipt: `EKBE-HSWAE` blank or different from the company currency lists that receipt `history_currency_mismatch`. A bad `VGABE=2` invoice currency no longer drops a good `VGABE=1` receipt |
| DQ-5 | No usable rate lists the receipt `no_po_rate`; it no longer throws |
| DQ-14 | Received reconciles its counted rows plus its listed receipts against the pre-exclusion totals (above), per company, period, basis and currency |

## Boundary

F7 keeps the STOPs: malformed values (currency, date, amount), blank amounts, ambiguous TCURF rates and orphans inside one year still refuse the build (R10). Blank PO or posting dates are still a STOP in Received and are deferred: DQ-7 becomes `blank_mandatory_date` in F7, not here.

## Group currency EUR

- Each receipt is converted at its own posting date (`eur_date_source` `receipt`).
- A company with books in EUR keeps its books amount; for the others the document currency amount is converted. A
  reversal (`SHKZG=H`) has the rate of its own date.
- The date filter is the posting date, as in company currency, so EUR moves no line.
- `totalsEur` gives one figure for each published company and one over the chosen companies (`company_code` empty), for
  the posting dates asked for, with its state, what could not be converted and the rates used. A figure with a receipt
  without a rate is `incomplete` or `none`, never a total. A published company with no receipt in those dates shows
  0.00; dates outside the published ones give no figure (`wrong-period`).
- `LinesEur` and its export hold one row for each receipt at the administrator's rate type; they are the lines under
  those figures. A screen does not add them up.
- A receipt that needs no rate (both amounts zero) shows 0.00 with status `no_rate_needed`.
- A line without a rate has no EUR amount. A failed EUR check holds back EUR for that rate type only.
- A load without rates gives no EUR figure.

## Parity

Synthetic events and expected values are in `parity/received/`. They include document rounding before foreign conversion, indirect rates with non-unit factors, same-currency lines carrying an unused rate, zero BPMNG, and a credit rounded to zero. Expected event strings follow the reference collector's `unsigned_zero` normalization. The calculation is a pure event valuation; inclusion/category/date filtering and SAP field extraction belong to the later load/wiring step. Reference tests: `tests/test_po_line_publish.py` (goods receipt valuation, zero handling, and rate cases), `tests/test_money_publish_guard.py` (currency rounding).

Independent benchmark SQL (owner-run, read-only, NOT APPLIED): [received-benchmark.sql](../runbooks/received-benchmark.sql).
