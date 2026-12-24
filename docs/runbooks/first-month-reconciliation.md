# First month reconciliation: Invoiced, one closed FY 2025 month, QAS

Evidence template for build plan steps 3.4 and 3.5.
**Real-data certification: NOT COMPLETE.** Nothing has been loaded from SAP.

**Keep the filled copy outside this repository.** It holds real amounts. Only counts and pass or fail
come back here (`AGENTS.md`, build plan 3.5). Every example below is invented.

## Before you start

| Needed | State today |
|---|---|
| A loader from SAP (3.2) and a staged run (3.3) | Not built |
| Real-data handling rules (0.10) | Open |
| Finance names the SAP report each figure is checked against (0.9) | Open |
| Checks on the exact build before anyone sees real data (3.8) | Not run |
| One load that holds **all** companies | See the warning below |

**Warning: batches per company cannot all be live.** Step 3.4 says one batch per company. Today one
published version holds exactly one load (`db/mart.cds`), so publishing company B's load would replace
company A's. Either all companies go into one load, or the publish model changes. Settle this before 3.4.

## 1. Run record

| Item | Value |
|---|---|
| Month checked (calendar month of posting date; QAS uses variant `K4`) | 2025-__ |
| SAP period closed, confirmed by | |
| Source and client | QAS 300 |
| Load id and load time (`jod_raw_Loads`) | |
| Publication version, status and staged time (`jod_mart_Versions`, measure `invoiced`) | |
| Made live at (`jod_mart_Active.changed_at`) | |
| App build (commit) | |
| SAP report, selection and run time | |

## 2. Company coverage

List every in-scope company (decision 18: all company codes). A company with no figures is **not** zero.

| Company (invented) | In the load | Published | SAP shows activity | Result |
|---|---|---|---|---|
| Z001 | Yes | Yes | Yes | Compare in section 3 |
| Z002 | Yes | No rows | No | No activity, confirmed in SAP |
| Z003 | No | No | Yes | **Fail**: missing |

## 3. Totals by company and currency

One row per company, basis (document or local currency) and currency. Never add two currencies, and
never add document to local. PO plus non-PO equals the dashboard total.

| Company | Basis | Currency | SAP total | Dashboard PO | Dashboard non-PO | Dashboard total | Difference | Dashboard lines | Result |
|---|---|---|---|---|---|---|---|---|---|
| Z001 | Local | XXX | 1,200.00 | 1,000.00 | 200.00 | 1,200.00 | 0.00 | 5 | Pass |
| Z001 | Document | YYY | 500.00 | 500.00 | (none) | 500.00 | 0.00 | 2 | Pass |
| Z001 | Document | XXX | 710.00 | 500.00 | 200.00 | 700.00 | -10.00 | 3 | Explained, see D1 |

Where the numbers come from:

- **Dashboard:** Invoiced, the month's first to last day, one company at a time. Note the version shown.
- **Rows and export:** same version and dates. Export refuses more than 500,000 rows as CSV and 5,000 as Excel; narrow by dates.
- **Publish gate:** `jod_mart_ControlTotals` for the version, by company, month, basis and currency. It
  must match the source's own totals **exactly**, amounts and line counts, or the load cannot go live.
- **SAP:** the report Finance names (build plan lists FBL1N, MIR5, ME80FN), limited to FY 2025.

Compare like with like. These are known reasons for a difference (`docs/measures/invoiced.md`):

| The dashboard | So in the SAP report |
|---|---|
| Is net of tax | Remove tax; a vendor line list often shows gross |
| Uses posting date | Select by posting date, not document or entry date |
| Counts only posted invoices | Exclude parked and held |
| Leaves out special G/L, including down payments | Exclude special G/L items |
| Is not cash paid | Include open and cleared items |
| Shifts amounts by currency decimals once | Check zero- and three-decimal currencies |

### Same-version check

| Check | Pass or fail |
|---|---|
| Card total equals the sum of its rows | |
| Export holds the same rows, count and total as the screen | |
| Card, rows and export show the same version number | |

## 4. Excluded and flagged rows

From `jod_core_InvoiceNotes` for the load id: company, kind, reason, count.
**These counts cover the whole load; they have no month.** They describe the month only if the load holds
that month alone. Every row needs a Finance view: acceptable, or a difference to fix.

| Reason recorded by the app | Count | Accepted by Finance? |
|---|---|---|
| Invoice receipts: purchasing document category _ not selected | | |
| Invoice documents: lines for different PO vendors, currencies or dates (left out whole) | | |
| Invoice documents: line without a PO | | |
| Invoice documents: status _ is not posted | | |
| Invoice receipt has no matching header | | |
| Invoice receipt links to a foreign-company header | | |
| Invoice line in another company's local currency | | |
| G/L lines: foreign currency, no local amount available (**known gap**, rule I16) | | |
| G/L lines on PO invoices are not non-PO | | |
| Vendor lines: special G/L indicator _ is not Invoiced | | |
| Vendor lines posted by invoice verification are represented by PO or type B | | |
| Vendor line posting key is not an invoice or credit memo | | |
| Flagged, counted: Type A lines with a tax code but no tax amount; value may be gross | | |

Some problems stop the whole load instead (for example a vendor line without its document header, or one
invoice counted as both PO and non-PO). Then nothing new is published: record the message and fail the run.

## 5. Differences

Proposed tolerance: **0.00**. Finance may set another and write it here with the reason: ______.

| Id | Company, currency | Difference | Cause | Fix or acceptance | Owner | State |
|---|---|---|---|---|---|---|
| D1 | Z001, XXX | -10.00 | Invented: one G/L line with no local amount | Record source of local amount | Finance | Open |

## 6. Sign-off

| Role | Name | Date | Result: pass, pass with accepted differences, or fail |
|---|---|---|---|
| Finance lead (decision 17) | | | |
| Owner, after the demo (decision 18) | | | |

Certification is complete only when both have signed, no difference is Open, and every company in section 2
has a result. Then record in the repository: month, version, companies checked, companies passed, open
differences (count), signed by role. No amounts. Add `reconciled` rows to `docs/field-evidence.md`.
