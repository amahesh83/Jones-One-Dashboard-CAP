# FY2025 reconciliation diagnostics pack (owner-run, value-free)

Purpose: a ready-to-run, read-only diagnostic pack for the FY2025 QAS reconciliation, for use in an
owner-authorized HANA session only. It answers, with counts and booleans only, why each failing control
differs: which relation was read, whether the same keys are counted on both sides, and whether counted
money matches independently. It changes nothing: no writes, no app changes, no reload, no publication,
no filter change. Findings go to issue #58 in the form in section G.

Source of this pack: the owner handover "OpenCode execution handover: FY2025 QAS reconciliation"
(16 December 2026), sections 0-2 (evidence and agreed order), section 4 P0-P5, section 5 (reporting),
and appendix Q1-Q5; plus `docs/runbooks/oracle-as-control-source.md`,
`docs/runbooks/oracle-control-views.sql`, `docs/test-evidence/sql/30-ledger.sql`,
`50-expected-po-side.sql`, `60-invoiced-nonpo.sql`, `62-event-basis.sql`, `65-paid.sql`,
`66-paid-clearing.sql`, `80-allocation-fiscal-payables.sql`, `docs/test-evidence/README.md`, the conventions in
`docs/field-evidence.md`, and `db/raw.cds` / `db/core-paid.cds` / `load/controls.ts` in this repository.

## Safety rules (binding for every query below)

- Read-only `SELECT` only, in the owner's own authorized session. No agent runs this SQL.
- Aggregates only. Never export or record document numbers, PO/item numbers, vendor names or keys,
  account assignments, line amounts, totals, shares, or raw rows. Group keys (company, month, basis,
  currency, category, class, reason), counts, and match booleans are the only output that may leave
  the session. Key-level and money-level comparisons happen inside the session and are exported only
  as counts (common / only-one-side / duplicates) and booleans.
- Bind `:load_id` privately to the kept load's load ID (distinct from the run ID). Do not paste it,
  or any private deployment configuration, into issue #58, a PR, or a commit.
- No tolerance is invented here. Money equality uses the approved measure precision already recorded
  for the slice; if that precision is not recorded, record the boolean as `NOT ASSESSED` and stop
  (section G) rather than guessing a tolerance, a sign, a currency, or a rate.
- Absence is not zero. "Relation absent", "group absent", and "present with zero rows" are three
  different results and are recorded separately everywhere below. Unknown is not verified.

## Prerequisites: relations that must exist before Q2-Q5 mean anything

Run Q1 (section A) first and fill its table. Q2-Q5 assume these relations exist and match their
documented grain; anything Q1 cannot confirm is `TODO - NOT VERIFIED` and the affected section stops.

| Relation | Provenance in this repository | Status to confirm in Q1 |
|---|---|---|
| `EXP_RECEIVED_EV`, `TR_PO_HIST_EV`, `TR_LEDGER_EV`, `TR_PO_LINE_EV` | `docs/test-evidence/sql/62-event-basis.sql` (event basis; `EXP_RECEIVED_EV` is post-exclusion, grouped by `CATEGORY`) | TODO - confirm present, columns, snapshot |
| `TR_LEDGER`, `TR_PO_HIST`, `TR_PO_LINE`, `TR_LINE_EXP` | `30-ledger.sql` builds `TR_LEDGER` from `TR_PO_LINE` + `TR_PO_HIST` with `EXCL_REASON`; `50-expected-po-side.sql` and `oracle-control-views.sql` read `TR_LINE_EXP` (already excludes the ledger's excluded lines) | TODO - confirm present, which generation/snapshot |
| `EXP_PAID`, `TR_PAID_EVT` | `65-paid.sql` - two classes only (`VENDOR_PAYMENT`, `DOWN_PAYMENT`) | TODO - confirm present |
| `CTL_PAID`, `CTL_PAID_CLASSES`, `TR_PAID_CLR`, `TR_PAID_ALL` | `66-paid-clearing.sql` - four classes; that file is marked NOT RUN on HANA | TODO - confirm actually created (do not assume) |
| `CTL_NET`, `CTL_PROGRESS`, `CTL_OPEN`, `CTL_COMMITTED`, `CTL_PO_COUNTS`, `CTL_ALLOC`, `CTL_LIFECYCLE` | `docs/runbooks/oracle-control-views.sql` - marked NOT RUN, example names only | TODO - confirm actually created and mapped |
| `EXP_INVOICED`, `EXP_COMMITTED`, `EXP_OPEN_COMMITMENT`, `EXP_PO_COUNTS`, `EXP_LIFECYCLE`, `EXP_ALLOCATION`, `TR_ALLOC` | `docs/test-evidence/sql/60-invoiced-nonpo.sql:76` for `EXP_INVOICED`; `50-expected-po-side.sql` for `EXP_COMMITTED`/`EXP_OPEN_COMMITMENT`/`EXP_PO_COUNTS`/`EXP_LIFECYCLE`; `80-allocation-fiscal-payables.sql` for `EXP_ALLOCATION`/`TR_ALLOC` | TODO - confirm present |
| App RAW relations for the kept load | `db/raw.cds`: `jod.raw.Loads` (`load_id`, `source`, `client`, `loaded_at`), `EKKO` (incl. `BUKRS`, `BEDAT`, `WAERS`, `BSTYP=L/F/K/A` history note in 62), `EKPO`, `EKBE` (composite key `MANDT, EBELN, EBELP, ZEKKN, VGABE, GJAHR, BELNR, BUZEI`, plus `BUDAT`, `WAERS`, `HSWAE`, `BPMNG`, `MENGE`), `EKKN` (incl. `VPROZ`, `MENGE`, `NETWR`), TDPC tables (`SAPPCE_TDPC01/20/21`) | TODO - confirm **physical** table names and case in the deployed schema before running Q3/Q4 (the logical CDS names above are verified; physical names are not) |
| App CORE Paid lines | `db/core-paid.cds`, entity `PaidLines`: `load_id`, `company_code`, `basis`, `currency`, `month`, `entry_class`, `source_year`, `payment_key`, `line_key`, `event_key`, `amount` | TODO - confirm physical name and the stored `month` format (`YYYY-MM` in the CDS `String(7)` is a shape, not proof of values) |
| Configured control mappings | `load/controls.ts`: control names and required logical columns are fixed in code (`committed_build`/`open_build`: `company_code, basis, currency, count, total`; `paid_classes`: period shape + `entry_class`; `dpc_counts`: `company_code, chain_rows, document_rows, segment_rows`; `dpc_fi`: `BUKRS, CURRENCY, POSTING_KEY, SP_GL_IND, SHKZG, AMT_DOCCUR_NET`; `allocation_accounts`: `company_code, account_rows, assigned_lines`) | TODO - record, per control name, the actually configured relation and column mapping from the private deployment configuration. Never put the configuration itself in git or #58 |

Rules that follow from the sources and apply in every section:

- Only configured relations are read by the app; a configured relation is not automatically aligned
  with RAW on client, source, or snapshot (`load/controls.ts` reads the mapped relation, adds rows of
  one group together, and limits to the load's year only when a `period` is mapped). Q1 must therefore
  record the snapshot/generation of each side, not just names.
- Period formats differ by relation and must be normalized explicitly before comparing, with duplicate
  keys after normalization counted (section A). `PERIOD` in the oracle tables is `YYYYMM`
  (`SUBSTRING(...,1,6)` of an 8-char date); the app's `month` shape is `YYYY-MM`. Verify per relation.
- A relation whose columns exist can still hold the wrong rows. Existence is never taken as proof of
  the intended population; sections B-E each compare keys, not just counts.

## Section A - Metadata (Q1): what is actually there

Run Q1 before anything else. It lists relations and their columns/types from the catalog, so a
privilege-limited absence reads as "not verified", never as proof of nonexistence.

```sql
-- Q1: mapped relations and columns (owner session, SELECT only)
SELECT TABLE_NAME AS RELATION, COLUMN_NAME, DATA_TYPE_NAME
FROM SYS.TABLE_COLUMNS
WHERE SCHEMA_NAME = 'JOD_TESTREF'
  AND TABLE_NAME IN ('EXP_RECEIVED_EV','TR_PO_HIST_EV','TR_LEDGER_EV','TR_PO_LINE_EV',
                     'TR_LEDGER','TR_PO_HIST','TR_PO_LINE','TR_LINE_EXP',
                     'EXP_PAID','TR_PAID_EVT','TR_PAID_CLR','TR_PAID_ALL','CTL_PAID','CTL_PAID_CLASSES',
                     'CTL_NET','CTL_PROGRESS','CTL_OPEN','CTL_COMMITTED','CTL_PO_COUNTS',
                     'CTL_ALLOC','CTL_LIFECYCLE','EXP_COMMITTED','EXP_OPEN_COMMITMENT',
                     'EXP_ALLOCATION','TR_ALLOC')
UNION ALL
SELECT VIEW_NAME, COLUMN_NAME, DATA_TYPE_NAME
FROM SYS.VIEW_COLUMNS
WHERE SCHEMA_NAME = 'JOD_TESTREF'
  AND VIEW_NAME IN ('EXP_RECEIVED_EV','TR_PO_HIST_EV','TR_LEDGER_EV','TR_PO_LINE_EV',
                    'TR_LEDGER','TR_PO_HIST','TR_PO_LINE','TR_LINE_EXP',
                    'EXP_PAID','TR_PAID_EVT','TR_PAID_CLR','TR_PAID_ALL','CTL_PAID','CTL_PAID_CLASSES',
                    'CTL_NET','CTL_PROGRESS','CTL_OPEN','CTL_COMMITTED','CTL_PO_COUNTS',
                    'CTL_ALLOC','CTL_LIFECYCLE','EXP_COMMITTED','EXP_OPEN_COMMITMENT',
                    'EXP_ALLOCATION','TR_ALLOC')
ORDER BY 1, 2;
```

TODO (do in the same session, before trusting any name above):

- Add the actually configured target relations if they differ from this list, including the DPC
  counts/FI relations, the Paid relations, and the `committed_build` / `open_build` aliases. Record
  only that a configured target exists or not; never record the private mapping values.
- For the app-side RAW/CORE relations, list the physical tables in the deployed schema and confirm
  the physical names and column names/case against `db/raw.cds` and `db/core-paid.cds`. Adapt Q3/Q4
  table names to the confirmed physical names; do not guess.
- For each relation, note any period column and its format, and any duplicate keys after
  normalization (period `YYYYMM` vs `YYYY-MM`, basis/currency spelling) using the duplicate-count
  pattern in section B.
- Full-outer-compare the mapped group keys (company / basis / month / currency, plus class, status,
  or category where the control has them) against the app's documented contract per control, and
  record only the counts of groups present on each side only (section C pattern).

Fill one row per relation (copy this table; unknown cells stay `UNKNOWN`, never guessed):

| Relation (schema.name) | Purpose (control name it serves) | Mapping (logical -> physical columns) | Physical types (from Q1) | Grouping grain (actual GROUP BY keys) | Basis (DOCUMENT/LOCAL/both) | Selection (filters actually applied) | Pre- or post-exclusion | Snapshot / generation timestamp | Verified? |
|---|---|---|---|---|---|---|---|---|---|
| TODO | TODO | TODO | TODO | TODO | TODO | TODO | TODO | TODO | UNKNOWN |
| TODO | TODO | TODO | TODO | TODO | TODO | TODO | TODO | TODO | UNKNOWN |

Pass condition for section A: every relation Q2-Q5 will read has a completed row or is explicitly
recorded `ABSENT` / `NOT VERIFIED`. If metadata or permissions prevent verification, or snapshots
cannot be matched, record `HOLD` for the affected control and stop that section. Do not guess missing
columns and do not substitute a near-miss relation.

## Section B - Received (Q2): pre/post rows and the five listed keys

Context (from the handover evidence, no values needed here): Received failed with an over-subtraction
on one DOCUMENT/GBP group. The reviewed oracle `EXP_RECEIVED_EV` is **post**-exclusion and grouped by
category (`62-event-basis.sql`, `WHERE ... EXCL_REASON IS NULL GROUP BY ... CATEGORY`), while the app
expects pre-exclusion totals it can subtract its listed rows from once. This section proves, for the
failing group first and then every in-scope group, whether the five listed receipt keys are present
exactly once in the pre-exclusion set and removed exactly once - without ever printing the keys.

Receipt key (verified composite, `db/raw.cds` EKBE): company (`BUKRS`), PO/item
(`EBELN`/`EBELP`), account assignment (`ZEKKN`), event type (`VGABE`), fiscal year (`GJAHR`),
receipt document/line (`BELNR`/`BUZEI`). Never select these into the exported output; use them only
inside joins, anti-joins, and duplicate counts in the session.

```sql
-- Q2a: failing-group pre/post rows inside the oracle event relations.
-- PRE_ROWS is pre-exclusion only WITHIN these already-joined oracle relations.
SELECT L.BUKRS, SUBSTRING(H.BUDAT,1,6) AS PERIOD, L.CATEGORY,
       'DOCUMENT' AS BASIS, L.CCY_DOC AS CCY, COUNT(*) AS PRE_ROWS,
       SUM(CASE WHEN L.EXCL_REASON IS NULL THEN 1 ELSE 0 END) AS POST_ROWS,
       SUM(CASE WHEN L.EXCL_REASON IS NOT NULL THEN 1 ELSE 0 END) AS EXCLUDED_ROWS
FROM JOD_TESTREF.TR_PO_HIST_EV H
JOIN JOD_TESTREF.TR_LEDGER_EV L ON L.BUKRS = H.BUKRS
  AND L.EBELN = H.EBELN AND L.EBELP = H.EBELP
WHERE H.VGABE = '1' AND L.BUKRS = 'SA01' AND L.CCY_DOC = 'GBP'
  AND H.BUDAT BETWEEN '20250401' AND '20250430'
GROUP BY L.BUKRS, SUBSTRING(H.BUDAT,1,6), L.CATEGORY, L.CCY_DOC;
```

(TODO: replace `SA01` / `202504` only if Q1/the failure record shows a different failing group; the
group dimensions themselves are safe to record. For LOCAL, use `CCY_LOCAL` and the independently
verified company currency - never the history currency `HSWAE`, which is one of the things under
test. Re-run Q2a across all in-scope groups, not just the failing one.)

```sql
-- Q2b: what the current (post-exclusion, category-grained) control holds for the same group.
SELECT BUKRS, PERIOD, CATEGORY, BASIS, CCY, SUM(EVENTS) AS CONTROL_EVENTS
FROM JOD_TESTREF.EXP_RECEIVED_EV
WHERE BUKRS = 'SA01' AND PERIOD = '202504' AND BASIS = 'DOCUMENT' AND CCY = 'GBP'
GROUP BY BUKRS, PERIOD, CATEGORY, BASIS, CCY;
```

Then, inside the session, for the five listed keys and for every in-scope group (counts only out):

1. Build the pre-exclusion receipt set from the event input at the full receipt key above, with the
   sanctioned category selection only (the app builds receipts on its effective categories - at the
   reviewed baseline the default is PO / `BSTYP='F'`; verify the effective mapping in Q1, do not use
   all categories and do not add `CATEGORY` as an extra compared key). Structural stops/orphans that
   lack a usable company/period/currency are counted separately, never silently dropped into a group.
2. Duplicate check on that set and on its normalized group keys:

```sql
-- Q2c: duplicate full receipt keys in the pre set (expect 0; export only the count).
SELECT COUNT(*) AS DUPLICATE_KEYS, COALESCE(SUM(N - 1), 0) AS EXTRA_ROWS
FROM (
  SELECT COUNT(*) AS N
  FROM JOD_TESTREF.TR_PO_HIST_EV H
  JOIN JOD_TESTREF.TR_LEDGER_EV L ON L.BUKRS = H.BUKRS
    AND L.EBELN = H.EBELN AND L.EBELP = H.EBELP
  WHERE H.VGABE = '1'
  GROUP BY H.BUKRS, H.EBELN, H.EBELP, H.ZEKKN, H.VGABE, H.GJAHR, H.BELNR, H.BUZEI
  HAVING COUNT(*) > 1
);
```

3. Five-keys proof (inside-session only): the five listed keys from the failing group must each be
   **present exactly once** in the pre set above and **removed exactly once** to reach the
   expected-counted set. Export only: `listed_in_pre_once` count (expect 5), `listed_missing` count
   (expect 0), `listed_duplicated_in_pre` count (expect 0). Never export the keys.
4. Both-directions key comparison between the expected-counted set and the app's counted set for the
   same kept load (anti-join each way inside HANA, company/client/source bound to `:load_id`'s load):
   export `common_keys`, `only_expected_keys`, `only_counted_keys`, `duplicate_keys`.
5. Money flags inside the session, exported as booleans only, per basis: counted-money equality at
   the approved precision. The app rule to preserve while measuring: DOCUMENT subtracts the known
   listed contribution once; LOCAL stays **count-only** while the LOCAL excluded contribution is not
   independently known (no PO-rate-derived LOCAL subtraction without a Finance decision). A zero-line
   group with a nonzero unexplained money residual is a money failure, not a pass.

Before/after cross-tab to fill per basis (DOCUMENT and LOCAL separately; one row per group, starting
with the failing group):

| Company | Month | Basis | Currency | Source pre count | Known listed key count | Source post / expected-counted | Actual counted | Keys only on either side | Duplicates | Missing listed keys | Count-match? | Independent counted-money match? |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| TODO | TODO | DOCUMENT | TODO | TODO | 5 (failing group) | TODO | TODO | TODO | TODO | TODO | TODO | TODO |
| TODO | TODO | LOCAL | TODO | TODO | TODO | TODO | TODO | TODO | TODO | TODO | TODO | TODO |

Reading the cross-tab: `source post = source pre - known listed` only if every listed key was in the
pre set exactly once. Any other result is classified in section F. Note that a listed row reconciled
on counted money is allowed; an unexplained counted-money residual is not, even when counts match.

## Section C - Shared PO net (Q3): A/B/C/D/E on the same FY2025 PO lines

The build-net failure (Committed first, then Open/Ageing/Lifecycle/PO Counts downstream of the same
net) is triaged with five named populations. Do not infer a code defect by elimination: equal counts
can hide different keys, and unequal counts can be grain, coverage, year, status, or mapping.

Definitions (fill the snapshot of each before comparing anything):

- **A - mapped configured net.** The relation the deployment actually maps to `committed_build` and,
  separately, to `open_build` (they are separate aliases; compare each on its own). Required shape
  from `load/controls.ts`: `company_code, basis, currency, count, total`, where `count`/`total` are
  the unsigned net count/total by company, basis, currency for the correct PO-document-date cohort.
  Record whether A is already post-exclusion or expects an adjustment; never loosen `reconcileRow` to
  accept a partly matching exclusion set.
- **B - old valued oracle.** The previously built oracle's valued lines for the FY2025 PO-document-date
  cohort: `TR_LEDGER` rows with `EXCL_REASON IS NULL` (the exclusion reasons are defined in
  `30-ledger.sql`: unknown category, negative net, no PO rate, history currency), equivalently the
  `TR_LINE_EXP` population the `CTL_*` views in `oracle-control-views.sql` were written over. Record
  its generation/snapshot.
- **C - refreshed valued cohort.** The same B definition recomputed on the refreshed snapshot (e.g.
  after an EKBE reload), kept side by side with B so key changes and history changes on the same
  in-cohort POs are visible. If no refreshed candidate exists, record C as `ABSENT` - do not
  substitute B.
- **E - event-based oracle projected onto the FY2025 PO line keys.** The event-basis population
  (`TR_PO_LINE_EV` / `TR_LEDGER_EV` / `TR_PO_HIST_EV` from `62-event-basis.sql`, which deliberately
  has **no** PO-date filter), restricted/projected onto exactly the same FY2025 PO line keys
  (company/PO/item, same client, PO document date in FY2025) as A/B/C/D, so it is comparable. E is a
  diagnostic projection only; the cohort measures stay cohort-based.
- **D - app canonical counts.** The app's canonical included-line count and listed-line count from the
  exact kept load, derived read-only (diagnostics view/instrumentation in the owner session), **not**
  inferred from persisted problem counts on a build that threw before writing them.

```sql
-- Q3a: kept PO lines vs oracle ledger lines, per company (adapt physical RAW names per Q1 TODO).
SELECT 'KEPT' AS SIDE, H.BUKRS, COUNT(*) AS PO_LINES
FROM <RAW_EKKO_physical> H
JOIN <RAW_EKPO_physical> I ON I.LOAD_ID = H.LOAD_ID AND I.SOURCE = H.SOURCE
  AND I.MANDT = H.MANDT AND I.EBELN = H.EBELN
JOIN <RAW_LOADS_physical> R ON R.LOAD_ID = H.LOAD_ID
  AND R.SOURCE = H.SOURCE AND R.CLIENT = H.MANDT
WHERE H.LOAD_ID = :load_id AND H.BEDAT BETWEEN '20250101' AND '20251231'
GROUP BY H.BUKRS
UNION ALL
SELECT 'ORACLE' AS SIDE, BUKRS, COUNT(*)
FROM JOD_TESTREF.TR_LEDGER
WHERE DOC_DATE BETWEEN '20250101' AND '20251231'
GROUP BY BUKRS;
```

```sql
-- Q3b: TR_LEDGER included/excluded per category and currency (both currencies, every category).
SELECT BUKRS, CATEGORY, COALESCE(EXCL_REASON,'INCLUDED') AS OUTCOME,
       CCY_DOC, CCY_LOCAL, COUNT(*) AS PO_LINES
FROM JOD_TESTREF.TR_LEDGER
WHERE DOC_DATE BETWEEN '20250101' AND '20251231'
GROUP BY BUKRS, CATEGORY, COALESCE(EXCL_REASON,'INCLUDED'), CCY_DOC, CCY_LOCAL;
```

Then inside the session, per company and per basis (DOCUMENT, LOCAL), for each pair among A, B, C, E, D:

- Key comparison on (company, PO, item) under the same client, both directions (anti-join): export
  `common`, `only_in_first`, `only_in_second`, `duplicates_in_first`, `duplicates_in_second`, and
  `listed_not_in_pre` (listed D keys absent from the A/pre population), plus per-group count-match
  and money-match booleans (money compared inside the session only, approved precision only).
- Verify the app's cohort/year selection and the loader's date edges before attributing anything to
  snapshot drift (handover pointers: `srv/po-ledger.ts` cohort selection, `load/plan.ts` fiscal-year
  and date edges - refresh line numbers on current main). Keep unknown periods separate; never insert
  them into FY2025. Same PO headers do not prove same history.

History split (`TR_PO_HIST_EV` as written below — all history events, whole-table and **not**
cohort-restricted: there is no cohort, company or PO join in Q3c, so its output is not the
matched-cohort split. Compare it in-session against the kept cohort from Q3a and export only the
compared counts):

```sql
-- Q3c: whole-table history shape of TR_PO_HIST_EV (all history events as written; no cohort join).
-- Columns VGABE, GJAHR, BUDAT, HSWAE, WAERS are as used in 30-ledger.sql / 62-event-basis.sql.
SELECT VGABE,
       SUM(CASE WHEN SUBSTRING(GJAHR,1,4) = SUBSTRING(BUDAT,1,4) THEN 1 ELSE 0 END) AS FISCAL_YEAR_EQ_POSTING_YEAR,
       SUM(CASE WHEN SUBSTRING(GJAHR,1,4) <> SUBSTRING(BUDAT,1,4) THEN 1 ELSE 0 END) AS FISCAL_YEAR_NE_POSTING_YEAR,
       SUM(CASE WHEN HSWAE IS NULL THEN 1 ELSE 0 END) AS HSWAE_NULL,
       SUM(CASE WHEN HSWAE IS NOT NULL AND TRIM(HSWAE) = '' THEN 1 ELSE 0 END) AS HSWAE_SPACES,
       SUM(CASE WHEN TRIM(COALESCE(HSWAE,'')) <> '' THEN 1 ELSE 0 END) AS HSWAE_PRESENT
FROM JOD_TESTREF.TR_PO_HIST_EV
GROUP BY VGABE;
```

Record the HSWAE present-split further inside the session: present-and-equal-to-company-currency vs
present-and-different (company currency from the independently verified company record, not from the
history row), and check invoice-history document currency (`WAERS` for `VGABE='2'`) separately.
Export counts and booleans only. A present-different split is a population/valuation question for
Finance, not a licence to substitute a rate.

A/B/C/D/E table to fill (one row per company per basis; add E beside B/C):

| Company | Basis | A count | B count | C count | E count | D included | D listed | Common A-B | Only A | Only B | Common B-C | Only B | Only C | Common A-E | Only A vs E | Only E vs A | Duplicates (per side) | Listed not in pre | Count-match? | Money-match? |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| TODO | DOCUMENT | TODO | TODO | TODO/ABSENT | TODO | TODO | TODO | TODO | TODO | TODO | TODO | TODO | TODO | TODO | TODO | TODO | TODO | TODO | TODO | TODO |
| TODO | LOCAL | TODO | TODO | TODO/ABSENT | TODO | TODO | TODO | TODO | TODO | TODO | TODO | TODO | TODO | TODO | TODO | TODO | TODO | TODO | TODO | TODO |

Only when row membership and counts agree but money still differs: investigate pricing/rounding
(including currency precision evidence) as a separate, named question. Regenerating a QAS comparison
reference is owner-controlled and conditional on this evidence; keep the old reference for comparison,
and never make production depend on a QAS oracle relation.

## Section D - Paid (Q4): class x month, and the event-cohort decision

```sql
-- Q4: app Paid lines vs oracle Paid, by company x month x class x basis x currency.
-- TODO first: confirm the physical app table name and month format in Q1; adapt as needed.
SELECT 'APP' AS SIDE, COMPANY_CODE, MONTH AS PERIOD, ENTRY_CLASS, BASIS, CURRENCY,
       COUNT(*) AS EVENTS
FROM <CORE_PAIDLINES_physical>
WHERE LOAD_ID = :load_id
GROUP BY COMPANY_CODE, MONTH, ENTRY_CLASS, BASIS, CURRENCY
UNION ALL
SELECT 'ORACLE' AS SIDE, BUKRS, SUBSTRING(PERIOD,1,4) || '-' || SUBSTRING(PERIOD,5,2),
       PAY_CLASS, BASIS, CCY, SUM(EVENTS)
FROM JOD_TESTREF.EXP_PAID
GROUP BY BUKRS, PERIOD, PAY_CLASS, BASIS, CCY;
```

Notes and required follow-ups:

- The checked-in `EXP_PAID` (`65-paid.sql`) computes only two classes. The app checks four. Record
  separately, per company/month/basis/currency, the four class labels the app produces:
  `VENDOR_PAYMENT`, `DOWN_PAYMENT`, `NON_CASH_21`, `UNCLASSIFIED`. Spelling is part of the check.
  Treat the old two-class oracle as incomplete, never as proof that the other two classes are zero.
  The four-class views (`CTL_PAID`, `CTL_PAID_CLASSES` in `66-paid-clearing.sql`) are recorded in Q1
  as present or absent; that file is marked NOT RUN in the repository, so do not assume they exist.
  A pass against 66-style classes proves the app code equals the stated rules, not that the rules are
  Finance-approved - the two clearing classes still need the owner's/Finance sign-off.
- Overall control rule (independent of the per-class check): **all class-event counts** contribute to
  the overall count, but **only the vendor-payment signed amount** contributes to the overall amount.
  Per-class signed-money booleans remain mandatory even if the vendor-payment headline agrees. Verify
  sign reversal, clearing/reversal deduplication, and source-company coverage; export booleans only.
- Period convention: use the oracle's `YYYYMM` or adapt explicitly after Q1; normalize before
  comparing and count duplicates after normalization. An empty app table after a failed or superseded
  attempt is not evidence the source is empty. Follow Q4 with the actually configured Paid relation
  and pre/post year-filter group counts (counts and booleans only).
- Follow with per-class count-match and signed-money-match booleans per company/month/basis/currency
  (fill-in table below). Source-company coverage is checked explicitly: a company absent from a side
  is recorded `ABSENT`, distinct from present-with-zero.

| Company | Month | Basis | Currency | Class | App events | Oracle events | Count-match? | Signed-money match? | Overall-count contribution | Overall-amount contribution |
|---|---|---|---|---|---|---|---|---|---|---|
| TODO | TODO | TODO | TODO | VENDOR_PAYMENT | TODO | TODO | TODO | TODO | TODO | TODO |
| TODO | TODO | TODO | TODO | DOWN_PAYMENT | TODO | TODO | TODO | TODO | TODO | TODO |
| TODO | TODO | TODO | TODO | NON_CASH_21 | TODO | TODO | TODO | TODO/ABSENT | TODO | TODO |
| TODO | TODO | TODO | TODO | UNCLASSIFIED | TODO | TODO | TODO | TODO/ABSENT | TODO | TODO |

Decision branch (business decision, not a filter tweak). Fiscal-year source selection and
clearing-event date are not interchangeable: the loader filters vendor items by source fiscal year,
while a clearing event's date (`AUGDT` / its clearing header) may fall in another year. Before any
Paid change, the owner/Finance decision must be recorded explicitly - **event-date FY reporting** or
**FY source-document cohort attribution** - demonstrated on these three cases, each shown to be
supplied by the chosen future load exactly once:

1. a FY2025 source item cleared in FY2026;
2. a FY2024 opening item cleared in FY2025;
3. a cross-year reversal of a payment.

Verify source keys (company, fiscal year, document, line - see `db/raw.cds` vendor-item layout),
fiscal/calendar semantics, and company coverage for the chosen branch first. Never simply remove the
year filter for all controls, and never drop app rows to align with old totals. **No filter change
until the decision and this proof exist.** Record the chosen branch and the three case outcomes
(counts/booleans only) in section G.

## Section E - DPC and Allocation feasibility (Q5)

### E1. DPC (down-payment chains)

Feasibility means: both independent inputs either exist with verified grain, or the slice stays held.

- Required company set: the companies the kept load covers. For each, record `dpc_counts` presence
  (shape from `load/controls.ts`: `company_code, chain_rows, document_rows, segment_rows`) and
  `dpc_fi` presence (logical fields `BUKRS, CURRENCY, POSTING_KEY, SP_GL_IND, SHKZG,
  AMT_DOCCUR_NET`). Per `docs/runbooks/oracle-as-control-source.md`, `EXP_DPC` holds chain amounts
  only, not these two sets; the counts must be what the loader keeps, and the FI detail must be at
  the actual contract grain.
- Distinguish three states per company and record them separately: relation/group **absent**,
  **present with verified zero** (independent evidence proves zero), and **present with rows**. A
  zero is explicit only with independent evidence; no placeholder FI totals, and absence of rows is
  never read as an expected count of zero.
- Confirm, before any verdict: which source, period, and opening/carry-over rules are sanctioned for
  both inputs, and that every company in `dpc_counts` has at least one `dpc_fi` row (a verified-zero
  company gets an explicit zero row from the independent source, not an invented one). All required
  company coverage, source counts, and the FI reconciliation must pass; test, in the follow-up slice,
  missing relation, missing company, independently verified zero vs missing group, and false FI match.
- Source tables for the counts are the TDPC tables in `db/raw.cds` (`SAPPCE_TDPC01/20/21`); their
  field evidence status is recorded in `docs/field-evidence.md` - do not treat shape alone as proof
  of the sanctioned selection. Until both independent inputs exist, DPC remains held.

| Company | Required? | dpc_counts state (absent / verified zero / rows) | Chain rows | Document rows | Segment rows | dpc_fi state | FI rows present? | All required checks pass? |
|---|---|---|---|---|---|---|---|---|
| TODO | TODO | TODO | TODO | TODO | TODO | TODO | TODO | TODO |

### E2. Allocation distributions

Classify kept EKKN account rows (same kept source/client, **eligible** PO-line population) using the
same precedence as the app/oracle: single assignment -> weight 1; percentages summing to 100 ->
percentage; else positive quantity total -> quantities; else value basis (see
`80-allocation-fiscal-payables.sql`, whose split skips a line whose total weight is zero - that is
**not** the same as a zero-weight row inside an otherwise positive split, and not an approval).

Inside the session, group account rows by company/PO/item and emit **per-company counts only** (no
keys, no weights, no shares) for each distribution branch:

| Company | Blank-weight rows/lines | Individual zero weight, positive total (lines) | All-zero total (lines) | Negative/mixed weights (lines) | Positive-only normal split (lines) | Lines with no account row | Equality flag | Conservation flag |
|---|---|---|---|---|---|---|---|---|
| TODO | TODO | TODO | TODO | TODO | TODO | TODO | TODO | TODO |

- `Blank` means the weight in the branch actually selected (percentage, quantity, or value, per the
  precedence above) is blank/NULL on the account row; count rows and lines separately.
- Equality/conservation flags are booleans computed inside the session at the approved precision
  (allocated shares sum back to the line amount, account-row coverage matches): export the flags and
  the counts above, nothing else.
- Keep the existing refusal exactly as is until an owner/Finance policy is recorded: **no** equal
  split, **no** normalization, **no** moving money to Unassigned, **no** inferred "skip all zeros or
  negatives" rule. If a policy is later approved, its slice must prove exact line conservation,
  rounding/remainder handling, G/L and account attribution, source account-row coverage, and visible
  listed treatment - and keep the existing refusal tests until superseded by that approved rule. An
  unexplained counted-money mismatch remains a hold.

## Section F - Decision tree: from outcome to implication to fix slice

Classify each failing group/slice with exactly one primary implication (the handover's labels:
missing control / wrong population / missing key / count mismatch / counted-money mismatch /
business decision). D2 gate throughout: listed rows alone never hold, but counts and counted money
are reconciled independently at the same grain; an unexplained counted-money mismatch holds
publication and keeps the last-good version live.

| Outcome (per group, per basis) | Implication | Fix slice that follows |
|---|---|---|
| Counts equal **and** counted money equal (independent side) | No defect on this group. Agreement, not proof of the business rule (an oracle restating the app's own rules passes by construction) | None for this group. Record the pass (counts/booleans) in section G; keep the independent benchmark for production layers |
| Counts equal, counted money differs | **Counted-money mismatch.** Membership is proven; valuation/sign/precision is not. Do not publish, do not round away, do not broaden tolerance, do not change a sign or refill a currency | Money slice only, after membership is proven: valuation basis (incl. any LOCAL rule - Finance decision if a PO-rate-derived subtraction is proposed), sign, currency handling, precision evidence. Synthetic mismatch tests that hold last-good |
| Counts differ **only by the listed keys** (each listed key present once in pre, removed once; expected-counted = pre - listed; no other key differences, no duplicates) | Control-population defect, not an app over-subtraction: the control was post-exclusion (or wrong grain/category), so the app subtracted listed rows a second time. For Received this means the pre-exclusion control contract (section B) | Received control slice: independent pre-exclusion control at company/posting-month/basis/currency after selecting sanctioned categories only; keep DOCUMENT subtract-once, LOCAL count-only until Finance decides; NULL/blank-document-currency rows keep count markers with no guessed amounts. Include the P1.3 synthetic reproduction without any actual documents, and the P1.5 tests: category contamination cannot leak; pre-exclusion control reconciles exactly once (post-exclusion control fails on double subtraction); repeated key cannot increase counts; missing key is not passed off as zero; blank marker carries no amount; LOCAL residual holds; positive case without residual passes; last-good unchanged on failure |
| Counts differ **otherwise** (keys only on one side, duplicates, missing listed keys, absent groups, wrong category/status/grain, snapshot/coverage mismatch) | Split by the cross-tabs: **missing key** when a listed/expected key is absent from the pre set; **wrong population** when the selection, cohort, category, year, client/source, or snapshot differs (sections A/C); **count mismatch** when keys agree in kind but counts/duplicates differ; **missing control** when the relation/group is absent and zero is not independently verified | Fix the named cause in its own slice: mapping/snapshot verification (A), key/coverage repair in the control definition (B/C), dedup at the correct composite key - never blind dedup of a source with a composite key - a missing control built independently (DPC/Paid classes), or a cohort/population correction proven on one pilot company before all companies. Never fabricate a zero |
| Relation absent / not verified (catalog privilege, uncreated view, unmapped alias) | **Missing control.** Absence proves nothing about the expected value | `HOLD` that control (section G). Build/provision it as its own owner-controlled step if still needed; do not substitute a near-miss relation and do not publish against a guessed mapping |

Additional branch rules:

- Paid-specific: a class-count or signed-amount difference with the event-cohort question unanswered
  is a **business decision** first (section D). No filter change until the decision and the
  three-case proof exist; only then a Paid filter/cohort slice with class-mismatch and sign-mismatch
  synthetic tests that hold last-good.
- Allocation-specific: a nonpositive-weight refusal is a **business decision** (section E2), not a
  workaround. No slice changes the split until the policy is recorded; then a conservation-proving
  slice, refusal tests kept until superseded.
- Shared-net-specific: B vs C differences on the same in-cohort keys point to a stale snapshot
  (wrong population over time); A vs B/C differences with C = B point to mapping (all keys compared
  in section C); either way, prove on one company on both bases before sweeping all companies, and
  keep the old reference. Next per-measure checks (monthly Committed coverage incl. true
  zero-eligible groups, Open progress, Ageing buckets, Lifecycle statuses, PO Counts canonical input
  then header/line controls) are separate slices after the shared net is proven.

## Section G - Recording template for #58, and when to stop

Copy one block per slice/measure and fill it with group keys, counts, and booleans only - no document
numbers, vendor names, amounts, totals, keys, shares, raw logs, or private configuration. Mark the
failure reason with exactly one of: missing control / wrong population / missing key /
count mismatch / counted-money mismatch / business decision.

```text
owner:
branch:
PR:
full head SHA:
required verify:
independent verdict at that head:
merge state:
kept-load scope verified? (yes/no + what was verified in Q1):
control relation / grain:
missing keys count:
duplicate keys count:
listed keys count / listed-not-in-pre count:
keys only on either side (counts):
count match? (per basis: yes/no/not assessed):
counted money match? (per basis: yes/no/not assessed):
overall Paid control (all class-event counts; vendor-payment signed amount only): (section D only)
DPC states per company (absent / verified zero / rows): (section E only)
Allocation branch counts per company (blank / zero-in-positive / all-zero / negative-mixed / positive-only): (section E only)
last-good unchanged on failure? (yes/no):
failure reason: missing control | wrong population | missing key | count mismatch | counted-money mismatch | business decision
blocker:
next action:
```

### When to stop

- Stop the affected slice (not the whole programme) and record `HOLD` when: a control relation or
  snapshot cannot be verified; metadata/permissions block Q1; the approved money precision or the
  Paid event-cohort rule or the Allocation policy is not recorded; or counts agree but counted money
  does not and the cause is not yet isolated. HOLD means last-good stays live and nothing is forced,
  hidden, rounded away, or zero-filled.
- Never guess: no guessed columns, tolerances, signs, currencies, rates, categories, or company
  coverage; no near-miss relation substituted for a missing control; no synthetic-only result claimed
  as a production finding. Synthetic tests prove code behaviour; only this owner-run evidence proves
  a QAS population.
- While a decision is outstanding, continue only safe, independent preparation (synthetic regressions,
  the next unblocked section above). For any proposed deploy/rebuild, report the exact SHA,
  independent approval, and the owner-side evidence still needed - only the owner authorizes running it.

## App-side read-only diagnostic (prepared, not authorized)

`load/diagnose-fy2025.ts` is the prepared app-side counterpart of sections B-E above: it compares the
**kept load** against the reference side from inside the deployed app's own database binding, so no
second human database login and no rebuild is needed. It lives in `load/` (not a new `scripts/`
folder) because that is this repository's convention for standalone process entries: `load/task.ts`
runs from the droplet root as `node load/task.ts ...`, and the SQL-text guard and typecheck already
cover `load/`. It is **prepared and synthetically verified only** (`test/fy2025-compare.test.js`,
synthetic data). **Live execution requires Mahesh's explicit authorization of this exact plan**;
nothing in this section authorizes running it, deploying it, or granting anything.

How it will eventually be run (one company, one year, one failing Received group at a time):

```
node load/diagnose-fy2025.ts --run <uuid> --company SA01 --year 2025
node load/diagnose-fy2025.ts --run <uuid> --company SA01 --year 2025 --period 2025-04 --currency GBP   # Q2 always reports both bases; there is no --basis flag
node load/diagnose-fy2025.ts --run <uuid> --company SA01 --year 2025 --sections q3   # one slice at a time
node load/diagnose-fy2025.ts --run <uuid> --company SA01 --year 2025 --out result.json
```

What it does, in order:

1. **Step 0 identity.** `--run` (a UUID, validated) must resolve to exactly one `jod.load.Runs` row;
   its `load_id` to exactly one `jod.raw.Loads` row (source/client), and the pinned company to
   exactly one `T001` row in that load. It prints `{run, load, source, client, year, company}` and
   **aborts on absence or ambiguity - there is no fallback to "latest" anywhere**.
2. **Step 0b probe.** Each reference relation the selected sections need (`TR_LEDGER`,
   `TR_PO_HIST_EV`, `TR_LEDGER_EV`, `EXP_PAID` in `JOD_TESTREF`) is probed with a bounded COUNT over
   no rows. `result.probe` reports **every** probed relation (`OK`/`BLOCKED`), not only failures.
   A failure is `BLOCKED` naming the exact relation (the [258]-style surface, e.g.
   `probe:TR_LEDGER_EV` when only that relation fails); it is never read as zero and no near-miss
   relation is substituted. `TR_LINE_EXP` is post-exclusion, so it is deliberately **not** used as
   the pre-exclusion cohort.
3. **Q3 first** (`--sections q3`): kept RAW cohort (EKKO `BEDAT` in the year + EKPO, pinned company,
   selected category - default `BSTYP=F`/PO, so a non-PO category cannot leak) vs the pre-exclusion
   `TR_LEDGER` cohort projected to the same company/PO/item keys: kept/reference distinct counts,
   common, kept-only, reference-only, duplicates per side, then the reference included/excluded
   split. The app's canonical ledger count is reported `unavailable` - this diagnostic runs no build.
4. **Q2 next** (`--sections q2`): for the known failing Received group (CLI defaults as shown by
   `--help`/`parseArgs`: `--period 2025-04`, `--currency GBP` for the DOCUMENT basis; the LOCAL basis
   uses the company currency from `T001.WAERS`; both bases are always reported and there is no
   `--basis` flag), the listed receipt keys for the exact run
   (`history_currency_mismatch` RunProblems, parsed in-process) are checked against the
   pre-exclusion reference set (`TR_PO_HIST_EV` joined `TR_LEDGER_EV`, selected category only):
   pre/listed/post counts, listed-once/missing/duplicate matches per basis, and separate
   DOCUMENT/LOCAL money-equality **booleans** (aggregates compared in-process, never exported).
   The LOCAL rule is unchanged: count-only subtraction, so a residual shows up as `moneyMatch: false`.
   Absent counted rows are reported `absent` with a null boolean, never as a zero match. A blank
   company currency (`T001.WAERS`) blocks the LOCAL basis as `BLOCKED` (step
   `q2:company-currency`, exit 2), never as a money mismatch — a missing privilege/relation/currency
   is blocked, not mismatched.
5. **Q4/Q5 minimal** (`--sections q4,q5`):
   - **Q4 scope is stated in the output (`event_month_in_load_year`): app `month` and oracle
     `PERIOD` are both filtered to the load year in SQL, so a FY2025 source item cleared in FY2026
     is out of scope on both sides and appears only in `appCrossYearEvents` /
     `oracleCrossYearEvents`, never as a false mismatch.** Absent is distinct from present-with-zero
     per class and per side (`appState`/`oracleState`/`perClass`): app absent + oracle absent is
     no coverage (`BLOCKED`, step `q4:no-coverage`, never a PASS on matched zeros), and an explicit
     oracle zero row against a missing app class is a `MISMATCH`. The old `EXP_PAID` computes only
     `VENDOR_PAYMENT`/`DOWN_PAYMENT`; `NON_CASH_21`/`UNCLASSIFIED` app classes are reported as
     coverage-unknown (`oracleState: 'not_computed'`, `uncoveredAppClasses`, `oracleCoverage:
     'partial'`) — missing classes are unknown coverage, not zero and not a count mismatch.
   - DPC configured-relation coverage per company (`rows` / `absent` / `verified_zero` - a zero is
     explicit only from a configured zero row, absence is never zero);
   - Allocation per-company counts by selected share basis (SINGLE/PERCENT/QUANTITY/VALUE) and
     zero/negative/blank/malformed reason, over the **eligible population only**: PO category
     (`BSTYP=F`) lines in `ACTIVE`/`DELETED` item state (the app allocation's selection,
     `srv/core-allocation.ts` `buildAllocationFromLoad`; state derived as in `srv/po-ledger.ts`), with the filters
     stated in `allocation.population` and `ineligibleLines` counted separately. `EKKN` rows are
     fetched batched by **distinct PO number**, never by item slice, so a PO straddling a batch
     boundary is never fetched twice. Aggregate counts only.

What it reads: `jod.load.Runs`, `jod.raw.Loads`, `jod.raw.T001`, `jod.raw.EKKO/EKPO/EKKN`,
`jod.load.RunProblems`, `jod.core.ReceivedEvents`, `jod.core.PaidLines`, the configured `dpc_counts`
relation (if configured), the configured `committed_build`/`open_build` relations and the read-only
PO ledger (Q6 only, see the Q6 section below), and the `JOD_TESTREF` reference relations above. It connects with
`cds.connect.to('db')` from the existing runtime configuration/binding only - it reads no credential
itself, loads only the `db` model, and **never starts the normal app startup path** (no
`srv/server.ts` bootstrap, no web endpoint).

What it never does: no writes anywhere (SELECT only; nothing is written to RAW/CORE/MART, no Run
Now, no publish, no grant change, last-good is undisturbed); no key or amount export (output is
group keys, counts, booleans and the exact blocked step); no full-year first probe (one company
slice, queries one at a time, each bounded by `--timeout-ms`, default 30000, range 1000-120000).

Bounded reads (PR #243 QUESTION): filters are pushed into SQL wherever the stored format is proven
— `BSTYP` on the header reads, `SUBSTR(DOC_DATE,1,4)`/`SUBSTR(PERIOD,1,4)` year filters and the
Q2 `SUBSTR(BUDAT,1,6)` period filter on the reference side, the `posting_date` range on counted
receipts, the `month` range on Paid lines, and PO-number blocks for `EKPO`/`EKKN`. Every
whole-company read is additionally capped at `ROW_CAP` (100,000 rows): one company in one year is a
few thousand PO lines/receipts (4,035 PO lines recorded for the default PO/ACTIVE selection in
`docs/test-evidence/sql/50-expected-po-side.sql`), so the cap is >20x the expected volume for one
company; a read exceeding it is `BLOCKED` (`<section>:row-cap`, `truncated: true`), never a silent
partial-population PASS. `EXP_PAID` is already grouped by period/class, so its row count is bounded
by periods × classes for the company.

Output is one value-free JSON object on stdout (and optionally `--out <file>`), with exit codes:
**0 PASS, 1 MISMATCH, 2 BLOCKED, 3 identity error** (bad arguments, unknown/ambiguous run or load,
or a company not in the kept load). `BLOCKED` carries `blockedStep` naming the exact step/relation
that could not be verified. If the bound runtime cannot read the reference side, that is the
reported result - the fallback is an owner-authorized aggregate-only run in the correct context,
not another rebuild.

## Q6 - control-aggregation comparison (opt-in section, prepared not authorized)

Q6 exists because the app-side diagnostic proved Q3 membership exactly equal for SA01 (kept
15,772 = reference 15,772, no diffs) while the shared PO build net controls still differ - so the
mismatch sits in what the mapped control aggregates (amounts/grain/sign), not in missing PO rows.
Q6 compares those aggregations directly. It is **opt-in**: `--sections q6` only. The default
sections stay `q3,q2,q4,q5`, so default runs stay short and unchanged.

```
node load/diagnose-fy2025.ts --run <uuid> --company SA01 --year 2025 --sections q6
```

**Live execution needs authorization.** Preparing and synthetically verifying Q6 authorizes no live
run: a live run needs Mahesh's explicit authorization of this exact plan, as for every other section
above. Nothing here runs it.

What Q6 reads (SELECT only, one company, the identity/ROW_CAP/timeout rules above reused):

- The configured `committed_build` and `open_build` relations, through the same `ControlSource` the
  measures use - `configuredControls(cds.env.jod.load.controls)` from `load/controls.ts`, which is
  exactly `runConfig().controls` (`srv/run-service.ts:15-22`). No relation name is hardcoded in the
  diagnostic; an unconfigured control is `BLOCKED` (`q6:committed_build` / `q6:open_build`), never a
  zero comparison. For each control it also reports the relation's row count and the number of
  distinct group keys (counts only; the relation name never leaves the process).
- The app canonical unsigned-net groups for the company, from the read-only PO ledger
  (`srv/po-ledger.ts`, the valued lines both builds verify), aggregated exactly as the build-control
  checks aggregate: per ledger line, per DOCUMENT/LOCAL leg, count +1 and total += the unsigned net
  (`srv/measures/committed.ts:132-142` and the identical net aggregation at
  `srv/measures/openCommitment.ts:161-175`).

What it compares, per (company, basis, currency) group - internally only - and then reports as
booleans and counts per basis (`groups`, `countsEqualGroups`, `amountsEqualGroups`,
`signOnlyGroups`, `controlOnlyGroups`, `appOnlyGroups`, plus `countsEqual`/`amountsEqual`
booleans): counts equal, amounts exactly equal (exact decimal compare like `sameAmount`), present
on one side only, and sign-only differences (absolute values equal, signs differ). It reports the
comparison twice: **pre-cohort** (all of the company's groups, both sides) and **post-cohort**
(both sides restricted to the documented app cohort - document year = load year, category = the
selected category, default PO). A mapped `period` is year-filtered by `controlRows` and dropped
upstream, so it is absent on the control side; an **unmapped** `period` is absent without any
year filtering, and an unmapped `category` is simply unknown. Absent cohort fields are unknown
and pass through, never guessed - so the documented "document year = load year" restriction
holds on the control side only when `period` is mapped or the relation is itself year-scoped.
A control that carries other categories/periods
shows up pre-cohort and disappears post-cohort, which is exactly the grain/contamination question
Q6 was built to answer. The section verdict is `MISMATCH` (exit 1) when either comparison is not
fully equal for any basis/control, `BLOCKED` (exit 2) when a control is unconfigured or neither
side has any group for a control, and `PASS` only when both comparisons fully match.

Canonical-grain contract: Q6 aggregates to the app's canonical grain (company, basis, currency)
by **summing** any extra mapped dimensions (e.g. a mapped `category`) that split one canonical
group; duplicate canonical keys after that summing are still counted and reported (the
`summaries` group counts, and `relationRows` vs `distinctGroupKeys` in the section output).
Note the build differs: `verifyControls` rejects duplicate expected keys, so a control exposing
extra keys is aggregated here but would be refused by the build.

Listed-rows contract: Q6 compares the app's **raw counted lines** only - no listed-row
adjustments or markers are applied. A `MISMATCH` may therefore be explained by listed rows
(e.g. a mapped control relation that still includes listed lines such as a negative net or a
blank PO currency) even where the measure's own check passes by adjustment. Cross-check with
Q2 and the exception/listed counts before concluding a control defect.

Value-free contract (stricter than the other sections): Q6 output prints only the company code
(e.g. `SA01`), basis names, counts and booleans. It never prints a control amount, a currency, a
category-split amount, or any document key - group keys stay inside the process and only their
comparison outcomes leave it. Amounts are compared in-process at exact decimal precision; no
tolerance is invented.
