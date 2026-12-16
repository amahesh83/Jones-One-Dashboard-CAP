# Blank and missing SAP source values: findings and fix spec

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
