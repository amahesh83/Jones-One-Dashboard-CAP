# Runbook: QAS blank-field counts (spec section 6)

Document only: no SAP or HANA query was run to write this file. The owner runs the queries below in
the next SAP session and records only the aggregate results.

- **Purpose:** run the counts listed in `docs/blank-source-values.md` section 6 (authoritative),
  plus the section 4 HYPOTHESIS row that section 6 counts (DQ-6) and a few clearly-labelled
  extensions, so the open questions become facts for decisions and slices F1, F4, F5 and F6.
- **Source of the list:** `docs/blank-source-values.md` section 6 (the counts), section 4 (DQ-1 to
  DQ-15 and their evidence levels), section 11.1 point 3 (field-by-field defaults) and section 12
  (owner decisions D1 to D6).
- **Target:** the kept pilot copy `JOD_PILOT` in HANA Database Explorer (DBX), as section 6 states.
  Table and field names below were checked against `db/raw.cds` and
  `db/src/source/*.hdbvirtualtable` at `origin/main`. Uncertainties are listed in section 7 instead
  of being guessed.

## 1. Safety rules — read first

1. The owner signs in personally. No agent ever types, stores or requests SAP or HANA credentials
   (`AGENTS.md`, `docs/sap-access.md`). This runbook contains no credential, host or URL.
2. Client 300 only (`MANDT = '300'` in every query below). `docs/sap-access.md` allows client 300 on
   QAS, DEV and TST, never a production client, and display/read only.
3. **SELECT aggregates only** — `COUNT(*)` with the grouping columns stated per query. Never select
   document numbers, vendor names, amounts or any other business-row value, and never store row
   values anywhere. Grouping columns are SAP codes already published in this repo (company code,
   document type, currency code, posting/service type).
4. Record results only as aggregate counts into `docs/field-evidence.md`, in the owner session,
   following that file's convention (one row per field: system/client, what it proves, evidence).
   The recording template is in section 5 below.
5. Run one statement at a time, short queries only (section 6 DBX gotcha). Stop on anything
   unexpected — a popup, a warning, an authorisation message — and record the count obtained so far
   rather than clicking through (`docs/sap-access.md` section 2).
6. If a query fails with a missing table or column, do not improvise a replacement name. Record
   "column/table not found" for that query in the template's Notes column and continue with the next
   query. Section 7 lists the known naming uncertainties; Check 0 below settles most of them first.

## 2. Prerequisites

1. DBX open on the pilot instance, owner signed in (`docs/runbooks/fy2025-pilot-reconciliation.md`
   section 2: one statement at a time; the editor auto-closes quotes, so set the text through the
   page's editor object instead of typing any statement containing quotes).
2. Check 0 first — metadata only, no row data. It proves which of the pilot tables hold the columns
   the queries below use (same style as `docs/runbooks/pilot-reconciliation/00-discovery.sql` D1):

```sql
SELECT TABLE_NAME, COLUMN_NAME, DATA_TYPE_NAME, LENGTH, SCALE
FROM SYS.TABLE_COLUMNS
WHERE SCHEMA_NAME = 'JOD_PILOT'
  AND TABLE_NAME IN ('EKKO','EKBE','BSIK','BSAK','RBKP','SAPPCE_TDPC21','TCURX','TCURF','T001','LFA1')
  AND COLUMN_NAME IN ('MANDT','BUKRS','BSART','WAERS','LIFNR','BEDAT','WKURS','HSWAE','VGABE',
                      'GJAHR','CURRKEY','CURRDEC','KURST','FCURR','TCURR','GDATU','CURRENCY',
                      'NAME1','BUTXT','EBELN')
ORDER BY TABLE_NAME, COLUMN_NAME;
```

3. Population note (why none of the queries below carries a year predicate). The pilot copy is
   already year-scoped: `BSIK`, `BSAK`, `RBKP` and `EKBE` hold posting-year 2025 rows; `EKKO` holds
   POs dated 2025 plus the older POs that 2025 `EKBE` rows reference; `SAPPCE_TDPC21` holds only the
   2025 chains; `T001`, `TCURX`, `TCURF` and `LFA1` are whole-client reference tables (`LFA1` only
   the vendors appearing in the loaded year). Sources: `load/plan.ts`, and
   `docs/qas-fy2025-source-counts-2026-12-14.md` section 6 with
   `docs/test-evidence/README.md` for the EKBE reload. Section 6's SQL has no year predicate, so
   none is added here: an extra `BEDAT` predicate on `EKKO` would hide the blank-date POs that Q3
   counts (DQ-7) and the older referenced POs. Record the population with each result.

Blank means the section 6 predicate, kept verbatim: `FIELD IS NULL OR LENGTH(TRIM(FIELD)) = 0`.
SAP blanks arrive as `''`, `' '` or NULL through the DP Agent (`docs/runbooks/pre-run-checklist.md`,
the blank-fields fact); the `IS NULL` arm covers NULL and `TRIM` covers `''` and `' '`.

## 3. Expected-baseline anchors (spec-reported, re-verify)

Use these only to sanity-check that a query is reading the intended rows. None was re-run for this
runbook.

| Anchor | Query | Reported expectation | Source |
|---|---|---|---|
| Blank PO currency | Q1 | 4 POs in total, document type `ZB`, category `F`, companies IE01/IE02 | DQ-1 VERIFIED row; decision D4 treats them as test documents |
| EUR in TCURX | S3a | 0 rows for `CURRKEY = 'EUR'` | DQ-4 VERIFIED row |
| Junk TCURX keys | S3b | Rows with `CURRDEC` 11, 12, 13, 14 are present | DQ-4 VERIFIED row (keys 11-14 with 11-14 places) |
| TCURX rows | S3b | 62 rows in the pilot copy | `docs/qas-fy2025-source-counts-2026-12-14.md` section 5 |
| Company codes | repo record, not counted here | `T001` at client 300 = 25 codes | `docs/sap-access.md` section 5 |

If Q1 does not total 4, first suspect the population, not the predicate: the copy also holds older
POs referenced by 2025 receipts (`docs/test-evidence/README.md`), and DQ-1's anchor was measured on
the FY2025 PO set. Record what Q1 returns either way; do not add or remove a filter to force the
anchor. Q1 does not group by `BSTYP`, so the category `F` part of the anchor is not shown by it.

## 4. Queries

Run in order Q1 to Q8, then S1 to S4. Each block states its DQ ID, the question it answers, the
grouping, and what the result confirms or refutes. Every query is `MANDT = '300'` except where the
table has no `MANDT` (S3).

### Q1 — DQ-1: blank PO currency `EKKO-WAERS`

Question: how many POs in the pilot copy have no document currency, per company and document type?
Feeds F5 (PO ledger family) and F4 (Received); decision D4 already treats blank-currency POs as
test documents to list, not count. Grouping: `BUKRS, BSART` (section 6 groups by `BSART` only;
`BUKRS` is added so the IE01/IE02 anchor can be checked; it only splits the same rows).

```sql
SELECT BUKRS, BSART, COUNT(*) AS N
FROM JOD_PILOT.EKKO
WHERE MANDT = '300'
  AND (WAERS IS NULL OR LENGTH(TRIM(WAERS)) = 0)
GROUP BY BUKRS, BSART;
```

Reading: a total of 4 under `ZB` confirms the DQ-1 anchor on this copy. Any other document type in
the result is new evidence for F5's `blank PO currency` reason. Zero rows would refute the anchor
for this copy only. Record the per-company split; do not select the POs themselves.

### Q2 — DQ-6 (HYPOTHESIS): blank PO vendor `EKKO-LIFNR`

Question: does the hypothesis hold that POs carry a blank vendor, and under which document types?
This is the one section 4 HYPOTHESIS row section 6 directly counts. Feeds F5 (the `No supplier`
bucket). Grouping: `BUKRS, BSART` as in Q1.

```sql
SELECT BUKRS, BSART, COUNT(*) AS N
FROM JOD_PILOT.EKKO
WHERE MANDT = '300'
  AND (LIFNR IS NULL OR LENGTH(TRIM(LIFNR)) = 0)
GROUP BY BUKRS, BSART;
```

Reading: rows only under stock-transport document types would support the DQ-6 explanation
(supplying plant instead of a vendor); rows under ordinary types would mean a wider `No supplier`
bucket than expected. **TODO (section 7):** `RESWK` (supplying plant) is named in DQ-6 but is not a
field of `EKKO` in `db/raw.cds`, so no `RESWK` predicate is used above.

### Q3 — DQ-7: blank PO date `EKKO-BEDAT`

Question: how many POs in the pilot copy have a blank PO date, split by blank form? Feeds F5 (the
`period unknown` bucket for blank `BEDAT`). No grouping (one row); the `SUM(CASE …)` columns split
the same count, they are not separate queries.

```sql
SELECT COUNT(*) AS N_BLANK,
       SUM(CASE WHEN BEDAT = '00000000' THEN 1 ELSE 0 END) AS N_00000000,
       SUM(CASE WHEN BEDAT IS NULL OR LENGTH(TRIM(BEDAT)) = 0 THEN 1 ELSE 0 END) AS N_EMPTY
FROM JOD_PILOT.EKKO
WHERE MANDT = '300'
  AND (BEDAT IS NULL OR BEDAT = '00000000' OR LENGTH(TRIM(BEDAT)) = 0);
```

Reading — caveat, record it with the result: `EKKO` is loaded by a `BEDAT` 2025 slice plus older PO keys, so a
blank-date PO can only be present if it arrived by the older-PO key list. **A zero here does not
prove live QAS has no blank-`BEDAT` POs**; it proves only that the copy holds none. DQ-7's loader
behaviour (the FY cohort filter silently drops a blank-date PO) is a code fact regardless of this
count.

### Q4 — DQ-3: blank history currency `EKBE-HSWAE`

Question: how many history rows have no local-history currency? Feeds F4/F5 (one rule for history
currency, read by Received). Grouping: `VGABE` (`1` goods receipt as used by Q8, `2` invoice receipt
per `docs/field-evidence.md`, other history types as they appear).

```sql
SELECT VGABE, COUNT(*) AS N
FROM JOD_PILOT.EKBE
WHERE MANDT = '300'
  AND (HSWAE IS NULL OR LENGTH(TRIM(HSWAE)) = 0)
GROUP BY VGABE;
```

Reading: blank `HSWAE` is the subset of DQ-3 that the ledger currently lists as the whole-line
`history currency` reason without distinguishing cause. This count sizes the blank part only; the
mismatch part (history currency different from the company currency) is not a section 6 count and
is not improvised here. The copy holds posting-year 2025 receipts only.

### Q5 — DQ-2: blank document currency, cleared vendor lines `BSAK-WAERS`

Question: how many cleared vendor lines have no document currency? Feeds F6 (Paid, Invoiced, DPC);
decision D1 (section 12) is already taken — such lines are left out and listed, never counted on the
local basis — so this count sizes the F6 exception list, it does not reopen D1. Grouping: `BUKRS`.

```sql
SELECT BUKRS, COUNT(*) AS N
FROM JOD_PILOT.BSAK
WHERE MANDT = '300'
  AND (WAERS IS NULL OR LENGTH(TRIM(WAERS)) = 0)
GROUP BY BUKRS;
```

### Q6 — DQ-2: blank document currency, open vendor lines `BSIK-WAERS`

Same question as Q5 for open vendor lines. Grouping: `BUKRS`.

```sql
SELECT BUKRS, COUNT(*) AS N
FROM JOD_PILOT.BSIK
WHERE MANDT = '300'
  AND (WAERS IS NULL OR LENGTH(TRIM(WAERS)) = 0)
GROUP BY BUKRS;
```

Reading for Q5/Q6: DQ-2 records this case as CODE evidence, "not hit in FY2025 (Invoiced
published); likely in older years". Zero rows on this copy is therefore the spec-consistent
outcome; any row found is new evidence and goes into the F6 exception counts as-is. The copy holds
GJAHR 2025 vendor items only (decision 19 keeps no older open items).

### Q7 — DQ-5: no PO rate — `EKKO-WKURS` blank or 0 (foreign currency only)

Question: how many POs in a currency other than EUR have no usable PO rate in the header? EUR is
excluded exactly as in section 6, because EUR needs no rate against a EUR local currency and its
missing TCURX row is a separate fact (S3). Feeds F4/F5 (the `no PO rate` LIST in both ledger and
Received). Grouping: `BUKRS, WAERS`.

```sql
SELECT BUKRS, WAERS, COUNT(*) AS N
FROM JOD_PILOT.EKKO
WHERE MANDT = '300'
  AND WAERS <> 'EUR'
  AND (WKURS IS NULL OR WKURS = 0)
GROUP BY BUKRS, WAERS;
```

Note the SQL logic, not a mistake: `WAERS <> 'EUR'` is UNKNOWN for a NULL currency, so
NULL-currency POs are counted in Q1 only. An empty-string or space currency (`''`, `' '`) does
satisfy `<> 'EUR'`, so a PO whose currency is `''`/`' '` with `WKURS` NULL or 0 is counted in both
Q1 and Q7. The query is section 6 verbatim; add `LENGTH(TRIM(WAERS)) > 0` if strict
foreign-currency-only is wanted.

Q7b is the second half of DQ-5 (an extension, not a section 6 statement): the header rate exists,
but no type-M `TCURF` factor is valid on the PO date. Valid-from is the inverted `GDATU`
(`99999999 - GDATU`), per `docs/test-evidence/sql/00-ref-tables.sql`; POs whose currency equals the
company currency need no factor and are excluded. Grouping: none (one count).

```sql
SELECT COUNT(*) AS N
FROM JOD_PILOT.EKKO k
JOIN JOD_PILOT.T001 t ON t.MANDT = k.MANDT AND t.BUKRS = k.BUKRS
WHERE k.MANDT = '300'
  AND LENGTH(TRIM(k.WAERS)) > 0
  AND k.WAERS <> t.WAERS
  AND k.WKURS IS NOT NULL AND k.WKURS <> 0
  AND NOT EXISTS (
    SELECT 1 FROM JOD_PILOT.TCURF f
    WHERE f.MANDT = k.MANDT AND f.KURST = 'M'
      AND f.FCURR = k.WAERS AND f.TCURR = t.WAERS
      AND (99999999 - TO_INTEGER(f.GDATU)) <= TO_INTEGER(k.BEDAT));
```

Note: `TO_INTEGER(k.BEDAT)` has no numeric guard; a blank or space `BEDAT` (`''`, `' '`) can convert
unexpectedly or error in HANA (`'00000000'` is a valid 0). Treat a Q7b error on such a PO as
not-found and record it, rather than approximating the factor check.

Reading: Q7 + Q7b together size DQ-5. A Q7b count above zero means the ledger's `no PO rate` reason
must cover the missing-factor cause as well as the blank-header cause in F4/F5.

### Q8 — DQ-1/DQ-14 conditional (section 6): receipts on blank-currency POs

Question: do any of the blank-currency POs have goods receipts, i.e. would Received stop on the next
rebuild before F4 lands? Section 6 states this count conditionally; run it always and record it. No
grouping (one count), as in section 6.

```sql
SELECT COUNT(*) AS N
FROM JOD_PILOT.EKBE b
JOIN JOD_PILOT.EKKO k ON k.EBELN = b.EBELN AND k.MANDT = b.MANDT
WHERE b.MANDT = '300' AND k.MANDT = '300'
  AND b.VGABE = '1'
  AND (k.WAERS IS NULL OR LENGTH(TRIM(k.WAERS)) = 0);
```

Note: section 6 writes only `LENGTH(TRIM(k.WAERS)) = 0`, which in HANA is never true for NULL; the
`IS NULL` arm is added so Q8 uses the same definition of blank as Q1 (SAP blanks can be NULL,
pre-run checklist). Drop it to run the section 6 text exactly.

Reading: `N > 0` confirms the section 6 warning (Received throws on the next rebuild until F4);
`N = 0` refutes it for this copy. Either way F4 uses the ledger's eligibility decision (DQ-14,
decision D3 in section 12: all valid receipts still count).

### Extensions (not section 6 counts)

S1 to S4 are extra read-only counts implied by DQ-2, DQ-4, DQ-5 and DQ-15. They are separated from
Q1 to Q8 so a reviewer can drop them without touching the section 6 set.

### S1 — DQ-2 extension: blank invoice-header currency `RBKP-WAERS`

DQ-2 names invoice headers alongside FI vendor lines; section 6 counts only `BSAK`/`BSIK`, so this
is recorded as an extension. Feeds F6 (Invoiced throws `Invalid invoice currency` today). Grouping:
`BUKRS`.

```sql
SELECT BUKRS, COUNT(*) AS N
FROM JOD_PILOT.RBKP
WHERE MANDT = '300'
  AND (WAERS IS NULL OR LENGTH(TRIM(WAERS)) = 0)
GROUP BY BUKRS;
```

### S2 — DQ-2 extension: blank DPC segment currency `SAPPCE_TDPC21-CURRENCY`

Same DQ-2 extension for down-payment chain segments (DPC throws today). The copy holds the 2025
chains only and `SAPPCE_TDPC21` has no year field in `db/raw.cds`, so the population is the copy
itself — record that with the result. Grouping: `BUKRS`. **TODO (section 7):** confirm the pilot
table spelling with Check 0 before running.

```sql
SELECT BUKRS, COUNT(*) AS N
FROM JOD_PILOT.SAPPCE_TDPC21
WHERE MANDT = '300'
  AND (CURRENCY IS NULL OR LENGTH(TRIM(CURRENCY)) = 0)
GROUP BY BUKRS;
```

### S3 — DQ-4 anchor checks: `TCURX`

DQ-4 is VERIFIED, so these are sanity checks for F1 (one `currencyPlaces` helper), not new
hypotheses. `TCURX` has no `MANDT` in `db/raw.cds` (client-independent, `load/plan.ts`), so no
client predicate is possible or needed. Run all three; each is one short statement.

S3a — EUR absent (expected 0, section 3):

```sql
SELECT COUNT(*) AS N FROM JOD_PILOT.TCURX WHERE CURRKEY = 'EUR';
```

S3b — decimal-place distribution and total rows (expected: 62 rows, `CURRDEC` 11-14 present):

```sql
SELECT CURRDEC, COUNT(*) AS N FROM JOD_PILOT.TCURX GROUP BY CURRDEC ORDER BY CURRDEC;
```

Reading: `CURRDEC` is the number of decimals SAP stores for the currency; the repo's conversion is
`external = internal * 10^(2 - CURRDEC)`, factor `POWER(10, 2 - CURRDEC)`; a currency missing from
TCURX has 2 decimals, factor 1 (`docs/test-evidence/sql/00-ref-tables.sql`). Per section 11.1
point 3 the two-decimal default applies only when the currency is valid **and** this load's TCURX
extract is known complete; junk keys 11-14 matter only if such a currency is actually looked up
(DQ-4 fix: check only on lookup, values 0-6).

### S4 — DQ-15 (HYPOTHESIS): blank display names `LFA1-NAME1`, `T001-BUTXT`

The second section 4 HYPOTHESIS row. Not in section 6; the DQ-15 fix is display-only (show the code
when the name is blank, never an empty label), so these counts size a scope/display follow-up,
nothing else. No grouping (one count each). Note the populations: `LFA1` holds only the vendors
appearing in the FY2025 data, `T001` is whole client 300 (expected 25 rows, section 3).

`LFA1` first:

```sql
SELECT COUNT(*) AS N FROM JOD_PILOT.LFA1
WHERE MANDT = '300' AND (NAME1 IS NULL OR LENGTH(TRIM(NAME1)) = 0);
```

then `T001`:

```sql
SELECT COUNT(*) AS N FROM JOD_PILOT.T001
WHERE MANDT = '300' AND (BUTXT IS NULL OR LENGTH(TRIM(BUTXT)) = 0);
```

## 5. Recording template

Fill one row per returned group (a grouped query returning three company rows gets three lines).
Copy aggregate counts only into `docs/field-evidence.md` in the owner session — never document
numbers, vendor names or amounts, and never a screenshot of row values.

| Count | Group | Result (N) | Date | Run by | Notes (population / not-found) |
|---|---|---:|---|---|---|
| Q1 DQ-1 blank `EKKO-WAERS` | BUKRS + BSART per row | | | | |
| Q2 DQ-6 blank `EKKO-LIFNR` | BUKRS + BSART per row | | | | RESWK TODO if raised |
| Q3 DQ-7 blank `EKKO-BEDAT` | — (split columns N_00000000 / N_EMPTY) | | | | copy-limits caveat applies |
| Q4 DQ-3 blank `EKBE-HSWAE` | VGABE per row | | | | |
| Q5 DQ-2 blank `BSAK-WAERS` | BUKRS per row | | | | |
| Q6 DQ-2 blank `BSIK-WAERS` | BUKRS per row | | | | |
| Q7 DQ-5 blank/0 `EKKO-WKURS` | BUKRS + WAERS per row | | | | |
| Q7b DQ-5 no valid TCURF factor | — | | | | extension |
| Q8 receipts on blank-currency POs | — | | | | |
| S1 DQ-2 blank `RBKP-WAERS` | BUKRS per row | | | | extension |
| S2 DQ-2 blank TDPC21 `CURRENCY` | BUKRS per row | | | | extension; pilot-copy population |
| S3 DQ-4 TCURX EUR / CURRDEC dist. | CURRDEC per row | | | | no MANDT on TCURX |
| S4 DQ-15 blank `NAME1` / `BUTXT` | — | | | | extension |

## 6. Gotchas (from repo evidence only)

- **Blank forms:** `''`, `' '` and NULL all occur (`docs/runbooks/pre-run-checklist.md`); every
  query pairs `IS NULL` with `LENGTH(TRIM(...)) = 0`, which covers all three.
  Do not "check" a surprising count by selecting rows — record the count and stop that block.
- **`00000000` is a blank date, not a date** (spec section 3; `db/raw.cds` header: dates stay
  `YYYYMMDD` text, `00000000` included). Optional dates (`AUGDT`, `EINDT`, `ZFBDT`) use the same
  convention in SAP DEFAULT cases; mandatory dates (`BEDAT`, `BUDAT`) are LIST cases (DQ-7).
- **All-zero is blank only for named fields** (section 11.1 point 3): DATS fields (`00000000`) and
  the WBS key `PS_PSP_PNR`. Amounts are never blank-normalised, and no query above treats an
  all-zero code (e.g. a vendor number) as blank — Q2 follows section 6 exactly.
- **Blank `LIFNR` vs stock transport:** DQ-6 — stock transport orders carry a supplying plant
  instead of a vendor. `RESWK` is not in `db/raw.cds` `EKKO` (section 7 TODO), so Q2 counts blanks
  by document type and leaves the STO split to the owner's field confirmation.
- **TCURX interpretation:** see S3 reading. A missing currency defaults to 2 decimals only under
  the section 11.1 point 3 conditions; `CURRDEC` outside 0-6 (keys 11-14) is checked only on
  lookup in the DQ-4 fix.
- **The pilot copy can hide the blank it was filtered on:** `EKKO` is loaded by a `BEDAT` slice, so
  a blank-date PO can only reach the copy through the older-PO key list (Q3). Population is
  stated per query; record it in the template Notes column whenever a count is copied into
  `field-evidence.md`.
- **Do not add a `BEDAT` filter to the EKKO queries:** the copy already holds older POs, and a
  `BETWEEN` would drop blank-date rows. The section 6 SQL has no year predicate for this reason
  (section 2 note 3).
- **DBX editor:** one statement at a time, short queries (section 6 of the spec); the editor
  auto-closes quotes and a modal error swallows typed text — dismiss the modal first
  (`fy2025-pilot-reconciliation.md` section 2).

## 7. Open TODO questions (flagged, not guessed)

1. **`EKKO-RESWK` on QAS:** named in DQ-6, absent from `db/raw.cds`. If the owner wants the
   stock-transport split of Q2, first confirm the field exists on the QAS source (metadata only),
   then add the predicate in a follow-up — do not edit Q2 mid-session.
2. **Pilot table spelling for TDPC21:** `db/raw.cds` entity is `SAPPCE_TDPC21` and the source
   virtual table is `SRC_SAPPCE_TDPC21`; the Dec-14 load record
   (`docs/qas-fy2025-source-counts-2026-12-14.md` sections 2 and 3) lists the SAP table with its
   namespace prefix, while its section 6 lists the loaded name `SAPPCE_TDPC21` without one. Check 0
   matches the exact name, so no row means either the table is absent or the pilot spells it
   differently; a `TABLE_NAME LIKE '%TDPC21%'` probe tells the two apart before S2 is run.
3. **Pilot `EKKO` columns:** `docs/runbooks/pilot-reconciliation/30-sap-side-checks.sql` notes the
   Dec-14 pilot `EKKO` had no `BEDAT` column, while `docs/test-evidence/sql/*.sql` read
   `BEDAT`/`WKURS`/`BSART` from the same schema after the reload described in
   `docs/test-evidence/README.md`. Check 0 settles which columns the current copy holds; if
   `BEDAT` is absent, Q3 and Q7b cannot run on the copy and must be recorded as not-found for this
   session, not silently approximated (Q1/Q2/Q7/Q8 use other `EKKO` columns and still run once
   Check 0 confirms those).
4. **Which EKBE copy was read:** the Dec-14 copy loaded `EKBE` via 2025-dated POs and was then
   reloaded by its own posting year (PR 119, `load/plan.ts`, `docs/test-evidence/README.md`).
   Q4/Q8 carry `MANDT` only, so they are reproducible on either copy; record which copy was read
   and its `EKBE` row count in the template.
