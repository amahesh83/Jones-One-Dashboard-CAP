# Commitment ageing

Status: **synthetic calculation and publication; source mapping is partially owner-confirmed; not reconciled to SAP.**

## Definition

Age each positive open PO commitment line by whole calendar days from its PO document date to the configured workspace business date. Group signed open commitment by document/local basis, company, currency, category and bucket. The 730-day look-back counts older and future-dated open lines separately; it never silently drops them. The complete sorted line list is returned and published.

## Tooltip

"Open PO commitment by days since the PO document date, as of the workspace business date. Returns are negative. Lines outside the 730-day look-back are counted separately. Document and local currencies stay separate."

## Source fields

| Field | Source | Use |
|---|---|---|
| `document_date`, `company_code`, `document_key`, `line_key`, `document_category`, `item_state`, `return_item` | Canonical PO line ledger v2 | Date basis, scope, grouping, and line identity |
| `net_*`, `received_*`, `invoiced_*`, `delivery_completed`, `final_invoice`, `invoice_expected` | Canonical PO line ledger v2 | Reuse 4.4 open-commitment decision table |
| `business_date`, `time_zone` | Workspace configuration | As-of date in the configured business zone; never the host clock |
| Bucket and look-back | `config/commitment-ageing.json` | Bounds: 0–30, 31–60, 61–90, 91+; 730 days |

## Rules

| # | Rule | Reference |
|---|---|---|
| A1 | Reuse the 4.4 open commitment rule per line: closed/deleted lines are zero; completed delivery uses received less invoiced, otherwise net less invoiced; floor per currency basis then negate returns. | `srv/measures/openCommitment.ts`; pinned reference `datastore/committed.py`, `datastore/ageing.py` |
| A2 | Age is the UTC calendar-day difference between canonical `YYYY-MM-DD` PO date and configured workspace business date. The workspace time zone and date are required; host clock is never read. | Pinned reference `tests/test_ageing.py`; workspace configuration contract |
| A3 | Bounds are inclusive: 0–30, 31–60, 61–90, 91+. The fixed 730-day window excludes negative ages and ages over 730, and reports both as outside-window lines. | Pinned reference `config/ageing-settings.json`; `datastore/ageing.py` |
| A4 | A line is open when either basis has a positive unsigned open value. Every in-window open line counts once in `included_lines` and adds both its signed basis amounts (zero included) to the matching DOCUMENT and LOCAL groups, so for in-window lines (the build compares only when no open line is outside the look-back window) the bucket sums equal the source's open commitment per company, basis and currency. Aggregate every in-window line and retain the complete sorted drill-through line list without a row cap. Never sum currencies or bases. | Pinned reference `datastore/ageing.py`; `backend/ageing_overview.py`; issue #58 source-open check (`srv/core-commitment-ageing.ts`, `srv/measures/openCommitment.ts`) |

## Sign and currency basis

Open commitment follows 4.4's per-line floor and then return sign. Document and local basis use their own exact currency precision and remain separate; no conversion or cross-currency total is calculated.

## Group currency EUR

- What each line still has open is converted at the rate of the business date of the report, whatever the order date.
  A company with books in EUR keeps its books amount; another company converts the open document currency amount,
  which has its own floor at zero.
- `GroupsEur` gives the age bands by company and category at the administrator's rate type, with the lines that have no
  rate counted; `LinesEur` gives the same lines one by one, for one company. Both have an export.
- The lines and the age bands of a company are those of the company currency figures. A failed EUR check holds back EUR
  for that rate type only. A load without rates gives no EUR figure.
- In `summary`, a published company with no line in the age bands shows zero, not nothing: 0.00 in EUR, and in
  company currency zero in its own currency (basis `LOCAL`).

## One answer for the Home page

`summary` gives the age bands of the chosen companies the reader may see: per company, basis, currency and band, and
summed over those companies, always within one currency. It names the key date and, for each company, the lines in the
report and the lines left out by its look-back window, so that a total can say what it covers. In EUR the same sums come
with what could not be converted and the rates used.

## Parity

`parity/commitment-ageing/` reuses only the synthetic 4.4 ledger and controls. The expected default groups mirror pinned reference `open_ageing`; line samples assert negative return values and preserve document/local currency identity. Tests cover every bucket edge, old/future out-of-window counts, and an uncapped line list that leaves aggregates complete. Synthetic publication preserves per-company coverage and the complete sorted line list (Coverage keeps `lines_truncated` as always false for the published contract); the line list is read or exported one company at a time. A version built before the line cap was removed can still say `lines_truncated` for a company; no line export is made for it, because the file would hold only the first 5,000 lines. No SAP data or reconciliation is included.

## Reconciliation test

Validate the complete canonical ledger and all 4.4 net/progress controls before scope or age filtering. Check aggregate line count and exact amount by basis, company, currency, category and bucket. Validate included plus outside-window line counts against the selected open-line population. No SAP reconciliation has been run.

## Open points

- Confirm workspace time zone matches the SAP system time zone before real-data certification.
- Verify source mapping and reconcile against an owner-run bounded SAP result before enabling real data.
