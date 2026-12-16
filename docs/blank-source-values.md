# Bad, blank and missing SAP source values: findings and fix spec

Written 16 Dec 2026 by Claude (Opus 5.5) at `main` c700c27, for the OpenCode handover. Analysis only: no code is
changed by this document. Old repo references are to `amahesh83/Jones-Procurement-Dashboard` at `0446c82`.

## 1. Why this exists

The first full FY2025 run and its two rebuilds stopped on one blank field at a time: a currency missing from TCURX
(EUR, PR 209), then 3 POs with a blank `EKKO-WAERS` (PR 221). Each fix was a one-off patch in one file. The same
rule is copied in about a dozen places, so the next blank (a vendor, a date, a document currency) will stop another
measure the same way. The 2012-2026 history load will hold more of these than FY2025 did.

The aim is one rule for every blank, applied the same way in every build, so that:

- a blank never stops a whole run unless the data is structurally broken;
- a blank never becomes a zero, a guess, or a silent drop;
- every row left out is counted, named and reconciled, so control totals still balance.

## 2. What the old repo already decided (port these, do not reinvent)

| Old repo rule | Where (old repo @0446c82) | Status in this repo |
|---|---|---|
| Two outcomes per bad value: **skip with a counted reason** or **refuse the run**. Skips are counted per company and reason, with a plain fix hint for each reason | `backend/po_line_publish.py:178-208` (`skip`), `:243-288` (refusals) | Partly ported: `LedgerNotes` and `InvoiceNotes` (`db/core.cds:22-38`). Received, Paid, DPC and Timing have no notes table |
| Private per-row diagnostics (document, item, table, values) kept outside Git, counts only in output | `backend/run_diagnostics.py`, `po_line_publish.py:190-208` | Not ported. Offender lists exist only in some error messages (PR 209, PR 221) |
| Fail closed on currency: no fallback rate 1.0, no identity conversion, no backfill of a missing rate or date, no cross-currency total | `docs/adr/0028-reporting-currency-policy.md` item 4 | Followed, but by refusing the whole build instead of listing the row |
| A blank supplier is **Unclassified**, kept in the total with its own reason (`no_supplier_number`), never assumed | `backend/supplier_spend.py:34-37, 241-244` | Ported: `srv/measures/supplier-classes.ts:44-45` |
| `00000000` is SAP's blank date, not a date | `backend/paid_rules.py:137`, `first_run_command.py:1747`, `dpc_rules.py:277` | Ported in Paid and Received; **not** in the PO ledger (`srv/po-ledger.ts:13`) |
| Deletion indicator: owner confirmed blank, L and S only; anything else refuses | `po_line_publish.py:238-250` | Ported (`srv/po-ledger.ts:121`) |
| A receipt with no PO header: owner chooses count against PO, refuse with reason, or report apart | `docs/open-questions.md:66-81` | Still open (9,242 YA/DIDPC lines, project memory "Open Finance Q") |
| A currency missing from TCURX has 2 decimals (SAP standard) | throughout | Now in most builds, copied ~11 times (see DQ-4) |

## 3. The rule: four outcomes, chosen per field

First **normalise** every SAP blank to `null` in one helper. SAP blanks are: `null`, `''`, all spaces, `'00000000'`
for dates (DATS), and all zeros for numeric internal keys such as the WBS key `PS_PSP_PNR`. Then each field gets one
outcome:

| Outcome | When | What the build does | Example |
|---|---|---|---|
| **STOP** | A structural key or configuration is missing, or a value is outside an owner-confirmed set | Refuse the build, name up to 20 offenders (company, table, field, document) | `MANDT`, `BUKRS`, document keys, company with no `T001-WAERS`, `LOEKZ` not blank/L/S, `SHKZG` not S/H |
| **LIST** | The row is real but cannot be valued without guessing | Leave the row out of the measure, count it per load, measure, company and reason, and include it in the control equation | Blank PO or document currency, no exchange rate, blank mandatory date |
| **BUCKET** | The row can be valued but an attribute used for grouping is blank | Keep it in the total, under an explicit "Not set" or "Unclassified" group | Blank vendor, blank supplier class, blank cost centre or WBS |
| **SAP DEFAULT** | SAP itself defines what blank means | Apply SAP's meaning, documented with its source | Currency not in TCURX = 2 decimals; `LOEKZ` blank = active; `AUGDT 00000000` = not cleared; WBS key `00000000` = no WBS |

Never allowed (ADR 0028 carried over): company currency as a stand-in for a blank document currency, rate 1.0,
today's date for a blank date, `0` for a blank amount, or a silent `continue`.

## 4. Findings

Evidence levels: **VERIFIED** (seen in QAS data or a run log), **CODE** (read in the code, data not yet seen),
**HYPOTHESIS** (plausible in SAP, needs the count query in section 6).

| ID | Field and scenario | Evidence | Current behaviour (file:line at c700c27) | Fix (outcome) |
|---|---|---|---|---|
| DQ-1 | Blank PO currency `EKKO-WAERS` | VERIFIED: 4 POs on QAS FY2025, type ZB, category F, IE01 and IE02 (run 80652fba) | PO ledger lists them as `no PO rate` (`srv/po-ledger.ts:112-118`, PR 221). **Received still throws** `Received company or PO currency is missing` (`srv/core-received.ts:88-90`) if any of them has a goods receipt | LIST with its own reason `blank PO currency` (not `no PO rate`, which hides the cause). Received uses the same rule (see DQ-14) |
| DQ-2 | Blank document currency on FI vendor lines (`BSIK/BSAK-WAERS`), invoice headers, DPC segments | CODE. Not hit in FY2025 (Invoiced published); likely in older years | Paid throws (`srv/core-paid.ts:121-123`); Invoiced throws `Invalid invoice currency` (`srv/invoiced.ts:196-198`); DPC throws (`srv/core-dpc.ts:67-69`) | LIST with reason `blank document currency`. Do not fill from the company currency. Owner/Finance option for later: count on the LOCAL basis only, because `DMBTR` is always in company currency |
| DQ-3 | Blank or different local currency on PO history (`EKBE-HSWAE`) | CODE | Ledger lists the **whole line** as `history currency` (`srv/po-ledger.ts:164`). Received **throws** on blank (`srv/core-received.ts:91`) and **skips only that event** on a mismatch (`:93`). Two rules for one fact | One rule: the ledger's. Received reads the ledger's exclusion list (DQ-14) |
| DQ-4 | Currency not in TCURX, or junk TCURX keys | VERIFIED: EUR has no TCURX row; QAS has keys 11-14 with 11-14 places (PRs 180, 197, 209) | Fixed piecemeal. The "missing = 2, check only on lookup" rule is copied in `po-ledger.ts:73-78`, `core-received.ts:24-33`, `core-dpc.ts:58-66`, `core-paid.ts:75-78`, `core-committed.ts:37-41`, `core-commitment-ageing.ts:76-84`, `core-open-commitment.ts:33-36, 77-91`, `core-lifecycle.ts:26-36`, `invoiced.ts:154`; `srv/publish.ts:199` and `core-payables-ageing.ts` take a raw TCURX map with no default | SAP DEFAULT, in **one** helper used by every build. Check the Payables ageing caller passes the defaulted map (else EUR fails there as it did in Paid) |
| DQ-5 | No exchange rate (`EKKO-WKURS` blank or 0, or no TCURF type M row valid on the PO date) | CODE | Ledger LISTS `no PO rate` (`po-ledger.ts:127-138`). Received **throws** (`core-received.ts:112`) | LIST in both, same reason |
| DQ-6 | Blank PO vendor `EKKO-LIFNR` (stock transport orders carry a supplying plant `RESWK` instead) | HYPOTHESIS for QAS; normal SAP behaviour for STOs | Ledger stores `''` (`po-ledger.ts:192`); PO counts **throws** `Invalid ordered PO vendor` (`srv/measures/po-counts.ts:146-148`) | BUCKET as `No supplier` (shown "No supplier (internal transfer or blank)"), same idea as Unclassified in supplier classes |
| DQ-7 | Blank or `00000000` dates | CODE | PO ledger `iso()` has no check (`po-ledger.ts:13`), and the FY cohort filter `BEDAT startsWith(year)` (`:91`) **silently drops** a PO with a blank PO date. Received throws (`core-received.ts:8-15`); Paid throws on a blank posting date (`core-paid.ts:146-172`); DPC throws (`srv/measures/downPaymentChains.ts:60-62`) | One `sapDate()` helper returning `null`. Mandatory dates (`BEDAT`, `BUDAT`) blank: LIST `blank mandatory date` and count them in the cohort. Optional dates (`AUGDT`, `EINDT`, `ZFBDT`): `null` means "not set", SAP DEFAULT |
| DQ-8 | Blank payment document type `BKPF-BLART` | CODE | Paid skips it silently (`core-paid.ts:157`, not in `PAYMENT_TYPES`) | Keep the skip, but count it as a note `no document type` so the Paid control can explain it |
| DQ-9 | Blank amount text (`WRBTR`, `DMBTR`, `WMWST`, `MWSTS`, `NETWR`, `NETPR`) | CODE | `parseDecimal('')` throws `Amount must be finite plain decimal text` (`srv/measures/decimal.ts:30-31`), stopping the build. Only `null` tax is defaulted (`core-invoiced.ts:118-119`) | SAP stores amounts as numbers, so a blank amount means the extract dropped it: STOP, but name table, field and count. Do not treat `''` as 0 |
| DQ-10 | Blank account assignment (cost centre, WBS, G/L) | CODE: already correct | Allocation treats blank and all-zero keys as "not set" (`srv/core-allocation.ts:240-241`) | No change; move the helper into the shared module |
| DQ-11 | Blank supplier on invoices | CODE: already correct | `UNCLASSIFIED` (`srv/measures/supplier-classes.ts:44-45`) | No change |
| DQ-12 | Company missing from T001 or with blank `T001-WAERS` | CODE | Stops in several builds; ledger names offenders (PR 209) | Keep STOP (it is configuration). Every build names the company codes, as the ledger does |
| DQ-13 | Unknown indicator values (`BSTYP`, `LOEKZ`, `SHKZG`) | CODE | `LOEKZ` and `SHKZG` stop; unknown `BSTYP` is listed | Keep. A blank `SHKZG` is a broken extract, not a business case |
| DQ-14 | Listed rows are not in the control equation, and each measure decides alone | VERIFIED symptom: Received differs from its control in 49 groups, app always 1-17 lines **more** (rebuild 2) | Received builds its own rows from RAW and never sees the ledger's exclusions; Received, Paid, DPC and Timing write no notes | One exclusion decision per PO line, made by the ledger and read by every PO measure. Controls check `source = included + listed` per company, period, basis and currency. Depends on the open owner decision on Received (memory: "follow the control", recommended) |
| DQ-15 | Blank display names (`LFA1-NAME1`, `T001-BUTXT`) | HYPOTHESIS | Not checked here (`srv/scope.ts:32` maps `BUTXT` as is) | Show the code when the name is blank, never an empty label |

## 5. Implementation plan for OpenCode

> **Superseded by section 11** (after Codex's review, 16 Dec). Kept for the file lists.

Order matters: S1 and S2 first, then the measure slices in any order. One PR per slice. Each PR states which DQ IDs
it closes.

| Slice | Content | Closes | Files (main ones) |
|---|---|---|---|
| S1 | New `srv/source-values.ts`: `sapBlank(value)`, `sapDate(value)` (returns `YYYY-MM-DD` or `null`; throws only on a non-blank invalid date), `currencyCode(value)` (`null` when blank, throws when present but not 3 capitals), `currencyPlaces(currency, tcurxRows)` (missing = 2, checked only on lookup, 0-6). Replace every copy listed in DQ-4 and DQ-10. Behaviour must not change except where a later slice says so | DQ-4, DQ-10 | `srv/source-values.ts`, the files in DQ-4 |
| S2 | New `jod.core.DataNotes` (`load_id`, `measure`, `company_code`, `table`, `field`, `reason`, `outcome` LIST or BUCKET, `items`, plus `amount_document`, `currency_document` when known). Register it in `load/rebuild.ts` (its test guards every `jod.core` table). Keep `LedgerNotes` and `InvoiceNotes` until the screens move | groundwork for all | `db/core.cds`, `load/rebuild.ts`, a small writer |
| S3 | PO ledger: own reason for blank currency; `sapDate` for `BEDAT`; cohort counts blank-date POs as listed; blank `LIFNR` bucket | DQ-1 (ledger), DQ-6, DQ-7 (ledger) | `srv/po-ledger.ts`, `srv/measures/po-counts.ts`, `docs/po-ledger.md` |
| S4 | Received reads `poLedger(db, load_id)` exclusions and stops valuing on its own (no throws for DQ-1/3/5). Note: test load ids are not UUIDs and the ledger refuses them (`po-ledger.ts:62`); the test fixtures need UUID load ids | DQ-1, DQ-3, DQ-5, DQ-14 (Received) | `srv/core-received.ts`, `test/received*.test.js`, `docs/measures/received.md` |
| S5 | Paid, Invoiced, DPC: blank document currency LISTED; blank posting date LISTED; blank `BLART` counted | DQ-2, DQ-7, DQ-8 | `srv/core-paid.ts`, `srv/core-invoiced.ts`, `srv/invoiced.ts`, `srv/core-dpc.ts`, `srv/measures/downPaymentChains.ts` |
| S6 | Blank amount text: named STOP message (table, field, count) | DQ-9 | `srv/measures/decimal.ts` callers |
| S7 | Control totals include listed rows (per measure, as each control view allows) | DQ-14 | `srv/*-publish.ts`, `load/controls.ts` |
| S8 | Data quality board (build step 7.3) shows DataNotes per run and measure | surfacing | screens (OpenCode owns them) |

**Tests (every slice).** Add one synthetic "blank-field pack" to the fixtures: a PO with blank `WAERS`, a PO with
blank `LIFNR`, a PO with `BEDAT = '00000000'`, an EKBE row with blank `HSWAE`, a vendor line with blank `WAERS`, a
payment with blank `BLART`, an amount of `''`, and a currency missing from TCURX. One table-driven test runs every
build over the pack and asserts, per row, the expected outcome (STOP with named offender, LIST with reason and
count, BUCKET, or SAP DEFAULT). A test must fail if a row disappears without a note. Synthetic data only.

## 6. Counts to run on QAS (owner or the next SAP session; counts only, nothing stored)

Run against the kept pilot copy `JOD_PILOT` in DBX, one at a time (DBX gotchas: short queries, use the Ace
`setValue` recipe for anything with quotes). These turn the HYPOTHESIS rows into facts.

```sql
SELECT BSART, COUNT(*) FROM JOD_PILOT.EKKO WHERE WAERS IS NULL OR LENGTH(TRIM(WAERS)) = 0 GROUP BY BSART;
SELECT BSART, COUNT(*) FROM JOD_PILOT.EKKO WHERE LIFNR IS NULL OR LENGTH(TRIM(LIFNR)) = 0 GROUP BY BSART;
SELECT COUNT(*) FROM JOD_PILOT.EKKO WHERE BEDAT IS NULL OR BEDAT = '00000000' OR LENGTH(TRIM(BEDAT)) = 0;
SELECT COUNT(*) FROM JOD_PILOT.EKBE WHERE HSWAE IS NULL OR LENGTH(TRIM(HSWAE)) = 0;
SELECT COUNT(*) FROM JOD_PILOT.BSAK WHERE WAERS IS NULL OR LENGTH(TRIM(WAERS)) = 0;
SELECT COUNT(*) FROM JOD_PILOT.BSIK WHERE WAERS IS NULL OR LENGTH(TRIM(WAERS)) = 0;
SELECT COUNT(*) FROM JOD_PILOT.EKKO WHERE WAERS <> 'EUR' AND (WKURS IS NULL OR WKURS = 0);
```

If DQ-1's 4 ZB POs have goods receipts, Received will stop on the next rebuild before S4 lands:
`SELECT COUNT(*) FROM JOD_PILOT.EKBE b JOIN JOD_PILOT.EKKO k ON k.EBELN = b.EBELN AND k.MANDT = b.MANDT WHERE b.VGABE = '1' AND LENGTH(TRIM(k.WAERS)) = 0;`

## 7. Owner and Finance decisions (do not block S1-S6)

> **Superseded by section 11.3.**

| # | Question | Recommendation |
|---|---|---|
| D1 | Blank document currency on an FI line: leave the line out entirely, or count it on the LOCAL basis only? | Leave out and list it now; revisit when counts from section 6 are known |
| D2 | Should a measure still publish when listed rows exceed a share of the company's lines or value? | Publish with a visible "Partial" line and the count; set a hard stop only after the 2012-2026 counts are seen |
| D3 | Received follows the control (whole line out when the ledger lists it) | Already asked 16 Dec 09:50; recommended yes. S4 assumes yes |
| D4 | The 4 blank-currency ZB POs: are they valid business documents (fix in SAP) or test artefacts in QAS? | Ask the MM owner; the app lists them either way |

## 8. Constraints for whoever builds this

Synthetic data only in Git and tests; no SAP, BTP or credentials. Never weaken a test or a check: every STOP that
becomes a LIST must gain a test that the row is counted. One PR per slice, merge commit, independent review.
Screens are OpenCode's own lane; S8 follows the V2 design.

## 9. Beyond blanks: the other data problems a build will meet

Section 4 covers blanks. These are the other families seen in FY2025 or likely over 2012-2026. Most already have a
check in the code; the problem is that the check stops the whole run with a technical sentence and no record.

| ID | Family | Example | Today | Recommendation |
|---|---|---|---|---|
| DQ-16 | Malformed value (present but wrong shape) | Currency `eu`, date `20250230`, amount `1,2` | STOP, message without the record | STOP, but name table, field, document and value (section 10) |
| DQ-17 | Unknown code not in config | New `BSART`, `BLART`, posting key, special G/L indicator, new company code | Mixed: some listed, some silently skipped (`BLART`), some STOP | LIST with reason `unknown code`, show the code; a new company code stops until it is added to T001/scope |
| DQ-18 | Orphan (child with no parent) | PO item with no header; receipt with no PO (9,242 YA/DIDPC lines); vendor line with no BKPF; RBCO with no RBKP | STOP (`PO ledger item has no header`, `Vendor line without an accounting document header`) | Orphans caused by the load window (parent in an earlier year) LIST; orphans inside one document year STOP as a broken load. DIDPC waits for the Finance decision already open |
| DQ-19 | Duplicate | Same key loaded twice (overlapping slices); item both in BSIK and BSAK (cleared while the load ran); `Duplicate Paid row key` | STOP | Loader: dedupe at RAW with a counted trim (already partly there). Open-and-cleared: keep the cleared copy, count it. A duplicate business key after that still STOPs with both records named |
| DQ-20 | Negative or zero where not expected | Negative net on a non-return line; price unit 0; quantity 0 | Negative net LISTED; price unit 0 STOPs | Keep LIST; price unit 0 becomes LIST `invalid price unit` |
| DQ-21 | Rates | Two TCURF rows valid on the same day; rate in the wrong direction | STOP (`ambiguous TCURF factors`) | Keep STOP (configuration), name currency pair and date |
| DQ-22 | Dates outside the calendar | Posting date in a special period (13-16), in the future, clearing before posting, reversal before payment | STOP | Special periods: map by `MONAT`, not by date. Future date: LIST. Clearing before posting: LIST with both dates |
| DQ-23 | Reversal without its original | Reversal in 2025 of a 2024 payment not loaded | Not handled explicitly | LIST `original outside load window` until history covers it |
| DQ-24 | Changed during the load | A PO changed between two slices | Not detected | Delta design (CDHDR) covers it; count documents changed after the extract start |
| DQ-25 | Control mismatch | App and SAP differ in lines or totals for a group | Measure not published, groups named (PR 192) | Keep. Show which side has more, and the first 20 documents that differ |

**Is the list complete?** No list can be. The rule in section 3 is what makes it safe: any new case falls into STOP,
LIST, BUCKET or SAP DEFAULT, and a test makes sure no row disappears without a note. Expect new cases when the
2012-2026 history is loaded; add each as a DQ row and a fixture.

## 10. Failure messages on Data Feeds and the run log

### What exists today

| Where | What it holds | Gap |
|---|---|---|
| `jod.load.Runs.problem`, `RunMeasures.problem` (`db/load-log.cds`) | One technical sentence, cut at 500 characters (`load/run-now.ts:390` stores `error.message`) | No plain English, no fix, no record, no count |
| `LoadLog`, `LoadProgress` | Per table and slice: rows, seconds, memory | Good; keep |
| Cloud Logging JSON events (`load/events.ts`) | `run.end` with counts and a 300-character problem | Not reachable by an admin from the app |
| `LedgerNotes`, `InvoiceNotes` | Counts per company and reason | Not shown on Data Feeds |

### What the old repo did (port it)

- `backend/run_diagnostics.py`: every exclusion or refusal written as one JSON line with `kind`, `plain` (what
  happened), `fix` (what to do), and table, company, document, item and values. A plain summary printed counts per kind.
- Each exclusion reason had its own fix sentence (`backend/po_line_publish.py:190-197`).
- The full log, with document numbers, stayed on the owner's machine outside Git; the console and pasted text got
  only value-free lines (`docs/operations/dev-bootstrap-troubleshooting.md`, the `Hide-BusinessValues` rule).

### Proposed design

1. **One problem catalogue**, `srv/run-problems.ts`: a code per problem (`blank_po_currency`, `orphan_item`,
   `control_mismatch`, ...) with a plain-English sentence, who fixes it (SAP data, configuration, the app), and the fix.
   Builds throw `RunProblem(code, records)` instead of `new Error(text)`. A test fails if a build file throws a bare
   `Error` for a data problem, and every code has a fix sentence.
2. **Record details stored**, new `jod.load.RunProblems`: `run_id`, `measure`, `step` (load, build, stage, publish),
   `code`, `outcome` (STOP, LIST, BUCKET), `company_code`, `table`, `field`, `document`, `item`, `value`, `count`.
   Up to 1,000 records per code per run, plus the true total. These live in HANA next to the data they describe.
3. **Data Feeds shows, per failed or partial measure**: the plain sentence, the fix, the count, and the first 20
   records (company, PO or document number, item, field, value). Example, with made-up numbers:
   > Purchase orders: 3 POs have no currency, so they cannot be valued. They are left out of the PO measures and
   > listed below. **To fix:** open each PO in SAP (ME23N), set the currency, or confirm it is a test PO.
   > IE01 4500000001 item 10 · IE01 4500000002 item 10 · IE02 4500000003 item 10
4. **Download run log**: one file per run, built on demand from `Runs`, `RunMeasures`, `LoadLog`, `LoadProgress`,
   `RunProblems` and the notes tables. CSV (opens in Excel) with a section per table, or a zip of CSVs. Admin and
   technical roles only, each download written to the audit log, kept as long as the run is kept.
5. **Value-free outside the app**: Cloud Logging events and `Runs.problem` carry the code, counts and companies only,
   never document numbers or amounts (same rule as the old repo's console echo).

Slices to add to section 5: **S9** catalogue + `RunProblem` + `RunProblems` table + tests (server); **S10** Data
Feeds panel and the download (screen, OpenCode's lane). S9 should land before S3-S7 so each slice uses it.

## 11. After Codex's review (16 Dec): what changed, and the final plan

Codex approved the four outcomes and asked for four changes. Claude agrees with all four; the reasons and the
one nuance are below. **Where this section differs from sections 3-7 and 10, this section wins.**

### 11.1 Codex's points and Claude's position

| # | Codex | Claude | Change to the plan |
|---|---|---|---|
| 1 | Ship exclusions and reconciliation together. Reconcile counts and amounts separately; if the money cannot be reconciled, hold the new result and keep the last-good figure live. A PO with no date is "period unknown", never forced into FY2025 | **Agree.** Listing a row explains a line count, not an amount. Holding is already how a not-published measure behaves (last-good stays live); it needs a test per measure. Nuance: a row with no currency has no currency group on either side, so the control must report it as its own "unvalued" line (count only) rather than pretend it balances | No measure slice ships a LIST without its reconciliation in the same PR. Section 3's "include it in the control equation" means counts; amounts are reconciled per currency and unvalued rows are reported as count-only. Blank mandatory date = `period unknown` bucket, outside every period total |
| 2 | Don't approve D3 just to make Received match. Compare exact receipt keys first; then decide whether a bad PO line drops all its receipts. Reuse the eligibility decision, not the ledger's valuation | **Agree.** The D3 cause in project notes was always labelled a hypothesis. Section 4 DQ-14 and S4 overstated it | Received starts with a diagnosis step (key-level diff of a few of the 49 groups), then D3, then the build change. Received reuses the ledger's **eligibility** (which lines are in), keeps its own valuation |
| 3 | Defaults field by field: all-zeros is blank only for named fields; a real zero amount stays zero. TCURX two-decimal default only when the currency is valid and the TCURX extract is known complete | **Agree.** Section 3's wording was too broad | Blank-normalising list is explicit: all-zero = blank only for `PS_PSP_PNR` (WBS key) and DATS fields (`00000000`). Amounts are never blank-normalised. The TCURX default applies only if the currency is 3 capitals **and** this load's `LoadLog` row for TCURX has `status = ok` and `source_rows = loaded_rows > 0`; otherwise STOP `reference table incomplete` |
| 4 | Protect diagnostics: useful summary without document details; server-side role and company scope on drill-down and downloads; audit exports; retention; no double counting on retry or rebuild; a failed build still leaves a record after rollback | **Agree.** Section 10 had roles and audit but not company scope, retention, idempotence or rollback | `RunProblems` keyed by `run_id`, written in its own transaction after the build transaction rolls back; a rebuild is a new run, so nothing is counted twice; notes by `load_id` are cleared by the rebuild's existing CORE clean-up (`load/rebuild.ts`). Drill-down and download filtered by the user's companies on the server (same scope code as the measures). Retention: same as the run (proposal 90 days, decision D6) |

### 11.2 Final slice order for OpenCode

Each slice is one PR, synthetic data only, independent review, merge commit. A slice that changes a STOP into a
LIST must contain its reconciliation and a "last-good stays live" test.

| Order | Slice | Content | Closes |
|---|---|---|---|
| 1 | F1 Shared helpers | `srv/source-values.ts` with the explicit field list (11.1 #3), `currencyPlaces` with the TCURX completeness check, used by every build. **Behaviour-preserving**: existing tests unchanged and green | DQ-4, DQ-10 |
| 2 | F2 Diagnostics foundation | Problem catalogue (`srv/run-problems.ts`), `RunProblem` error type, `jod.load.RunProblems` (written outside the build transaction), `jod.core.DataNotes`, rebuild registration, idempotence and rollback tests. No measure changes behaviour yet; existing throws are wrapped with a code | section 10 items 1-2, 11.1 #4 |
| 3 | F3 Received diagnosis | Use F2 to record the receipt keys that differ in the control-mismatch groups (synthetic test; on QAS it runs in the next rebuild). Output feeds decision D3 | DQ-25 for Received |
| 4 | F4 Received end to end | After D3: reuse ledger eligibility, LIST blank currency / no rate / history currency, reconcile counts and amounts, hold on money mismatch with last-good live | DQ-1, DQ-3, DQ-5, DQ-14 (Received) |
| 5 | F5 PO ledger family | Own reason for blank PO currency, `period unknown` for blank `BEDAT`, `No supplier` bucket, with reconciliation for Committed, Open commitment, PO counts | DQ-1, DQ-6, DQ-7 (ledger) |
| 6 | F6 Paid, Invoiced, DPC | Blank document currency LISTED (D1 conservative: whole line out, held if money does not reconcile), blank posting date `period unknown`, blank `BLART` counted | DQ-2, DQ-7, DQ-8 |
| 7 | F7 Named STOPs | Malformed values, blank amounts, ambiguous rates, orphans inside one year: catalogue code, plain sentence, records | DQ-9, DQ-16, DQ-18, DQ-21 |
| 8 | F8 Data Feeds panel and run log | Plain sentence, fix, count, first 20 records, scoped server-side; audited CSV download; retention job | section 10 items 3-5 |
| later | F9 | DQ-17, 19, 20, 22, 23, 24 as each appears in the 2012-2026 load | |

Not to build yet: a "publish Partial" rule (D2).

### 11.3 Open decisions

| # | Who | Question | Recommendation |
|---|---|---|---|
| D1 | Finance | A line with no document currency: leave it out, or count it on the local basis only? | Leave it out for now (conservative, as Codex says) |
| D2 | Finance | When rows are listed, what can still be published and what must be held? | Hold until Finance sets the rule; do not build "Partial" yet |
| D3 | Owner/Finance, after F3 | If one receipt of a PO line cannot be valued, are the line's other receipts still counted? | Decide on F3's evidence, not before |
| D4 | MM owner | The 4 ZB POs with no currency on QAS: real documents to fix in SAP, or test artefacts? | Ask; the app lists them either way |
| D5 | Owner | Who may see record-level problems (PO numbers) on Data Feeds and download the run log? | Admin and technical roles, scoped to their companies |
| D6 | Owner | How long are run problems and run logs kept? | As long as the run record; propose 90 days |


## 12. Owner decisions (mahesh, 16 Dec 2026 10:19 UTC) — these close 11.3

| # | Decision | What it means for the build |
|---|---|---|
| D1 | A line with no document currency is **left out** for now | LIST, never counted on any basis |
| D2 | **Publish without the listed rows**; the exception report shows them so anyone can reconcile by hand | No "hold" for listed rows alone. A measure still holds (last-good stays live) when the money of the **counted** rows does not reconcile to the control after the listed rows are taken out of the control too (11.1 #1 stays) |
| D3 | **Yes: all valid lines count.** If one receipt of a PO line cannot be valued, the line's other valid receipts still count | Received keeps every receipt it can value; only the unvaluable receipt is listed. F3 (key diff) still runs to find the real cause of the 49-group difference, but D3 no longer waits for it |
| D4 | The 4 ZB POs with no currency are treated as **test documents**: not counted, shown in the exception report for audit | LIST with reason `blank PO currency` |
| D5 | Record-level problems (PO numbers) and the run-log download: **admins, super admins and technical roles** for now | A **setting** (admin settings registry) holding the allowed role collections, default those three; enforced on the server with company scope |
| D6 | Run problems and run logs kept **30 days** | A **setting** (days, default 30) read by the retention clean-up |

### New requirement: exception report

Every row a build leaves out (LIST) or puts in a "not set" group (BUCKET) appears in one **exception report** per
load and measure: company, table, document (PO, invoice or payment number), item, field, value, reason in plain
English, and the amount and currency when known. Purpose: anyone can see what was excluded and why, and reconcile
the published figure plus the exceptions to live SAP data by hand.

- Source: `jod.load.RunProblems` (record level) plus `jod.core.DataNotes` (counts).
- Shown on Data Feeds per measure ("Exceptions: 12 rows — view / download") and downloadable as CSV.
- Same access rule (D5 setting) and retention (D6 setting) as the run log; downloads audited.
- Test: for a synthetic load, published total + exception amounts per currency = source total, and every listed
  fixture row appears in the report exactly once, also after a rebuild.

This adds acceptance criteria to F2 (store every row, not only up to 1,000: the exception report must be complete),
F4-F6 (each writes its exceptions) and F8 (report screen and CSV). The 1,000-row cap in section 10 applies to STOP
offender lists only.
