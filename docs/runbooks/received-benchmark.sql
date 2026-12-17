-- received-benchmark.sql: independent SAP PO-history benchmark for ONE Received group.
--
-- Status: NOT RUN by any agent. Owner-authorized, read-only DBX session only. SELECT only: no
-- writes, no DDL, no deploy, no reload, no publication, no rule change. Nothing here is applied
-- fact and nothing here changes the app, the oracle or the control mappings.
--
-- Target: ONE company / posting month / PO category group, both bases:
--   DOCUMENT (the PO document-currency group, e.g. the #58 held group <COMPANY>/<MONTH>/<DOC_CCY>)
--   and LOCAL (the company currency from T001 for the same group; LOCAL stays count-only by rule
--   and is reported separately).
-- It answers "which side is right?" for an unexplained counted-money residual under D2:
--   (a) independent SAP PO-history valuation (recomputed here from <SRC>.EKKO/EKPO/EKBE plus
--       T001/TCURF/TCURX, using the approved Received rule),
--   (b) the reference oracle value stored in <REF>.TR_PO_HIST_EV (pre-exclusion, and the
--       post-exclusion split from <REF>.TR_LEDGER_EV); <REF>.EXP_RECEIVED_EV_PRE is optional in
--       STEP 0c because that view is NOT APPLIED,
--   (c) the app's counted rows (<APP>.JOD_CORE_RECEIVEDEVENTS) plus its listed exception amounts
--       (<APP>.JOD_LOAD_RUNPROBLEMS; document leg only, LOCAL count-only by rule).
--
-- Placeholders (owner substitutes before running; no real value is stored in this file):
--   <SRC>   = SAP source schema visible read-only to the owner session (EKKO/EKPO/EKBE/T001/
--             TCURF/TCURX; the pilot copy schema, e.g. the one the reference tables were built from)
--   <REF>   = reference oracle schema (TR_PO_HIST_EV, TR_PO_LINE_EV, TR_LEDGER_EV;
--             EXP_RECEIVED_EV_PRE optional)
--   <APP>   = app container schema holding the CAP tables. Physical names in this file are the
--             usual CAP mapping (JOD_CORE_RECEIVEDEVENTS, JOD_LOAD_RUNPROBLEMS; "Unverified" in the
--             repo): confirm with STEP 0a and adapt once. <APP> and <SRC> may be different schemas.
--   <CLIENT> = SAP client (3 digits, e.g. the kept load's client; never a credential)
--   <COMPANY> = company code (4 chars), e.g. SA01
--   <YEAR> = fiscal year (YYYY) of the kept load, e.g. 2025 (TR_PO_HIST_EV single-year scope)
--   <MONTH> = posting month YYYYMM, e.g. 202504
--   <CATEGORY_CODE> = selected BSTYP, default 'F' (PO) -- must match the run's effective categories
--   <CATEGORY> = its reference label, 'PO' for BSTYP 'F' (F<->PO, K<->CONTRACT, L<->SCHEDULING_AGREEMENT)
--   <DOC_CCY> = DOCUMENT currency group under test (3 chars), e.g. GBP
--   <LOAD_ID> = the kept load's load_id (from the exact run; never "latest")
--   <RUN_ID>  = the exact run_id whose listed exceptions (RunProblems) are compared
-- LOCAL currency is never a placeholder: it is read from <SRC>.T001 for <COMPANY>.
--
-- Bounds (documented row caps; aggregate per group; never a full table through a screen):
--   * STEP 0a catalog check: LIMIT 200 rows.
--   * STEP 0b identity/preflight: one row (scalar COUNTs, one client/company/month/category).
--   * STEP 0c optional pre-exclusion view read: LIMIT 10 rows (one row per basis/currency).
--   * Main benchmark: every source/reference/app read is filtered by one client, one company,
--     one posting month and one PO category; expected volume is one company-month slice (the #58
--     SA01/2025-04 LOCAL pre group had 959 receipt rows; the internal event frame is ~<=1,000
--     receipts; no raw rows are returned). TCURX is the tiny fixed currency-decimals table; TCURF
--     is filtered to MANDT + KURST='M'. app_listed_raw is capped at LIMIT 500 records (expected
--     ~5 for the #58 group; a cap hit means the script is not applicable to that run). The final
--     result is one row per (basis, metric) (~2 x ~90 rows) capped at LIMIT 200. The reference
--     tables are aggregated inside HANA with BUKRS/CATEGORY/PERIOD and GJAHR predicates pushed in;
--     only aggregate rows leave the session, never a row export.
--   * No document numbers, PO numbers, supplier names or row-level keys are selected in any
--     output of this script: only group keys, counts, booleans and in-session aggregate amounts.
--     Amounts returned here are for in-session comparison only. NEVER paste an amount, a total, a
--     document or receipt key into issue #58, a PR, a commit or a chat. Record only the group
--     keys (company, month, basis, currency), counts and booleans (runbook section G).
--
-- Term mapping (app formula -> reference formula -> difference hypothesis tested):
--   Population | App: EKBE VGABE='1' and BUDAT month, joined to EKKO/EKPO of the kept load,
--       BSTYP in selected categories (default F); ledger 'unknown category' excluded; blank PO
--       currency / no rate / history currency LISTed per receipt
--       (srv/core-received.ts:128-261; docs/measures/received.md R8-R9)
--       | Reference: TR_PO_HIST_EV VGABE='1', EKBE GJAHR=<YEAR> (not BUDAT-filtered at build),
--       TR_PO_LINE_EV category, EXP_RECEIVED_EV post-exclusion via TR_LEDGER_EV.EXCL_REASON IS NULL
--       (docs/test-evidence/sql/62-event-basis.sql:13-81)
--       | Hypothesis: double subtraction (post-exclusion control minus listed again), whole-line
--       vs per-receipt exclusion, category/year scope, snapshot membership.
--   Document value | App: ROUND_HALF_UP(BPMNG x (NETPR shifted by 2-DDEC) / PEINH, DDEC), sign
--       SHKZG S=+1 H=-1; DDEC from TCURX, complete-TCURX check (srv/measures/received.ts:47-57,
--       84-123; srv/core-received.ts:205-216)
--       | Reference: sign x ROUND(BPMNG x (NETPR x DFACT) / PEINH, DDEC, ROUND_HALF_UP),
--       DFACT = POWER(10,2-CURRDEC) default 2 decimals/1 factor (62-event-basis.sql:14-39,44-53)
--       | Hypotheses: PEINH scaling (ignored, 100 vs 1, invalid), TCURX/DFACT scaling
--       (CURRDEC != 2, missing TCURX currency/default), rounding/order of operations.
--   Local value | App: same currency -> document value (unused WKURS ignored); else EKKO-WKURS
--       and TCURF KURST='M' valid for PO date (GDATU inverted, latest valid_from <= BEDAT, tie
--       STOP): direct ROUND_HALF_UP(doc x WKURS x TFACT / FFACT, LDEC), indirect
--       ROUND_HALF_UP(doc x TFACT / (-WKURS x FFACT), LDEC)
--       (srv/measures/received.ts:136-156; srv/core-received.ts:221-238)
--       | Reference: identical branches on the rounded GR_DOC; TR_TCURF from TCURF KURST='M'
--       with ROW_NUMBER over VALID_FROM <= DOC_DATE, no tie STOP (00-ref-tables.sql:15-17;
--       62-event-basis.sql:25-29,47-53)
--       | Hypotheses: PO-date TCURF vs posting-date (BUDAT) TCURF ("PO rate vs document rate");
--       EKBE stored WRBTR/DMBTR posted value (diagnostic only, never a valuation fallback) vs
--       PO-rate value; HSWAE currency mismatch.
--   Sign | App: SHKZG S adds, H subtracts both amounts; other value STOPs (received.ts:96-97,117,
--       130,159-162) | Reference: CASE SHKZG='S' THEN 1 ELSE -1, any non-S acts as -1
--       (62-event-basis.sql:45,48) | Hypothesis: sign of returns (H) and invalid SHKZG.
--   History currency (HSWAE) | App: per receipt, HSWAE blank or <> T001 company currency LISTs
--       that receipt (core-received.ts:239); invoice currency (VGABE=2) is not read for receipts
--       | Reference: TR_LEDGER_EV BAD = any VGABE 1/2 row with HSWAE <> CCY_LOCAL or VGABE='2'
--       WAERS <> CCY_DOC, then excludes the WHOLE PO line from EXP_RECEIVED_EV
--       (62-event-basis.sql:60-70); SQL NULL HSWAE is not counted by <> (blank string is)
--       | Hypotheses: HSWAE history-currency whole-line exclusion vs per-receipt listing; NULL
--       HSWAE blind spot in the oracle's <>; VGABE=2 invoice currency dropping a good receipt
--       line; negative-net whole-line exclusion (app ignores it for receipts, R8).
--   Listed vs pre/post | App: expects a PRE-exclusion control; DOCUMENT subtracts listed
--       amount_document once, LOCAL subtracts one line only and never money; blank PO currency
--       is a count-only UNVALUED/XXX marker on both sides (srv/received-exceptions.ts:130-194)
--       | Reference: EXP_RECEIVED_EV is POST-exclusion; EXP_RECEIVED_EV_PRE (NOT APPLIED) is the
--       pre-exclusion view; its LOCAL branch keeps listed receipts' GR_LOCAL in the LOCAL total
--       (docs/test-evidence/sql/apply/EXP_RECEIVED_EV_PRE.sql:159-209) | Hypotheses: double
--       subtraction (listed present in post control; over-subtracts counts/money); LOCAL
--       counted-money residual explained by the listed receipts' local money left in the pre
--       total under the count-only rule (expected hold, not a valuation defect).
--   EKBE stored diagnostic | WRBTR (document) and DMBTR (local) shifted by their currency's
--       TCURX factor are shown ONLY as a diagnostic comparator for the "document rate vs PO rate"
--       question. They are never used as a fallback valuation (rule R1).
--
-- Interpretation guide (inside the session, amounts never leave):
--   * Compare SRC_IND_* (independent) with REF_* (stored oracle) and APP_* (app counted +
--     listed): flags FLAG_IND_PRE_EQUALS_REF_PRE, FLAG_APP_COUNTED_EQUALS_IND and
--     FLAG_APP_COUNTED_EQUALS_REF_POST say which two sides agree.
--   * H1 (double subtraction): LISTED_IN_REF_POST_LINES > 0 (listed keys still in the post
--     control -> subtracting them again over-subtracts) and FLAG_LISTED_IN_REF_POST; compare
--     REF_POST_* with RECON_DELTA_USING_REF_POST (post minus listed minus app: a residual equal
--     to minus APP_LISTED_DOC_AMOUNT is the double-subtraction signature) and with
--     RECON_DELTA_USING_REF_PRE.
--   * H2 (HSWAE line): OWN_HSWAE_* counts, LINE_BAD_REF_* (whole-line exclusion in the reference),
--     LINE_BAD_REF_GR_OWN_OK_EVENTS (good receipts the out-of-date line rule would drop while
--     the app counts them), LINE_BAD_ONLY_VGABE2_LINES, OWN_HSWAE_NULL_LINES, NEG_NET_*.
--   * H3 (PO rate vs document rate): TCURF_BUDAT_* (TCURF valid on BUDAT vs BEDAT),
--     DIAG_STORED_AMOUNT and IND_MINUS_DIAG_DELTA, EKBE_WAERS_DIFF_EVENTS, EKBE_HSWAE_DIFF.
--   * H4 (PEINH/TCURX): PEINH_*, DOC/LOCAL_TCURX_MISSING_EVENTS, DOC/LOCAL_DECIMALS_NE_2_EVENTS,
--     IND_COUNTED_NO_PEINH_DELTA, IND_COUNTED_NO_TCURX_DELTA and the FLAG_APP_DELTA_EQUALS_*
--     booleans.
--   * H5 (sign of returns): H_RECEIPTS, H_ABS_AMOUNT, UNSIGNED_MINUS_SIGNED_IND,
--     FLAG_APP_DELTA_EQUALS_SIGN_FLIP.
--   * LOCAL: FLAG_LOCAL_COUNTED_EQUALS_IND and FLAG_LOCAL_RESIDUAL_EXPLAINED_BY_LISTED decide
--     whether LOCAL is a counted-money defect or only the approved count-only listed residual.
--     A nonzero unexplained residual still holds the measure (D2); nothing here changes a rule.

-- =====================================================================================
-- STEP 0a: metadata preflight (bounded LIMIT 200). Confirms the physical table/view names.
-- =====================================================================================
SELECT SCHEMA_NAME, TABLE_NAME, 'TABLE' AS KIND
FROM SYS.TABLES
WHERE SCHEMA_NAME IN ('<SRC>', '<REF>', '<APP>')
  AND TABLE_NAME IN ('T001', 'TCURX', 'TCURF', 'EKKO', 'EKPO', 'EKBE',
                     'TR_PO_HIST_EV', 'TR_PO_LINE_EV', 'TR_LEDGER_EV', 'EXP_RECEIVED_EV',
                     'EXP_RECEIVED_EV_PRE', 'JOD_CORE_RECEIVEDEVENTS', 'JOD_LOAD_RUNPROBLEMS')
UNION ALL
SELECT SCHEMA_NAME, VIEW_NAME, 'VIEW' AS KIND
FROM SYS.VIEWS
WHERE SCHEMA_NAME IN ('<SRC>', '<REF>', '<APP>')
  AND VIEW_NAME IN ('TR_PO_HIST_EV', 'TR_PO_LINE_EV', 'TR_LEDGER_EV', 'EXP_RECEIVED_EV',
                    'EXP_RECEIVED_EV_PRE')
ORDER BY 1, 2
LIMIT 200;

-- =====================================================================================
-- STEP 0b: identity and group preflight (one row). Stop if COMPANY_ROWS <> 1 or the group count
-- is 0; a blank LOCAL_CCY blocks the LOCAL basis. This reads only the target month/company slice.
-- =====================================================================================
SELECT
  (SELECT COUNT(*) FROM <SRC>.T001 WHERE MANDT = '<CLIENT>' AND BUKRS = '<COMPANY>') AS COMPANY_ROWS,
  (SELECT MAX(WAERS) FROM <SRC>.T001 WHERE MANDT = '<CLIENT>' AND BUKRS = '<COMPANY>') AS LOCAL_CCY,
  (SELECT COUNT(*)
     FROM <SRC>.EKBE h
     JOIN <SRC>.EKKO k ON k.MANDT = h.MANDT AND k.EBELN = h.EBELN
     JOIN <SRC>.EKPO p ON p.MANDT = h.MANDT AND p.EBELN = h.EBELN AND p.EBELP = h.EBELP
     WHERE h.MANDT = '<CLIENT>' AND h.VGABE = '1' AND SUBSTRING(h.BUDAT, 1, 6) = '<MONTH>'
       AND k.BUKRS = '<COMPANY>' AND k.BSTYP = '<CATEGORY_CODE>') AS SOURCE_GR_EVENTS_IN_GROUP,
  (SELECT COUNT(*)
     FROM <SRC>.EKBE h
     JOIN <SRC>.EKKO k ON k.MANDT = h.MANDT AND k.EBELN = h.EBELN
     JOIN <SRC>.EKPO p ON p.MANDT = h.MANDT AND p.EBELN = h.EBELN AND p.EBELP = h.EBELP
     WHERE h.MANDT = '<CLIENT>' AND h.VGABE = '1' AND SUBSTRING(h.BUDAT, 1, 6) = '<MONTH>'
       AND k.BUKRS = '<COMPANY>' AND k.BSTYP = '<CATEGORY_CODE>'
       AND k.WAERS = '<DOC_CCY>') AS SOURCE_GR_EVENTS_DOC_CCY
FROM DUMMY;

-- =====================================================================================
-- STEP 0c (OPTIONAL): reference pre-exclusion view, ONLY if STEP 0a shows
-- EXP_RECEIVED_EV_PRE exists (that view is NOT APPLIED in the repository). Skip if absent.
-- The main benchmark below uses TR_PO_HIST_EV directly, so it works without this view.
-- =====================================================================================
-- SELECT BUKRS, PERIOD, BASIS, CCY, LINES, AMOUNT, HIST_CURR_LINES, NO_RATE_LINES, BLANK_DOC_LINES
-- FROM <REF>.EXP_RECEIVED_EV_PRE
-- WHERE BUKRS = '<COMPANY>' AND PERIOD = '<MONTH>'
-- ORDER BY BASIS, CCY
-- LIMIT 10;

-- =====================================================================================
-- STEP 1: the independent benchmark (single read-only SELECT; returns one row per basis/metric).
-- Amounts are in-session comparison only; never export or record them.
-- =====================================================================================
WITH
co AS (
  SELECT BUKRS, WAERS AS LOCAL_CCY
  FROM <SRC>.T001
  WHERE MANDT = '<CLIENT>' AND BUKRS = '<COMPANY>'
),
tcurx_norm AS (
  SELECT CURRKEY,
         CASE WHEN CURRDEC BETWEEN 0 AND 9 THEN CURRDEC ELSE 2 END AS DDEC,
         CASE WHEN CURRDEC IS NULL OR CURRDEC < 0 OR CURRDEC > 9 THEN 1 ELSE 0 END AS CURRDEC_INVALID,
         CASE CURRDEC
           WHEN 0 THEN CAST(100 AS DECIMAL(20,10))
           WHEN 1 THEN CAST(10 AS DECIMAL(20,10))
           WHEN 2 THEN CAST(1 AS DECIMAL(20,10))
           WHEN 3 THEN CAST(0.1 AS DECIMAL(20,10))
           WHEN 4 THEN CAST(0.01 AS DECIMAL(20,10))
           WHEN 5 THEN CAST(0.001 AS DECIMAL(20,10))
           WHEN 6 THEN CAST(0.0001 AS DECIMAL(20,10))
           WHEN 7 THEN CAST(0.00001 AS DECIMAL(20,10))
           WHEN 8 THEN CAST(0.000001 AS DECIMAL(20,10))
           WHEN 9 THEN CAST(0.0000001 AS DECIMAL(20,10))
           ELSE CAST(1 AS DECIMAL(20,10))
         END AS FACT
  FROM <SRC>.TCURX
),
bases AS (
  SELECT 'DOCUMENT' AS BASIS, '<DOC_CCY>' AS CCY FROM co
  UNION ALL
  SELECT 'LOCAL' AS BASIS, c.LOCAL_CCY FROM co c
),
gr_keys AS (
  SELECT DISTINCT h.EBELN, h.EBELP
  FROM <SRC>.EKBE h
  JOIN <SRC>.EKKO k ON k.MANDT = h.MANDT AND k.EBELN = h.EBELN
  WHERE h.MANDT = '<CLIENT>' AND h.VGABE = '1'
    AND SUBSTRING(h.BUDAT, 1, 6) = '<MONTH>'
    AND k.BUKRS = '<COMPANY>' AND k.BSTYP = '<CATEGORY_CODE>'
),
po_lines AS (
  SELECT p.EBELN, p.EBELP,
         k.WAERS AS DOC_CCY, c.LOCAL_CCY, k.WKURS, k.BEDAT AS PO_DATE,
         p.NETPR, p.NETWR, p.PEINH,
         COALESCE(td.DDEC, 2) AS DDEC,
         COALESCE(tl.DDEC, 2) AS LDEC,
         COALESCE(td.FACT, CAST(1 AS DECIMAL(20,10))) AS DOC_FACT,
         COALESCE(tl.FACT, CAST(1 AS DECIMAL(20,10))) AS LOCAL_FACT,
         CASE WHEN td.CURRKEY IS NULL THEN 1 ELSE 0 END AS DOC_TCURX_MISSING,
         CASE WHEN tl.CURRKEY IS NULL THEN 1 ELSE 0 END AS LOCAL_TCURX_MISSING,
         COALESCE(td.CURRDEC_INVALID, 0) AS DOC_CURRDEC_INVALID,
         COALESCE(tl.CURRDEC_INVALID, 0) AS LOCAL_CURRDEC_INVALID
  FROM gr_keys g
  JOIN <SRC>.EKKO k ON k.MANDT = '<CLIENT>' AND k.EBELN = g.EBELN
  JOIN <SRC>.EKPO p ON p.MANDT = '<CLIENT>' AND p.EBELN = g.EBELN AND p.EBELP = g.EBELP
  JOIN co c ON c.BUKRS = k.BUKRS
  LEFT JOIN tcurx_norm td ON td.CURRKEY = k.WAERS
  LEFT JOIN tcurx_norm tl ON tl.CURRKEY = c.LOCAL_CCY
),
tcurf_src AS (
  SELECT FCURR, TCURR,
         CAST(FFACT AS DECIMAL(20,4)) AS FFACT,
         CAST(TFACT AS DECIMAL(20,4)) AS TFACT,
         (99999999 - TO_INTEGER(GDATU)) AS VALID_FROM
  FROM <SRC>.TCURF
  WHERE MANDT = '<CLIENT>' AND KURST = 'M'
),
tcurf_pick AS (
  SELECT pl.EBELN, pl.EBELP, t.FFACT, t.TFACT, t.VALID_FROM,
         ROW_NUMBER() OVER (PARTITION BY pl.EBELN, pl.EBELP ORDER BY t.VALID_FROM DESC) AS RN,
         COUNT(*) OVER (PARTITION BY pl.EBELN, pl.EBELP, t.VALID_FROM) AS TIE_COUNT
  FROM po_lines pl
  JOIN tcurf_src t ON t.FCURR = pl.DOC_CCY AND t.TCURR = pl.LOCAL_CCY
                  AND t.VALID_FROM <= TO_INTEGER(pl.PO_DATE)
  WHERE pl.DOC_CCY IS NOT NULL AND TRIM(pl.DOC_CCY) <> ''
    AND pl.LOCAL_CCY IS NOT NULL AND TRIM(pl.LOCAL_CCY) <> ''
    AND pl.DOC_CCY <> pl.LOCAL_CCY
),
tc_latest AS (
  SELECT EBELN, EBELP, FFACT, TFACT, VALID_FROM, TIE_COUNT
  FROM tcurf_pick
  WHERE RN = 1
),
line_bad AS (
  SELECT pl.EBELN, pl.EBELP,
         MAX(CASE WHEN (h2.HSWAE IS NOT NULL AND h2.HSWAE <> pl.LOCAL_CCY)
                    OR (h2.VGABE = '2' AND h2.WAERS IS NOT NULL AND h2.WAERS <> pl.DOC_CCY)
                  THEN 1 ELSE 0 END) AS LINE_BAD_REF,
         MAX(CASE WHEN h2.VGABE = '1'
                   AND h2.HSWAE IS NOT NULL AND h2.HSWAE <> pl.LOCAL_CCY
                  THEN 1 ELSE 0 END) AS LINE_BAD_BY_GR,
         MAX(CASE WHEN h2.VGABE = '2'
                   AND ((h2.HSWAE IS NOT NULL AND h2.HSWAE <> pl.LOCAL_CCY)
                     OR (h2.WAERS IS NOT NULL AND h2.WAERS <> pl.DOC_CCY))
                  THEN 1 ELSE 0 END) AS LINE_BAD_BY_VGABE2,
         MAX(CASE WHEN h2.VGABE = '1' AND h2.HSWAE IS NULL THEN 1 ELSE 0 END) AS LINE_HAS_NULL_HSWAE_GR
  FROM po_lines pl
  JOIN <SRC>.EKBE h2 ON h2.MANDT = '<CLIENT>' AND h2.EBELN = pl.EBELN AND h2.EBELP = pl.EBELP
  WHERE h2.VGABE IN ('1', '2') AND h2.GJAHR = '<YEAR>'
  GROUP BY pl.EBELN, pl.EBELP
),
ev_raw AS (
  SELECT h.EBELN, h.EBELP, h.ZEKKN, h.GJAHR, h.BELNR, h.BUZEI,
         h.BUDAT, h.SHKZG, h.BPMNG, h.WAERS AS EKBE_WAERS, h.HSWAE, h.WRBTR, h.DMBTR,
         pl.DOC_CCY, pl.LOCAL_CCY, pl.WKURS, pl.PO_DATE, pl.NETPR, pl.NETWR, pl.PEINH,
         pl.DDEC, pl.LDEC, pl.DOC_FACT, pl.LOCAL_FACT,
         pl.DOC_TCURX_MISSING, pl.LOCAL_TCURX_MISSING,
         pl.DOC_CURRDEC_INVALID, pl.LOCAL_CURRDEC_INVALID,
         tc.FFACT AS FFACT, tc.TFACT AS TFACT, COALESCE(tc.TIE_COUNT, 0) AS TCURF_TIE,
         COALESCE(lb.LINE_BAD_REF, 0) AS LINE_BAD_REF,
         COALESCE(lb.LINE_BAD_BY_GR, 0) AS LINE_BAD_BY_GR,
         COALESCE(lb.LINE_BAD_BY_VGABE2, 0) AS LINE_BAD_BY_VGABE2,
         COALESCE(lb.LINE_HAS_NULL_HSWAE_GR, 0) AS LINE_HAS_NULL_HSWAE_GR,
         COALESCE(tw.FACT, CAST(1 AS DECIMAL(20,10))) AS EKBE_DOC_FACT,
         COALESCE(th.FACT, CAST(1 AS DECIMAL(20,10))) AS EKBE_LOC_FACT,
         CASE WHEN h.WAERS IS NULL OR TRIM(h.WAERS) = '' THEN 1 ELSE 0 END AS EKBE_WAERS_BLANK,
         CASE WHEN h.HSWAE IS NULL THEN 1 ELSE 0 END AS OWN_HSWAE_NULL,
         CASE WHEN h.HSWAE IS NULL OR TRIM(h.HSWAE) = '' THEN 1 ELSE 0 END AS OWN_HSWAE_BLANK,
         CASE WHEN h.HSWAE IS NOT NULL AND TRIM(h.HSWAE) <> ''
                   AND h.HSWAE <> pl.LOCAL_CCY THEN 1 ELSE 0 END AS OWN_HSWAE_DIFF
  FROM po_lines pl
  JOIN <SRC>.EKBE h ON h.MANDT = '<CLIENT>' AND h.EBELN = pl.EBELN AND h.EBELP = pl.EBELP
       AND h.VGABE = '1' AND SUBSTRING(h.BUDAT, 1, 6) = '<MONTH>'
  LEFT JOIN tc_latest tc ON tc.EBELN = pl.EBELN AND tc.EBELP = pl.EBELP
  LEFT JOIN line_bad lb ON lb.EBELN = pl.EBELN AND lb.EBELP = pl.EBELP
  LEFT JOIN tcurx_norm tw ON tw.CURRKEY = h.WAERS
  LEFT JOIN tcurx_norm th ON th.CURRKEY = h.HSWAE
),
ev1 AS (
  SELECT er.*,
         CASE WHEN er.DOC_CCY IS NULL OR TRIM(er.DOC_CCY) = '' THEN 1 ELSE 0 END AS DOC_BLANK,
         CASE WHEN er.WKURS IS NULL OR er.WKURS = 0 THEN 1 ELSE 0 END AS RATE_MISSING,
         CASE WHEN er.FFACT IS NULL OR er.TFACT IS NULL OR er.FFACT <= 0 OR er.TFACT <= 0
              THEN 1 ELSE 0 END AS TCURF_MISSING,
         CASE WHEN er.FFACT IS NOT NULL AND er.TFACT IS NOT NULL
                   AND (er.FFACT <= 0 OR er.TFACT <= 0) THEN 1 ELSE 0 END AS TCURF_FACTOR_INVALID,
         CASE WHEN er.SHKZG = 'S' THEN 1 ELSE -1 END AS SGN,
         CASE WHEN er.SHKZG IS NULL OR er.SHKZG NOT IN ('S', 'H') THEN 1 ELSE 0 END AS SHKZG_INVALID,
         CASE WHEN er.EKBE_WAERS IS NOT NULL AND TRIM(er.EKBE_WAERS) <> ''
                   AND er.EKBE_WAERS <> er.DOC_CCY THEN 1 ELSE 0 END AS EKBE_WAERS_DIFF
  FROM ev_raw er
),
ev2 AS (
  SELECT e.*,
         CASE WHEN e.DOC_BLANK = 0 AND e.DOC_CCY <> e.LOCAL_CCY
                   AND (e.RATE_MISSING = 1 OR e.TCURF_MISSING = 1)
              THEN 1 ELSE 0 END AS APP_NO_RATE,
         CASE WHEN e.DOC_BLANK = 0
                   AND NOT (e.DOC_CCY <> e.LOCAL_CCY
                            AND (e.RATE_MISSING = 1 OR e.TCURF_MISSING = 1))
                   AND (e.OWN_HSWAE_BLANK = 1 OR e.OWN_HSWAE_DIFF = 1)
              THEN 1 ELSE 0 END AS APP_HIST_MISMATCH
  FROM ev1 e
),
ev3 AS (
  SELECT e.*,
         CASE WHEN e.DOC_BLANK = 1 THEN 'blank_po_currency'
              WHEN e.APP_NO_RATE = 1 THEN 'no_po_rate'
              WHEN e.APP_HIST_MISMATCH = 1 THEN 'history_currency_mismatch'
              ELSE 'counted' END AS RULE_CODE
  FROM ev2 e
),
ev_a AS (
  SELECT e.*,
         CASE WHEN e.PEINH IS NULL OR e.PEINH <= 0 OR e.NETPR IS NULL OR e.BPMNG IS NULL THEN NULL
              ELSE ROUND(CAST(e.BPMNG AS DECIMAL(38,10)) * CAST(e.NETPR AS DECIMAL(38,10)) * e.DOC_FACT
                         / CAST(e.PEINH AS DECIMAL(38,10)), e.DDEC, ROUND_HALF_UP) END AS IND_DOC_U,
         CASE WHEN e.NETPR IS NULL OR e.BPMNG IS NULL THEN NULL
              ELSE ROUND(CAST(e.BPMNG AS DECIMAL(38,10)) * CAST(e.NETPR AS DECIMAL(38,10)) * e.DOC_FACT,
                         e.DDEC, ROUND_HALF_UP) END AS IND_DOC_U_NO_PEINH,
         CASE WHEN e.PEINH IS NULL OR e.PEINH <= 0 OR e.NETPR IS NULL OR e.BPMNG IS NULL THEN NULL
              ELSE ROUND(CAST(e.BPMNG AS DECIMAL(38,10)) * CAST(e.NETPR AS DECIMAL(38,10))
                         / CAST(e.PEINH AS DECIMAL(38,10)), e.DDEC, ROUND_HALF_UP) END AS IND_DOC_U_UNSCALED,
         CASE WHEN e.WRBTR IS NULL OR e.EKBE_WAERS IS NULL OR TRIM(e.EKBE_WAERS) = '' THEN NULL
              ELSE CAST(e.WRBTR AS DECIMAL(38,10)) * e.EKBE_DOC_FACT END AS DIAG_DOC_U,
         CASE WHEN e.DMBTR IS NULL OR e.HSWAE IS NULL OR TRIM(e.HSWAE) = '' THEN NULL
              ELSE CAST(e.DMBTR AS DECIMAL(38,10)) * e.EKBE_LOC_FACT END AS DIAG_LOCAL_U
  FROM ev3 e
),
ev_amt AS (
  SELECT a.*,
         a.SGN * a.IND_DOC_U AS IND_DOC,
         a.SGN * a.IND_DOC_U_NO_PEINH AS IND_DOC_NO_PEINH,
         a.SGN * a.IND_DOC_U_UNSCALED AS IND_DOC_UNSCALED,
         a.SGN * a.DIAG_DOC_U AS DIAG_DOC,
         a.SGN * a.DIAG_LOCAL_U AS DIAG_LOCAL,
         CASE WHEN a.IND_DOC_U IS NULL THEN NULL
              WHEN a.DOC_CCY = a.LOCAL_CCY THEN a.IND_DOC_U
              WHEN a.FFACT IS NULL OR a.TFACT IS NULL OR a.FFACT <= 0 OR a.TFACT <= 0
                   OR a.WKURS IS NULL OR a.WKURS = 0 THEN NULL
              WHEN a.WKURS > 0
                   THEN ROUND(a.IND_DOC_U * CAST(a.WKURS AS DECIMAL(38,10)) * a.TFACT / a.FFACT, a.LDEC, ROUND_HALF_UP)
              ELSE ROUND(a.IND_DOC_U * a.TFACT / ((-1) * CAST(a.WKURS AS DECIMAL(38,10)) * a.FFACT), a.LDEC, ROUND_HALF_UP)
         END AS IND_LOCAL_U,
         CASE WHEN a.IND_DOC_U_NO_PEINH IS NULL THEN NULL
              WHEN a.DOC_CCY = a.LOCAL_CCY THEN a.IND_DOC_U_NO_PEINH
              WHEN a.FFACT IS NULL OR a.TFACT IS NULL OR a.FFACT <= 0 OR a.TFACT <= 0
                   OR a.WKURS IS NULL OR a.WKURS = 0 THEN NULL
              WHEN a.WKURS > 0
                   THEN ROUND(a.IND_DOC_U_NO_PEINH * CAST(a.WKURS AS DECIMAL(38,10)) * a.TFACT / a.FFACT, a.LDEC, ROUND_HALF_UP)
              ELSE ROUND(a.IND_DOC_U_NO_PEINH * a.TFACT / ((-1) * CAST(a.WKURS AS DECIMAL(38,10)) * a.FFACT), a.LDEC, ROUND_HALF_UP)
         END AS IND_LOCAL_U_NO_PEINH,
         CASE WHEN a.IND_DOC_U_UNSCALED IS NULL THEN NULL
              WHEN a.DOC_CCY = a.LOCAL_CCY THEN a.IND_DOC_U_UNSCALED
              WHEN a.FFACT IS NULL OR a.TFACT IS NULL OR a.FFACT <= 0 OR a.TFACT <= 0
                   OR a.WKURS IS NULL OR a.WKURS = 0 THEN NULL
              WHEN a.WKURS > 0
                   THEN ROUND(a.IND_DOC_U_UNSCALED * CAST(a.WKURS AS DECIMAL(38,10)) * a.TFACT / a.FFACT, a.LDEC, ROUND_HALF_UP)
              ELSE ROUND(a.IND_DOC_U_UNSCALED * a.TFACT / ((-1) * CAST(a.WKURS AS DECIMAL(38,10)) * a.FFACT), a.LDEC, ROUND_HALF_UP)
         END AS IND_LOCAL_U_UNSCALED
  FROM ev_a a
),
ev AS (
  SELECT v.*,
         v.SGN * v.IND_LOCAL_U AS IND_LOCAL,
         v.SGN * v.IND_LOCAL_U_NO_PEINH AS IND_LOCAL_NO_PEINH,
         v.SGN * v.IND_LOCAL_U_UNSCALED AS IND_LOCAL_UNSCALED
  FROM ev_amt v
),
budat_pairs AS (
  SELECT DISTINCT DOC_CCY, LOCAL_CCY, BUDAT
  FROM ev
  WHERE DOC_CCY IS NOT NULL AND TRIM(DOC_CCY) <> ''
    AND LOCAL_CCY IS NOT NULL AND TRIM(LOCAL_CCY) <> ''
    AND DOC_CCY <> LOCAL_CCY
    AND BUDAT IS NOT NULL AND TRIM(BUDAT) <> '' AND BUDAT <> '00000000'
),
tcurf_budat_pick AS (
  SELECT bp.DOC_CCY, bp.LOCAL_CCY, bp.BUDAT, t.FFACT, t.TFACT,
         ROW_NUMBER() OVER (PARTITION BY bp.DOC_CCY, bp.LOCAL_CCY, bp.BUDAT ORDER BY t.VALID_FROM DESC) AS RN
  FROM budat_pairs bp
  JOIN tcurf_src t ON t.FCURR = bp.DOC_CCY AND t.TCURR = bp.LOCAL_CCY
                  AND t.VALID_FROM <= TO_INTEGER(bp.BUDAT)
),
tcurf_budat AS (
  SELECT DOC_CCY, LOCAL_CCY, BUDAT, FFACT, TFACT
  FROM tcurf_budat_pick
  WHERE RN = 1
),
ev_x AS (
  SELECT e.*,
         CASE WHEN e.DOC_CCY = e.LOCAL_CCY THEN 0
              WHEN e.FFACT IS NULL OR e.TFACT IS NULL THEN 1
              WHEN b.FFACT IS NOT NULL AND (b.FFACT <> e.FFACT OR b.TFACT <> e.TFACT) THEN 1
              ELSE 0 END AS TCURF_BUDAT_DIFF_FLAG,
         CASE WHEN e.DOC_CCY = e.LOCAL_CCY THEN NULL
              WHEN e.IND_DOC_U IS NULL THEN NULL
              WHEN b.FFACT IS NULL OR b.TFACT IS NULL OR b.FFACT <= 0 OR b.TFACT <= 0
                   OR e.WKURS IS NULL OR e.WKURS = 0 THEN NULL
              WHEN e.WKURS > 0
                   THEN ROUND(e.IND_DOC_U * CAST(e.WKURS AS DECIMAL(38,10)) * b.TFACT / b.FFACT, e.LDEC, ROUND_HALF_UP)
              ELSE ROUND(e.IND_DOC_U * b.TFACT / ((-1) * CAST(e.WKURS AS DECIMAL(38,10)) * b.FFACT), e.LDEC, ROUND_HALF_UP)
         END AS IND_LOCAL_U_BUDAT
  FROM ev e
  LEFT JOIN tcurf_budat b ON b.DOC_CCY = e.DOC_CCY AND b.LOCAL_CCY = e.LOCAL_CCY AND b.BUDAT = e.BUDAT
),
ref_hist0 AS (
  SELECT rh.BUKRS, rh.EBELN, rh.EBELP, rh.ZEKKN, rh.GJAHR, rh.BELNR, rh.BUZEI,
         rh.BUDAT, rh.SHKZG, rh.BPMNG, rh.WAERS AS RH_WAERS, rh.HSWAE AS RH_HSWAE,
         rh.GR_DOC, rh.GR_LOCAL,
         rl.CATEGORY, rl.CCY_DOC, rl.CCY_LOCAL, rl.RATE,
         rl.FFACT AS RL_FFACT, rl.TFACT AS RL_TFACT, rl.DDEC AS RL_DDEC, rl.LDEC AS RL_LDEC,
         rl.PRICE_EXT, rl.PEINH AS RL_PEINH, rl.NET_DOC, rl.NET_LOCAL, rle.EXCL_REASON,
         CASE WHEN rh.SHKZG = 'S' THEN 1 ELSE -1 END AS REF_SGN,
         CASE WHEN rl.PEINH IS NULL OR rl.PEINH = 0 OR rh.BPMNG IS NULL OR rl.PRICE_EXT IS NULL THEN NULL
              ELSE ROUND(rh.BPMNG * rl.PRICE_EXT / rl.PEINH, rl.DDEC, ROUND_HALF_UP) END AS REF_DOC_U
  FROM <REF>.TR_PO_HIST_EV rh
  JOIN <REF>.TR_PO_LINE_EV rl ON rl.EBELN = rh.EBELN AND rl.EBELP = rh.EBELP
  LEFT JOIN <REF>.TR_LEDGER_EV rle ON rle.BUKRS = rh.BUKRS
       AND rle.EBELN = rh.EBELN AND rle.EBELP = rh.EBELP
  WHERE rh.VGABE = '1'
    AND rh.BUKRS = '<COMPANY>' AND rl.BUKRS = '<COMPANY>'
    AND rl.CATEGORY = '<CATEGORY>'
    AND rh.GJAHR = '<YEAR>'
    AND SUBSTRING(rh.BUDAT, 1, 6) = '<MONTH>'
),
ref_calc AS (
  SELECT h.*,
         h.REF_SGN * h.REF_DOC_U AS REF_CALC_DOC,
         CASE WHEN h.REF_DOC_U IS NULL THEN NULL
              WHEN h.CCY_DOC = h.CCY_LOCAL THEN h.REF_SGN * h.REF_DOC_U
              WHEN h.RL_FFACT IS NULL OR h.RL_TFACT IS NULL OR h.RL_FFACT <= 0 OR h.RL_TFACT <= 0
                   OR h.RATE IS NULL OR h.RATE = 0 THEN NULL
              WHEN h.RATE > 0
                   THEN h.REF_SGN * ROUND(h.REF_DOC_U * h.RATE * h.RL_TFACT / h.RL_FFACT, h.RL_LDEC, ROUND_HALF_UP)
              ELSE h.REF_SGN * ROUND(h.REF_DOC_U * h.RL_TFACT / ((-1) * h.RATE * h.RL_FFACT), h.RL_LDEC, ROUND_HALF_UP)
         END AS REF_CALC_LOCAL
  FROM ref_hist0 h
),
ref_hist AS (
  SELECT c.*,
         CASE WHEN c.GR_DOC IS NULL AND c.REF_CALC_DOC IS NULL THEN 0
              WHEN c.GR_DOC IS NULL OR c.REF_CALC_DOC IS NULL THEN 1
              WHEN c.GR_DOC <> c.REF_CALC_DOC THEN 1 ELSE 0 END AS REF_DOC_FORMULA_DIFF,
         CASE WHEN c.GR_LOCAL IS NULL AND c.REF_CALC_LOCAL IS NULL THEN 0
              WHEN c.GR_LOCAL IS NULL OR c.REF_CALC_LOCAL IS NULL THEN 1
              WHEN c.GR_LOCAL <> c.REF_CALC_LOCAL THEN 1 ELSE 0 END AS REF_LOCAL_FORMULA_DIFF
  FROM ref_calc c
),
ref_side AS (
  SELECT r.*,
         CASE WHEN EXISTS (
           SELECT 1 FROM ev_x e
           WHERE e.EBELN = r.EBELN AND e.EBELP = r.EBELP AND e.ZEKKN = r.ZEKKN
             AND e.GJAHR = r.GJAHR AND e.BELNR = r.BELNR AND e.BUZEI = r.BUZEI
         ) THEN 1 ELSE 0 END AS SRC_KEY_FOUND
  FROM ref_hist r
),
app_counted AS (
  SELECT DOCUMENT_KEY, LINE_KEY, YEAR_KEY, RECEIPT_KEY, RECEIPT_LINE, ACCOUNT_ASSIGNMENT,
         AMOUNT_DOCUMENT, CURRENCY_DOCUMENT, AMOUNT_LOCAL, CURRENCY_LOCAL
  FROM <APP>.JOD_CORE_RECEIVEDEVENTS
  WHERE LOAD_ID = '<LOAD_ID>' AND COMPANY_CODE = '<COMPANY>'
    AND POSTING_DATE >= TO_DATE(SUBSTRING('<MONTH>', 1, 4) || SUBSTRING('<MONTH>', 5, 2) || '01', 'YYYYMMDD')
    AND POSTING_DATE < ADD_MONTHS(TO_DATE(SUBSTRING('<MONTH>', 1, 4) || SUBSTRING('<MONTH>', 5, 2) || '01', 'YYYYMMDD'), 1)
),
app_side AS (
  SELECT a.*,
         CASE WHEN EXISTS (
           SELECT 1 FROM ev_x e
           WHERE e.EBELN = a.DOCUMENT_KEY AND e.EBELP = a.LINE_KEY
             AND e.ZEKKN = a.ACCOUNT_ASSIGNMENT AND e.GJAHR = a.YEAR_KEY
             AND e.BELNR = a.RECEIPT_KEY AND e.BUZEI = a.RECEIPT_LINE
         ) THEN 1 ELSE 0 END AS SRC_KEY_FOUND
  FROM app_counted a
),
ref_keys AS (
  SELECT EBELN, EBELP, ZEKKN, GJAHR, BELNR, BUZEI,
         COUNT(*) AS KEY_ROWS,
         MAX(EXCL_REASON) AS EXCL_REASON,
         MAX(GR_DOC) AS GR_DOC,
         MAX(GR_LOCAL) AS GR_LOCAL,
         MAX(CASE WHEN CCY_DOC = '<DOC_CCY>' THEN REF_DOC_FORMULA_DIFF ELSE 0 END) AS REF_DOC_FORMULA_DIFF,
         MAX(REF_LOCAL_FORMULA_DIFF) AS REF_LOCAL_FORMULA_DIFF
  FROM ref_hist
  GROUP BY EBELN, EBELP, ZEKKN, GJAHR, BELNR, BUZEI
),
ev_match AS (
  SELECT e.*,
         CASE WHEN r.EBELN IS NULL THEN 0 ELSE 1 END AS REF_KEY_FOUND,
         r.KEY_ROWS AS REF_KEY_ROWS,
         r.EXCL_REASON AS REF_EXCL_REASON,
         r.GR_DOC AS REF_GR_DOC,
         r.GR_LOCAL AS REF_GR_LOCAL,
         r.REF_DOC_FORMULA_DIFF AS REF_DOC_FORMULA_DIFF,
         r.REF_LOCAL_FORMULA_DIFF AS REF_LOCAL_FORMULA_DIFF,
         CASE WHEN a.DOCUMENT_KEY IS NULL THEN 0 ELSE 1 END AS APP_KEY_FOUND,
         a.CURRENCY_DOCUMENT AS APP_CURRENCY_DOCUMENT,
         a.CURRENCY_LOCAL AS APP_CURRENCY_LOCAL,
         a.AMOUNT_DOCUMENT AS APP_AMOUNT_DOCUMENT,
         a.AMOUNT_LOCAL AS APP_AMOUNT_LOCAL
  FROM ev_x e
  LEFT JOIN ref_keys r ON r.EBELN = e.EBELN AND r.EBELP = e.EBELP AND r.ZEKKN = e.ZEKKN
       AND r.GJAHR = e.GJAHR AND r.BELNR = e.BELNR AND r.BUZEI = e.BUZEI
  LEFT JOIN app_counted a ON a.DOCUMENT_KEY = e.EBELN AND a.LINE_KEY = e.EBELP
       AND a.ACCOUNT_ASSIGNMENT = e.ZEKKN AND a.YEAR_KEY = e.GJAHR
       AND a.RECEIPT_KEY = e.BELNR AND a.RECEIPT_LINE = e.BUZEI
),
ev_b AS (
  SELECT b.BASIS, b.CCY, e.*,
         CASE WHEN b.BASIS = 'DOCUMENT' THEN e.IND_DOC ELSE e.IND_LOCAL END AS IND_AMT,
         CASE WHEN b.BASIS = 'DOCUMENT' THEN e.IND_DOC_NO_PEINH ELSE e.IND_LOCAL_NO_PEINH END AS IND_AMT_NO_PEINH,
         CASE WHEN b.BASIS = 'DOCUMENT' THEN e.IND_DOC_UNSCALED ELSE e.IND_LOCAL_UNSCALED END AS IND_AMT_NO_TCURX,
         CASE WHEN b.BASIS = 'DOCUMENT' THEN e.DIAG_DOC ELSE e.DIAG_LOCAL END AS DIAG_AMT,
         CASE WHEN b.BASIS = 'DOCUMENT' THEN e.REF_GR_DOC ELSE e.REF_GR_LOCAL END AS REF_AMT,
         CASE WHEN b.BASIS = 'DOCUMENT' THEN e.REF_DOC_FORMULA_DIFF ELSE e.REF_LOCAL_FORMULA_DIFF END AS REF_FORMULA_DIFF,
         CASE WHEN b.BASIS = 'DOCUMENT' THEN e.APP_AMOUNT_DOCUMENT ELSE e.APP_AMOUNT_LOCAL END AS APP_AMT,
         CASE WHEN b.BASIS = 'DOCUMENT' THEN e.APP_CURRENCY_DOCUMENT ELSE e.APP_CURRENCY_LOCAL END AS APP_CUR,
         CASE WHEN e.APP_KEY_FOUND = 1
                   AND (CASE WHEN b.BASIS = 'DOCUMENT' THEN e.APP_CURRENCY_DOCUMENT ELSE e.APP_CURRENCY_LOCAL END) = b.CCY
              THEN 1 ELSE 0 END AS APP_KEY_FOUND_BASIS,
         CASE WHEN b.BASIS = 'LOCAL' AND e.DOC_CCY <> e.LOCAL_CCY THEN e.TCURF_BUDAT_DIFF_FLAG ELSE 0 END AS TCURF_BUDAT_DIFF_FLAG_B,
         CASE WHEN b.BASIS = 'LOCAL' AND e.DOC_CCY <> e.LOCAL_CCY
                   AND e.IND_LOCAL_U IS NOT NULL AND e.IND_LOCAL_U_BUDAT IS NOT NULL
              THEN e.SGN * (e.IND_LOCAL_U - e.IND_LOCAL_U_BUDAT) ELSE NULL END AS TCURF_BUDAT_DELTA
  FROM ev_match e
  CROSS JOIN bases b
  WHERE (b.BASIS = 'DOCUMENT' AND e.DOC_CCY = b.CCY)
     OR (b.BASIS = 'LOCAL' AND e.LOCAL_CCY = b.CCY)
),
src_basis AS (
  SELECT BASIS, CCY,
    COUNT(*) AS SRC_PRE_LINES,
    SUM(IND_AMT) AS SRC_IND_PRE_AMOUNT,
    SUM(CASE WHEN IND_AMT IS NULL THEN 1 ELSE 0 END) AS SRC_IND_NULL_AMOUNT_LINES,
    SUM(CASE WHEN RULE_CODE = 'counted' THEN 1 ELSE 0 END) AS SRC_RULE_COUNTED_LINES,
    SUM(CASE WHEN RULE_CODE = 'counted' THEN IND_AMT END) AS SRC_RULE_COUNTED_IND_AMOUNT,
    SUM(CASE WHEN RULE_CODE = 'no_po_rate' THEN 1 ELSE 0 END) AS SRC_RULE_NO_RATE_LINES,
    SUM(CASE WHEN RULE_CODE = 'history_currency_mismatch' THEN 1 ELSE 0 END) AS SRC_RULE_HIST_CURR_LINES,
    SUM(CASE WHEN RULE_CODE = 'blank_po_currency' THEN 1 ELSE 0 END) AS SRC_RULE_BLANK_DOC_LINES,
    SUM(CASE WHEN RULE_CODE <> 'counted' THEN 1 ELSE 0 END) AS SRC_RULE_LISTED_LINES,
    SUM(CASE WHEN RULE_CODE <> 'counted' THEN IND_AMT END) AS SRC_RULE_LISTED_IND_AMOUNT,
    SUM(CASE WHEN RULE_CODE <> 'counted' THEN REF_AMT END) AS SRC_RULE_LISTED_REF_AMOUNT,
    SUM(CASE WHEN REF_KEY_FOUND = 1 THEN 1 ELSE 0 END) AS SRC_REF_KEY_MATCHED,
    SUM(CASE WHEN REF_KEY_FOUND = 0 THEN 1 ELSE 0 END) AS SRC_REF_KEY_NOT_FOUND,
    SUM(CASE WHEN REF_KEY_FOUND = 1 AND COALESCE(REF_KEY_ROWS, 1) > 1 THEN 1 ELSE 0 END) AS SRC_REF_KEY_DUP_EVENTS,
    SUM(APP_KEY_FOUND_BASIS) AS SRC_APP_KEY_MATCHED,
    SUM(CASE WHEN APP_KEY_FOUND_BASIS = 1 AND APP_AMT = IND_AMT THEN 1 ELSE 0 END) AS MATCH_APP_IND_KEYS,
    SUM(CASE WHEN APP_KEY_FOUND_BASIS = 1 AND (APP_AMT IS NULL OR IND_AMT IS NULL OR APP_AMT <> IND_AMT)
             THEN 1 ELSE 0 END) AS DIFF_APP_IND_KEYS,
    SUM(CASE WHEN APP_KEY_FOUND_BASIS = 1 AND APP_AMT IS NOT NULL AND IND_AMT IS NOT NULL
             THEN APP_AMT - IND_AMT ELSE 0 END) AS DELTA_APP_MINUS_IND_ON_COMMON,
    SUM(CASE WHEN REF_KEY_FOUND = 1 AND REF_AMT = IND_AMT THEN 1 ELSE 0 END) AS MATCH_REF_IND_KEYS,
    SUM(CASE WHEN REF_KEY_FOUND = 1 AND (REF_AMT IS NULL OR IND_AMT IS NULL OR REF_AMT <> IND_AMT)
             THEN 1 ELSE 0 END) AS DIFF_REF_IND_KEYS,
    SUM(CASE WHEN REF_KEY_FOUND = 1 AND REF_AMT IS NOT NULL AND IND_AMT IS NOT NULL
             THEN REF_AMT - IND_AMT ELSE 0 END) AS DELTA_REF_MINUS_IND_ON_COMMON,
    SUM(CASE WHEN REF_KEY_FOUND = 1 AND APP_KEY_FOUND_BASIS = 1 AND REF_AMT = APP_AMT THEN 1 ELSE 0 END) AS MATCH_APP_REF_KEYS,
    SUM(CASE WHEN REF_KEY_FOUND = 1 AND APP_KEY_FOUND_BASIS = 1
                   AND (REF_AMT IS NULL OR APP_AMT IS NULL OR REF_AMT <> APP_AMT)
             THEN 1 ELSE 0 END) AS DIFF_APP_REF_KEYS,
    SUM(CASE WHEN REF_KEY_FOUND = 1 AND APP_KEY_FOUND_BASIS = 1
                   AND REF_AMT IS NOT NULL AND APP_AMT IS NOT NULL
             THEN APP_AMT - REF_AMT ELSE 0 END) AS DELTA_APP_MINUS_REF_ON_COMMON,
    SUM(CASE WHEN REF_KEY_FOUND = 1 AND REF_FORMULA_DIFF = 1 THEN 1 ELSE 0 END) AS REF_FORMULA_DIFF_EVENTS,
    SUM(CASE WHEN RULE_CODE <> 'counted' AND REF_KEY_FOUND = 1 AND REF_EXCL_REASON IS NULL
             THEN 1 ELSE 0 END) AS LISTED_IN_REF_POST_LINES,
    SUM(OWN_HSWAE_NULL) AS OWN_HSWAE_NULL_LINES,
    SUM(OWN_HSWAE_BLANK) AS OWN_HSWAE_BLANK_LINES,
    SUM(OWN_HSWAE_DIFF) AS OWN_HSWAE_DIFF_LINES,
    COUNT(DISTINCT CASE WHEN LINE_BAD_REF = 1 THEN EBELN || ':' || EBELP END) AS LINE_BAD_REF_LINES,
    SUM(CASE WHEN LINE_BAD_REF = 1 THEN 1 ELSE 0 END) AS LINE_BAD_REF_GR_EVENTS,
    SUM(CASE WHEN LINE_BAD_REF = 1 AND OWN_HSWAE_BLANK = 0 AND OWN_HSWAE_DIFF = 0
             THEN 1 ELSE 0 END) AS LINE_BAD_REF_GR_OWN_OK_EVENTS,
    COUNT(DISTINCT CASE WHEN LINE_BAD_REF = 1 AND LINE_BAD_BY_GR = 0 AND LINE_BAD_BY_VGABE2 = 1
                        THEN EBELN || ':' || EBELP END) AS LINE_BAD_ONLY_VGABE2_LINES,
    COUNT(DISTINCT CASE WHEN NETWR IS NOT NULL AND NETWR * DOC_FACT < 0
                        THEN EBELN || ':' || EBELP END) AS NEG_NET_LINES,
    SUM(CASE WHEN NETWR IS NOT NULL AND NETWR * DOC_FACT < 0 THEN 1 ELSE 0 END) AS NEG_NET_GR_EVENTS,
    SUM(CASE WHEN LINE_BAD_REF = 1 AND OWN_HSWAE_BLANK = 0 AND OWN_HSWAE_DIFF = 0
             THEN IND_AMT END) AS IND_AMT_ON_BADLINE_OWN_OK,
    SUM(CASE WHEN NETWR IS NOT NULL AND NETWR * DOC_FACT < 0 THEN IND_AMT END) AS IND_AMT_ON_NEG_NET,
    SUM(TCURF_BUDAT_DIFF_FLAG_B) AS TCURF_BUDAT_DIFF_EVENTS,
    SUM(TCURF_BUDAT_DELTA) AS TCURF_BUDAT_DELTA,
    SUM(CASE WHEN TCURF_TIE > 1 THEN 1 ELSE 0 END) AS TCURF_TIE_EVENTS,
    SUM(TCURF_FACTOR_INVALID) AS TCURF_FACTOR_INVALID_EVENTS,
    SUM(DIAG_AMT) AS DIAG_STORED_AMOUNT,
    SUM(CASE WHEN DIAG_AMT IS NOT NULL AND IND_AMT IS NOT NULL
             THEN IND_AMT - DIAG_AMT ELSE 0 END) AS IND_MINUS_DIAG_DELTA,
    SUM(CASE WHEN RULE_CODE = 'counted' AND DIAG_AMT IS NOT NULL AND IND_AMT IS NOT NULL
             THEN DIAG_AMT - IND_AMT ELSE 0 END) AS DIAG_MINUS_IND_COUNTED_DELTA,
    SUM(EKBE_WAERS_DIFF) AS EKBE_WAERS_DIFF_EVENTS,
    SUM(CASE WHEN PEINH IS NOT NULL AND PEINH <> 1 THEN 1 ELSE 0 END) AS PEINH_NOT_1_EVENTS,
    SUM(CASE WHEN PEINH = 100 THEN 1 ELSE 0 END) AS PEINH_100_EVENTS,
    SUM(CASE WHEN PEINH IS NULL OR PEINH <= 0 THEN 1 ELSE 0 END) AS PEINH_INVALID_EVENTS,
    SUM(DOC_TCURX_MISSING) AS DOC_TCURX_MISSING_EVENTS,
    SUM(LOCAL_TCURX_MISSING) AS LOCAL_TCURX_MISSING_EVENTS,
    SUM(CASE WHEN DDEC <> 2 THEN 1 ELSE 0 END) AS DOC_DECIMALS_NE_2_EVENTS,
    SUM(CASE WHEN LDEC <> 2 THEN 1 ELSE 0 END) AS LOCAL_DECIMALS_NE_2_EVENTS,
    SUM(CASE WHEN RULE_CODE = 'counted' AND IND_AMT IS NOT NULL AND IND_AMT_NO_PEINH IS NOT NULL
             THEN IND_AMT_NO_PEINH - IND_AMT ELSE 0 END) AS IND_COUNTED_NO_PEINH_DELTA,
    SUM(CASE WHEN RULE_CODE = 'counted' AND IND_AMT IS NOT NULL AND IND_AMT_NO_TCURX IS NOT NULL
             THEN IND_AMT_NO_TCURX - IND_AMT ELSE 0 END) AS IND_COUNTED_NO_TCURX_DELTA,
    SUM(CASE WHEN SHKZG = 'H' THEN 1 ELSE 0 END) AS H_RECEIPTS,
    SUM(CASE WHEN SHKZG = 'S' THEN 1 ELSE 0 END) AS S_RECEIPTS,
    SUM(SHKZG_INVALID) AS INVALID_SHKZG_EVENTS,
    SUM(CASE WHEN SHKZG = 'H' THEN COALESCE(ABS(IND_AMT), 0) ELSE 0 END) AS H_ABS_AMOUNT,
    SUM(CASE WHEN IND_AMT IS NOT NULL THEN ABS(IND_AMT) - IND_AMT ELSE 0 END) AS UNSIGNED_MINUS_SIGNED_IND
  FROM ev_b
  GROUP BY BASIS, CCY
),
ref_basis AS (
  SELECT 'DOCUMENT' AS BASIS, CCY_DOC AS CCY,
    COUNT(*) AS REF_PRE_LINES,
    SUM(GR_DOC) AS REF_PRE_AMOUNT,
    SUM(CASE WHEN GR_DOC IS NULL THEN 1 ELSE 0 END) AS REF_PRE_NULL_AMOUNT_LINES,
    SUM(CASE WHEN EXCL_REASON IS NULL THEN 1 ELSE 0 END) AS REF_POST_LINES,
    SUM(CASE WHEN EXCL_REASON IS NULL THEN GR_DOC END) AS REF_POST_AMOUNT,
    SUM(CASE WHEN EXCL_REASON IS NOT NULL THEN 1 ELSE 0 END) AS REF_EXCLUDED_LINES,
    SUM(CASE WHEN SRC_KEY_FOUND = 0 THEN 1 ELSE 0 END) AS REF_ONLY_KEYS,
    SUM(REF_DOC_FORMULA_DIFF) AS REF_FORMULA_DIFF_ROWS
  FROM ref_side
  WHERE CCY_DOC = '<DOC_CCY>'
  GROUP BY CCY_DOC
  UNION ALL
  SELECT 'LOCAL', CCY_LOCAL,
    COUNT(*), SUM(GR_LOCAL),
    SUM(CASE WHEN GR_LOCAL IS NULL THEN 1 ELSE 0 END),
    SUM(CASE WHEN EXCL_REASON IS NULL THEN 1 ELSE 0 END),
    SUM(CASE WHEN EXCL_REASON IS NULL THEN GR_LOCAL END),
    SUM(CASE WHEN EXCL_REASON IS NOT NULL THEN 1 ELSE 0 END),
    SUM(CASE WHEN SRC_KEY_FOUND = 0 THEN 1 ELSE 0 END),
    SUM(REF_LOCAL_FORMULA_DIFF)
  FROM ref_side
  GROUP BY CCY_LOCAL
),
app_basis AS (
  SELECT 'DOCUMENT' AS BASIS, CURRENCY_DOCUMENT AS CCY,
    COUNT(*) AS APP_COUNTED_LINES,
    SUM(AMOUNT_DOCUMENT) AS APP_COUNTED_AMOUNT,
    SUM(CASE WHEN SRC_KEY_FOUND = 1 THEN 1 ELSE 0 END) AS APP_COUNTED_SRC_KEY_MATCHED,
    SUM(CASE WHEN SRC_KEY_FOUND = 0 THEN 1 ELSE 0 END) AS APP_COUNTED_ONLY_APP_KEYS,
    SUM(CASE WHEN SRC_KEY_FOUND = 0 THEN AMOUNT_DOCUMENT END) AS APP_COUNTED_ONLY_APP_AMOUNT
  FROM app_side
  WHERE CURRENCY_DOCUMENT = '<DOC_CCY>'
  GROUP BY CURRENCY_DOCUMENT
  UNION ALL
  SELECT 'LOCAL', CURRENCY_LOCAL, COUNT(*), SUM(AMOUNT_LOCAL),
    SUM(CASE WHEN SRC_KEY_FOUND = 1 THEN 1 ELSE 0 END),
    SUM(CASE WHEN SRC_KEY_FOUND = 0 THEN 1 ELSE 0 END),
    SUM(CASE WHEN SRC_KEY_FOUND = 0 THEN AMOUNT_LOCAL END)
  FROM app_side
  GROUP BY CURRENCY_LOCAL
),
-- RunProblems."VALUE" for a Received LIST record is
-- v1|field_value|GJAHR|BELNR|BUZEI|ZEKKN|posting YYYY-MM-DD|local_ccy (received-exceptions.ts:55-64;
-- SAP fixed-width fields cannot carry '|', so the date is the 10-char field before the final 3-char local currency).
app_listed_raw AS (
  SELECT CODE, DOCUMENT, ITEM, "VALUE" AS PROBLEM_VALUE, AMOUNT_DOCUMENT, CURRENCY_DOCUMENT
  FROM <APP>.JOD_LOAD_RUNPROBLEMS
  WHERE RUN_ID = '<RUN_ID>' AND COMPANY_CODE = '<COMPANY>'
    AND MEASURE = 'received' AND OUTCOME = 'LIST' AND STEP = 'build'
    AND CODE IN ('blank_po_currency', 'no_po_rate', 'history_currency_mismatch')
  LIMIT 500
),
app_listed AS (
  SELECT r.*,
    CASE WHEN r.PROBLEM_VALUE IS NOT NULL AND LENGTH(r.PROBLEM_VALUE) >= 14
              AND SUBSTRING(r.PROBLEM_VALUE, LENGTH(r.PROBLEM_VALUE) - 3, 1) = '|'
              AND SUBSTRING(r.PROBLEM_VALUE, LENGTH(r.PROBLEM_VALUE) - 9, 1) = '-'
              AND SUBSTRING(r.PROBLEM_VALUE, LENGTH(r.PROBLEM_VALUE) - 6, 1) = '-'
         THEN 1 ELSE 0 END AS VALUE_SHAPE_OK,
    CASE WHEN r.PROBLEM_VALUE IS NOT NULL AND LENGTH(r.PROBLEM_VALUE) >= 14
              AND SUBSTRING(r.PROBLEM_VALUE, LENGTH(r.PROBLEM_VALUE) - 3, 1) = '|'
              AND SUBSTRING(r.PROBLEM_VALUE, LENGTH(r.PROBLEM_VALUE) - 9, 1) = '-'
              AND SUBSTRING(r.PROBLEM_VALUE, LENGTH(r.PROBLEM_VALUE) - 6, 1) = '-'
         THEN SUBSTRING(r.PROBLEM_VALUE, LENGTH(r.PROBLEM_VALUE) - 13, 4)
              || SUBSTRING(r.PROBLEM_VALUE, LENGTH(r.PROBLEM_VALUE) - 8, 2)
         ELSE NULL END AS PERIOD_YYYYMM,
    CASE WHEN r.PROBLEM_VALUE IS NOT NULL AND LENGTH(r.PROBLEM_VALUE) >= 14
         THEN SUBSTRING(r.PROBLEM_VALUE, LENGTH(r.PROBLEM_VALUE) - 2, 3) ELSE NULL END AS LOCAL_CCY
  FROM app_listed_raw r
),
listed_basis AS (
  SELECT 'DOCUMENT' AS BASIS, CURRENCY_DOCUMENT AS CCY,
    COUNT(*) AS APP_LISTED_RECORDS,
    CAST(SUM(AMOUNT_DOCUMENT) AS DECIMAL(38,10)) AS APP_LISTED_DOC_AMOUNT
  FROM app_listed
  WHERE PERIOD_YYYYMM = '<MONTH>' AND CODE <> 'blank_po_currency'
    AND CURRENCY_DOCUMENT = '<DOC_CCY>'
  GROUP BY CURRENCY_DOCUMENT
  UNION ALL
  SELECT 'LOCAL', c.LOCAL_CCY,
    COUNT(*),
    CAST(NULL AS DECIMAL(38,10))
  FROM app_listed a CROSS JOIN co c
  WHERE a.PERIOD_YYYYMM = '<MONTH>' AND a.CODE <> 'blank_po_currency'
    AND a.LOCAL_CCY = c.LOCAL_CCY
  GROUP BY c.LOCAL_CCY
),
blank_marker AS (
  SELECT COUNT(*) AS APP_BLANK_DOC_RECORDS
  FROM app_listed a CROSS JOIN co c
  WHERE a.PERIOD_YYYYMM = '<MONTH>' AND a.CODE = 'blank_po_currency'
    AND a.LOCAL_CCY = c.LOCAL_CCY
),
listed_unparsed AS (
  SELECT COUNT(*) AS APP_LISTED_UNPARSED_RECORDS
  FROM app_listed a
  WHERE a.VALUE_SHAPE_OK = 0
),
m AS (
  SELECT b.BASIS, b.CCY,
    COALESCE(s.SRC_PRE_LINES, 0) AS SRC_PRE_LINES,
    COALESCE(s.SRC_IND_PRE_AMOUNT, 0) AS SRC_IND_PRE_AMOUNT,
    COALESCE(s.SRC_IND_NULL_AMOUNT_LINES, 0) AS SRC_IND_NULL_AMOUNT_LINES,
    COALESCE(s.SRC_RULE_COUNTED_LINES, 0) AS SRC_RULE_COUNTED_LINES,
    COALESCE(s.SRC_RULE_COUNTED_IND_AMOUNT, 0) AS SRC_RULE_COUNTED_IND_AMOUNT,
    COALESCE(s.SRC_RULE_NO_RATE_LINES, 0) AS SRC_RULE_NO_RATE_LINES,
    COALESCE(s.SRC_RULE_HIST_CURR_LINES, 0) AS SRC_RULE_HIST_CURR_LINES,
    COALESCE(s.SRC_RULE_BLANK_DOC_LINES, 0) AS SRC_RULE_BLANK_DOC_LINES,
    COALESCE(s.SRC_RULE_LISTED_LINES, 0) AS SRC_RULE_LISTED_LINES,
    COALESCE(s.SRC_RULE_LISTED_IND_AMOUNT, 0) AS SRC_RULE_LISTED_IND_AMOUNT,
    COALESCE(s.SRC_RULE_LISTED_REF_AMOUNT, 0) AS SRC_RULE_LISTED_REF_AMOUNT,
    COALESCE(r.REF_PRE_LINES, 0) AS REF_PRE_LINES,
    COALESCE(r.REF_PRE_AMOUNT, 0) AS REF_PRE_AMOUNT,
    COALESCE(r.REF_PRE_NULL_AMOUNT_LINES, 0) AS REF_PRE_NULL_AMOUNT_LINES,
    COALESCE(r.REF_POST_LINES, 0) AS REF_POST_LINES,
    COALESCE(r.REF_POST_AMOUNT, 0) AS REF_POST_AMOUNT,
    COALESCE(r.REF_EXCLUDED_LINES, 0) AS REF_EXCLUDED_LINES,
    COALESCE(r.REF_ONLY_KEYS, 0) AS REF_ONLY_KEYS,
    COALESCE(r.REF_FORMULA_DIFF_ROWS, 0) AS REF_FORMULA_DIFF_ROWS,
    COALESCE(a.APP_COUNTED_LINES, 0) AS APP_COUNTED_LINES,
    COALESCE(a.APP_COUNTED_AMOUNT, 0) AS APP_COUNTED_AMOUNT,
    COALESCE(a.APP_COUNTED_SRC_KEY_MATCHED, 0) AS APP_COUNTED_SRC_KEY_MATCHED,
    COALESCE(a.APP_COUNTED_ONLY_APP_KEYS, 0) AS APP_COUNTED_ONLY_APP_KEYS,
    COALESCE(a.APP_COUNTED_ONLY_APP_AMOUNT, 0) AS APP_COUNTED_ONLY_APP_AMOUNT,
    COALESCE(l.APP_LISTED_RECORDS, 0) AS APP_LISTED_RECORDS,
    COALESCE(l.APP_LISTED_DOC_AMOUNT, 0) AS APP_LISTED_DOC_AMOUNT,
    COALESCE(bm.APP_BLANK_DOC_RECORDS, 0) AS APP_BLANK_DOC_RECORDS,
    COALESCE(up.APP_LISTED_UNPARSED_RECORDS, 0) AS APP_LISTED_UNPARSED_RECORDS,
    COALESCE(s.SRC_REF_KEY_MATCHED, 0) AS SRC_REF_KEY_MATCHED,
    COALESCE(s.SRC_REF_KEY_NOT_FOUND, 0) AS SRC_REF_KEY_NOT_FOUND,
    COALESCE(s.SRC_REF_KEY_DUP_EVENTS, 0) AS SRC_REF_KEY_DUP_EVENTS,
    COALESCE(s.SRC_APP_KEY_MATCHED, 0) AS SRC_APP_KEY_MATCHED,
    COALESCE(s.MATCH_APP_IND_KEYS, 0) AS MATCH_APP_IND_KEYS,
    COALESCE(s.DIFF_APP_IND_KEYS, 0) AS DIFF_APP_IND_KEYS,
    COALESCE(s.DELTA_APP_MINUS_IND_ON_COMMON, 0) AS DELTA_APP_MINUS_IND_ON_COMMON,
    COALESCE(s.MATCH_REF_IND_KEYS, 0) AS MATCH_REF_IND_KEYS,
    COALESCE(s.DIFF_REF_IND_KEYS, 0) AS DIFF_REF_IND_KEYS,
    COALESCE(s.DELTA_REF_MINUS_IND_ON_COMMON, 0) AS DELTA_REF_MINUS_IND_ON_COMMON,
    COALESCE(s.MATCH_APP_REF_KEYS, 0) AS MATCH_APP_REF_KEYS,
    COALESCE(s.DIFF_APP_REF_KEYS, 0) AS DIFF_APP_REF_KEYS,
    COALESCE(s.DELTA_APP_MINUS_REF_ON_COMMON, 0) AS DELTA_APP_MINUS_REF_ON_COMMON,
    COALESCE(s.REF_FORMULA_DIFF_EVENTS, 0) AS REF_FORMULA_DIFF_EVENTS,
    COALESCE(s.LISTED_IN_REF_POST_LINES, 0) AS LISTED_IN_REF_POST_LINES,
    COALESCE(s.OWN_HSWAE_NULL_LINES, 0) AS OWN_HSWAE_NULL_LINES,
    COALESCE(s.OWN_HSWAE_BLANK_LINES, 0) AS OWN_HSWAE_BLANK_LINES,
    COALESCE(s.OWN_HSWAE_DIFF_LINES, 0) AS OWN_HSWAE_DIFF_LINES,
    COALESCE(s.LINE_BAD_REF_LINES, 0) AS LINE_BAD_REF_LINES,
    COALESCE(s.LINE_BAD_REF_GR_EVENTS, 0) AS LINE_BAD_REF_GR_EVENTS,
    COALESCE(s.LINE_BAD_REF_GR_OWN_OK_EVENTS, 0) AS LINE_BAD_REF_GR_OWN_OK_EVENTS,
    COALESCE(s.LINE_BAD_ONLY_VGABE2_LINES, 0) AS LINE_BAD_ONLY_VGABE2_LINES,
    COALESCE(s.NEG_NET_LINES, 0) AS NEG_NET_LINES,
    COALESCE(s.NEG_NET_GR_EVENTS, 0) AS NEG_NET_GR_EVENTS,
    COALESCE(s.IND_AMT_ON_BADLINE_OWN_OK, 0) AS IND_AMT_ON_BADLINE_OWN_OK,
    COALESCE(s.IND_AMT_ON_NEG_NET, 0) AS IND_AMT_ON_NEG_NET,
    COALESCE(s.TCURF_BUDAT_DIFF_EVENTS, 0) AS TCURF_BUDAT_DIFF_EVENTS,
    COALESCE(s.TCURF_BUDAT_DELTA, 0) AS TCURF_BUDAT_DELTA,
    COALESCE(s.TCURF_TIE_EVENTS, 0) AS TCURF_TIE_EVENTS,
    COALESCE(s.TCURF_FACTOR_INVALID_EVENTS, 0) AS TCURF_FACTOR_INVALID_EVENTS,
    COALESCE(s.DIAG_STORED_AMOUNT, 0) AS DIAG_STORED_AMOUNT,
    COALESCE(s.IND_MINUS_DIAG_DELTA, 0) AS IND_MINUS_DIAG_DELTA,
    COALESCE(s.DIAG_MINUS_IND_COUNTED_DELTA, 0) AS DIAG_MINUS_IND_COUNTED_DELTA,
    COALESCE(s.EKBE_WAERS_DIFF_EVENTS, 0) AS EKBE_WAERS_DIFF_EVENTS,
    COALESCE(s.PEINH_NOT_1_EVENTS, 0) AS PEINH_NOT_1_EVENTS,
    COALESCE(s.PEINH_100_EVENTS, 0) AS PEINH_100_EVENTS,
    COALESCE(s.PEINH_INVALID_EVENTS, 0) AS PEINH_INVALID_EVENTS,
    COALESCE(s.DOC_TCURX_MISSING_EVENTS, 0) AS DOC_TCURX_MISSING_EVENTS,
    COALESCE(s.LOCAL_TCURX_MISSING_EVENTS, 0) AS LOCAL_TCURX_MISSING_EVENTS,
    COALESCE(s.DOC_DECIMALS_NE_2_EVENTS, 0) AS DOC_DECIMALS_NE_2_EVENTS,
    COALESCE(s.LOCAL_DECIMALS_NE_2_EVENTS, 0) AS LOCAL_DECIMALS_NE_2_EVENTS,
    COALESCE(s.IND_COUNTED_NO_PEINH_DELTA, 0) AS IND_COUNTED_NO_PEINH_DELTA,
    COALESCE(s.IND_COUNTED_NO_TCURX_DELTA, 0) AS IND_COUNTED_NO_TCURX_DELTA,
    COALESCE(s.H_RECEIPTS, 0) AS H_RECEIPTS,
    COALESCE(s.S_RECEIPTS, 0) AS S_RECEIPTS,
    COALESCE(s.INVALID_SHKZG_EVENTS, 0) AS INVALID_SHKZG_EVENTS,
    COALESCE(s.H_ABS_AMOUNT, 0) AS H_ABS_AMOUNT,
    COALESCE(s.UNSIGNED_MINUS_SIGNED_IND, 0) AS UNSIGNED_MINUS_SIGNED_IND,
    COALESCE(s.SRC_IND_PRE_AMOUNT, 0) - COALESCE(r.REF_PRE_AMOUNT, 0) AS DELTA_IND_PRE_MINUS_REF_PRE,
    COALESCE(a.APP_COUNTED_AMOUNT, 0) - COALESCE(s.SRC_RULE_COUNTED_IND_AMOUNT, 0) AS DELTA_APP_MINUS_IND_COUNTED,
    COALESCE(a.APP_COUNTED_AMOUNT, 0) - COALESCE(r.REF_POST_AMOUNT, 0) AS DELTA_APP_MINUS_REF_POST,
    CASE WHEN b.BASIS = 'DOCUMENT'
         THEN COALESCE(s.SRC_IND_PRE_AMOUNT, 0) - COALESCE(l.APP_LISTED_DOC_AMOUNT, 0) - COALESCE(a.APP_COUNTED_AMOUNT, 0)
         ELSE COALESCE(s.SRC_IND_PRE_AMOUNT, 0) - COALESCE(a.APP_COUNTED_AMOUNT, 0) END AS RECON_DELTA_USING_IND,
    CASE WHEN b.BASIS = 'DOCUMENT'
         THEN COALESCE(r.REF_PRE_AMOUNT, 0) - COALESCE(l.APP_LISTED_DOC_AMOUNT, 0) - COALESCE(a.APP_COUNTED_AMOUNT, 0)
         ELSE COALESCE(r.REF_PRE_AMOUNT, 0) - COALESCE(a.APP_COUNTED_AMOUNT, 0) END AS RECON_DELTA_USING_REF_PRE,
    CASE WHEN b.BASIS = 'DOCUMENT'
         THEN COALESCE(r.REF_POST_AMOUNT, 0) - COALESCE(l.APP_LISTED_DOC_AMOUNT, 0) - COALESCE(a.APP_COUNTED_AMOUNT, 0)
         ELSE COALESCE(r.REF_POST_AMOUNT, 0) - COALESCE(a.APP_COUNTED_AMOUNT, 0) END AS RECON_DELTA_USING_REF_POST,
    CASE WHEN b.BASIS = 'DOCUMENT'
         THEN CAST(COALESCE(l.APP_LISTED_DOC_AMOUNT, 0) - COALESCE(s.SRC_RULE_LISTED_IND_AMOUNT, 0) AS DECIMAL(38,10))
         ELSE CAST(NULL AS DECIMAL(38,10)) END AS DELTA_LISTED_APP_DOC_MINUS_IND_RULE,
    CASE WHEN COALESCE(s.LISTED_IN_REF_POST_LINES, 0) > 0 THEN 1 ELSE 0 END AS FLAG_LISTED_IN_REF_POST,
    CASE WHEN COALESCE(s.SRC_IND_PRE_AMOUNT, 0) - COALESCE(r.REF_PRE_AMOUNT, 0) = 0 THEN 1 ELSE 0 END AS FLAG_IND_PRE_EQUALS_REF_PRE,
    CASE WHEN COALESCE(a.APP_COUNTED_AMOUNT, 0) - COALESCE(s.SRC_RULE_COUNTED_IND_AMOUNT, 0) = 0 THEN 1 ELSE 0 END AS FLAG_APP_COUNTED_EQUALS_IND,
    CASE WHEN COALESCE(a.APP_COUNTED_AMOUNT, 0) - COALESCE(r.REF_POST_AMOUNT, 0) = 0 THEN 1 ELSE 0 END AS FLAG_APP_COUNTED_EQUALS_REF_POST,
    CASE WHEN COALESCE(a.APP_COUNTED_AMOUNT, 0) - COALESCE(s.SRC_RULE_COUNTED_IND_AMOUNT, 0) <> 0
              AND COALESCE(a.APP_COUNTED_AMOUNT, 0) - COALESCE(s.SRC_RULE_COUNTED_IND_AMOUNT, 0)
                  = COALESCE(s.IND_COUNTED_NO_PEINH_DELTA, 0)
         THEN 1 ELSE 0 END AS FLAG_APP_DELTA_EQUALS_NO_PEINH,
    CASE WHEN COALESCE(a.APP_COUNTED_AMOUNT, 0) - COALESCE(s.SRC_RULE_COUNTED_IND_AMOUNT, 0) <> 0
              AND COALESCE(a.APP_COUNTED_AMOUNT, 0) - COALESCE(s.SRC_RULE_COUNTED_IND_AMOUNT, 0)
                  = COALESCE(s.IND_COUNTED_NO_TCURX_DELTA, 0)
         THEN 1 ELSE 0 END AS FLAG_APP_DELTA_EQUALS_NO_TCURX,
    CASE WHEN COALESCE(s.H_ABS_AMOUNT, 0) > 0
              AND (COALESCE(a.APP_COUNTED_AMOUNT, 0) - COALESCE(s.SRC_RULE_COUNTED_IND_AMOUNT, 0)
                     = 2 * COALESCE(s.H_ABS_AMOUNT, 0)
                OR COALESCE(a.APP_COUNTED_AMOUNT, 0) - COALESCE(s.SRC_RULE_COUNTED_IND_AMOUNT, 0)
                     = -2 * COALESCE(s.H_ABS_AMOUNT, 0))
         THEN 1 ELSE 0 END AS FLAG_APP_DELTA_EQUALS_SIGN_FLIP,
    CASE WHEN COALESCE(a.APP_COUNTED_AMOUNT, 0) - COALESCE(s.SRC_RULE_COUNTED_IND_AMOUNT, 0) <> 0
              AND COALESCE(a.APP_COUNTED_AMOUNT, 0) - COALESCE(s.SRC_RULE_COUNTED_IND_AMOUNT, 0)
                  = COALESCE(s.DIAG_MINUS_IND_COUNTED_DELTA, 0)
         THEN 1 ELSE 0 END AS FLAG_APP_DELTA_EQUALS_STORED,
    CASE WHEN b.BASIS = 'LOCAL'
              AND COALESCE(a.APP_COUNTED_AMOUNT, 0) = COALESCE(s.SRC_RULE_COUNTED_IND_AMOUNT, 0)
              AND COALESCE(r.REF_PRE_AMOUNT, 0) - COALESCE(a.APP_COUNTED_AMOUNT, 0) <> 0
              AND COALESCE(r.REF_PRE_AMOUNT, 0) - COALESCE(a.APP_COUNTED_AMOUNT, 0)
                  = COALESCE(s.SRC_RULE_LISTED_REF_AMOUNT, 0)
         THEN 1 ELSE 0 END AS FLAG_LOCAL_RESIDUAL_EXPLAINED_BY_LISTED,
    CASE WHEN b.BASIS = 'DOCUMENT'
              AND COALESCE(l.APP_LISTED_DOC_AMOUNT, 0) - COALESCE(s.SRC_RULE_LISTED_IND_AMOUNT, 0) = 0
         THEN 1 ELSE 0 END AS FLAG_DOC_LISTED_APP_EQUALS_IND
  FROM bases b
  LEFT JOIN src_basis s ON s.BASIS = b.BASIS AND s.CCY = b.CCY
  LEFT JOIN ref_basis r ON r.BASIS = b.BASIS AND r.CCY = b.CCY
  LEFT JOIN app_basis a ON a.BASIS = b.BASIS AND a.CCY = b.CCY
  LEFT JOIN listed_basis l ON l.BASIS = b.BASIS AND l.CCY = b.CCY
  CROSS JOIN blank_marker bm
  CROSS JOIN listed_unparsed up
)
SELECT BASIS, CCY, METRIC, VALUE_DEC, FLAG
FROM (
  SELECT BASIS, CCY, 'SRC_PRE_LINES' AS METRIC, CAST(SRC_PRE_LINES AS DECIMAL(38,10)) AS VALUE_DEC, CAST(NULL AS INTEGER) AS FLAG FROM m
  UNION ALL SELECT BASIS, CCY, 'SRC_IND_PRE_AMOUNT', CAST(SRC_IND_PRE_AMOUNT AS DECIMAL(38,10)), CAST(NULL AS INTEGER) FROM m
  UNION ALL SELECT BASIS, CCY, 'SRC_IND_NULL_AMOUNT_LINES', CAST(SRC_IND_NULL_AMOUNT_LINES AS DECIMAL(38,10)), CAST(NULL AS INTEGER) FROM m
  UNION ALL SELECT BASIS, CCY, 'SRC_RULE_COUNTED_LINES', CAST(SRC_RULE_COUNTED_LINES AS DECIMAL(38,10)), CAST(NULL AS INTEGER) FROM m
  UNION ALL SELECT BASIS, CCY, 'SRC_RULE_COUNTED_IND_AMOUNT', CAST(SRC_RULE_COUNTED_IND_AMOUNT AS DECIMAL(38,10)), CAST(NULL AS INTEGER) FROM m
  UNION ALL SELECT BASIS, CCY, 'SRC_RULE_NO_RATE_LINES', CAST(SRC_RULE_NO_RATE_LINES AS DECIMAL(38,10)), CAST(NULL AS INTEGER) FROM m
  UNION ALL SELECT BASIS, CCY, 'SRC_RULE_HIST_CURR_LINES', CAST(SRC_RULE_HIST_CURR_LINES AS DECIMAL(38,10)), CAST(NULL AS INTEGER) FROM m
  UNION ALL SELECT BASIS, CCY, 'SRC_RULE_BLANK_DOC_LINES', CAST(SRC_RULE_BLANK_DOC_LINES AS DECIMAL(38,10)), CAST(NULL AS INTEGER) FROM m
  UNION ALL SELECT BASIS, CCY, 'SRC_RULE_LISTED_LINES', CAST(SRC_RULE_LISTED_LINES AS DECIMAL(38,10)), CAST(NULL AS INTEGER) FROM m
  UNION ALL SELECT BASIS, CCY, 'SRC_RULE_LISTED_IND_AMOUNT', CAST(SRC_RULE_LISTED_IND_AMOUNT AS DECIMAL(38,10)), CAST(NULL AS INTEGER) FROM m
  UNION ALL SELECT BASIS, CCY, 'SRC_RULE_LISTED_REF_AMOUNT', CAST(SRC_RULE_LISTED_REF_AMOUNT AS DECIMAL(38,10)), CAST(NULL AS INTEGER) FROM m
  UNION ALL SELECT BASIS, CCY, 'REF_PRE_LINES', CAST(REF_PRE_LINES AS DECIMAL(38,10)), CAST(NULL AS INTEGER) FROM m
  UNION ALL SELECT BASIS, CCY, 'REF_PRE_AMOUNT', CAST(REF_PRE_AMOUNT AS DECIMAL(38,10)), CAST(NULL AS INTEGER) FROM m
  UNION ALL SELECT BASIS, CCY, 'REF_PRE_NULL_AMOUNT_LINES', CAST(REF_PRE_NULL_AMOUNT_LINES AS DECIMAL(38,10)), CAST(NULL AS INTEGER) FROM m
  UNION ALL SELECT BASIS, CCY, 'REF_POST_LINES', CAST(REF_POST_LINES AS DECIMAL(38,10)), CAST(NULL AS INTEGER) FROM m
  UNION ALL SELECT BASIS, CCY, 'REF_POST_AMOUNT', CAST(REF_POST_AMOUNT AS DECIMAL(38,10)), CAST(NULL AS INTEGER) FROM m
  UNION ALL SELECT BASIS, CCY, 'REF_EXCLUDED_LINES', CAST(REF_EXCLUDED_LINES AS DECIMAL(38,10)), CAST(NULL AS INTEGER) FROM m
  UNION ALL SELECT BASIS, CCY, 'REF_ONLY_KEYS', CAST(REF_ONLY_KEYS AS DECIMAL(38,10)), CAST(NULL AS INTEGER) FROM m
  UNION ALL SELECT BASIS, CCY, 'REF_FORMULA_DIFF_ROWS', CAST(REF_FORMULA_DIFF_ROWS AS DECIMAL(38,10)), CAST(NULL AS INTEGER) FROM m
  UNION ALL SELECT BASIS, CCY, 'APP_COUNTED_LINES', CAST(APP_COUNTED_LINES AS DECIMAL(38,10)), CAST(NULL AS INTEGER) FROM m
  UNION ALL SELECT BASIS, CCY, 'APP_COUNTED_AMOUNT', CAST(APP_COUNTED_AMOUNT AS DECIMAL(38,10)), CAST(NULL AS INTEGER) FROM m
  UNION ALL SELECT BASIS, CCY, 'APP_COUNTED_SRC_KEY_MATCHED', CAST(APP_COUNTED_SRC_KEY_MATCHED AS DECIMAL(38,10)), CAST(NULL AS INTEGER) FROM m
  UNION ALL SELECT BASIS, CCY, 'APP_COUNTED_ONLY_APP_KEYS', CAST(APP_COUNTED_ONLY_APP_KEYS AS DECIMAL(38,10)), CAST(NULL AS INTEGER) FROM m
  UNION ALL SELECT BASIS, CCY, 'APP_COUNTED_ONLY_APP_AMOUNT', CAST(APP_COUNTED_ONLY_APP_AMOUNT AS DECIMAL(38,10)), CAST(NULL AS INTEGER) FROM m
  UNION ALL SELECT BASIS, CCY, 'APP_LISTED_RECORDS', CAST(APP_LISTED_RECORDS AS DECIMAL(38,10)), CAST(NULL AS INTEGER) FROM m
  UNION ALL SELECT BASIS, CCY, 'APP_LISTED_DOC_AMOUNT', CAST(APP_LISTED_DOC_AMOUNT AS DECIMAL(38,10)), CAST(NULL AS INTEGER) FROM m
  UNION ALL SELECT BASIS, CCY, 'APP_BLANK_DOC_RECORDS', CAST(APP_BLANK_DOC_RECORDS AS DECIMAL(38,10)), CAST(NULL AS INTEGER) FROM m
  UNION ALL SELECT BASIS, CCY, 'APP_LISTED_UNPARSED_RECORDS', CAST(APP_LISTED_UNPARSED_RECORDS AS DECIMAL(38,10)), CAST(NULL AS INTEGER) FROM m
  UNION ALL SELECT BASIS, CCY, 'SRC_REF_KEY_MATCHED', CAST(SRC_REF_KEY_MATCHED AS DECIMAL(38,10)), CAST(NULL AS INTEGER) FROM m
  UNION ALL SELECT BASIS, CCY, 'SRC_REF_KEY_NOT_FOUND', CAST(SRC_REF_KEY_NOT_FOUND AS DECIMAL(38,10)), CAST(NULL AS INTEGER) FROM m
  UNION ALL SELECT BASIS, CCY, 'SRC_REF_KEY_DUP_EVENTS', CAST(SRC_REF_KEY_DUP_EVENTS AS DECIMAL(38,10)), CAST(NULL AS INTEGER) FROM m
  UNION ALL SELECT BASIS, CCY, 'SRC_APP_KEY_MATCHED', CAST(SRC_APP_KEY_MATCHED AS DECIMAL(38,10)), CAST(NULL AS INTEGER) FROM m
  UNION ALL SELECT BASIS, CCY, 'MATCH_APP_IND_KEYS', CAST(MATCH_APP_IND_KEYS AS DECIMAL(38,10)), CAST(NULL AS INTEGER) FROM m
  UNION ALL SELECT BASIS, CCY, 'DIFF_APP_IND_KEYS', CAST(DIFF_APP_IND_KEYS AS DECIMAL(38,10)), CAST(NULL AS INTEGER) FROM m
  UNION ALL SELECT BASIS, CCY, 'DELTA_APP_MINUS_IND_ON_COMMON', CAST(DELTA_APP_MINUS_IND_ON_COMMON AS DECIMAL(38,10)), CAST(NULL AS INTEGER) FROM m
  UNION ALL SELECT BASIS, CCY, 'MATCH_REF_IND_KEYS', CAST(MATCH_REF_IND_KEYS AS DECIMAL(38,10)), CAST(NULL AS INTEGER) FROM m
  UNION ALL SELECT BASIS, CCY, 'DIFF_REF_IND_KEYS', CAST(DIFF_REF_IND_KEYS AS DECIMAL(38,10)), CAST(NULL AS INTEGER) FROM m
  UNION ALL SELECT BASIS, CCY, 'DELTA_REF_MINUS_IND_ON_COMMON', CAST(DELTA_REF_MINUS_IND_ON_COMMON AS DECIMAL(38,10)), CAST(NULL AS INTEGER) FROM m
  UNION ALL SELECT BASIS, CCY, 'MATCH_APP_REF_KEYS', CAST(MATCH_APP_REF_KEYS AS DECIMAL(38,10)), CAST(NULL AS INTEGER) FROM m
  UNION ALL SELECT BASIS, CCY, 'DIFF_APP_REF_KEYS', CAST(DIFF_APP_REF_KEYS AS DECIMAL(38,10)), CAST(NULL AS INTEGER) FROM m
  UNION ALL SELECT BASIS, CCY, 'DELTA_APP_MINUS_REF_ON_COMMON', CAST(DELTA_APP_MINUS_REF_ON_COMMON AS DECIMAL(38,10)), CAST(NULL AS INTEGER) FROM m
  UNION ALL SELECT BASIS, CCY, 'REF_FORMULA_DIFF_EVENTS', CAST(REF_FORMULA_DIFF_EVENTS AS DECIMAL(38,10)), CAST(NULL AS INTEGER) FROM m
  UNION ALL SELECT BASIS, CCY, 'DELTA_IND_PRE_MINUS_REF_PRE', CAST(DELTA_IND_PRE_MINUS_REF_PRE AS DECIMAL(38,10)), CAST(NULL AS INTEGER) FROM m
  UNION ALL SELECT BASIS, CCY, 'DELTA_APP_MINUS_IND_COUNTED', CAST(DELTA_APP_MINUS_IND_COUNTED AS DECIMAL(38,10)), CAST(NULL AS INTEGER) FROM m
  UNION ALL SELECT BASIS, CCY, 'DELTA_APP_MINUS_REF_POST', CAST(DELTA_APP_MINUS_REF_POST AS DECIMAL(38,10)), CAST(NULL AS INTEGER) FROM m
  UNION ALL SELECT BASIS, CCY, 'RECON_DELTA_USING_IND', CAST(RECON_DELTA_USING_IND AS DECIMAL(38,10)), CAST(NULL AS INTEGER) FROM m
  UNION ALL SELECT BASIS, CCY, 'RECON_DELTA_USING_REF_PRE', CAST(RECON_DELTA_USING_REF_PRE AS DECIMAL(38,10)), CAST(NULL AS INTEGER) FROM m
  UNION ALL SELECT BASIS, CCY, 'RECON_DELTA_USING_REF_POST', CAST(RECON_DELTA_USING_REF_POST AS DECIMAL(38,10)), CAST(NULL AS INTEGER) FROM m
  UNION ALL SELECT BASIS, CCY, 'DELTA_LISTED_APP_DOC_MINUS_IND_RULE', CAST(COALESCE(DELTA_LISTED_APP_DOC_MINUS_IND_RULE, 0) AS DECIMAL(38,10)), CAST(NULL AS INTEGER) FROM m
  UNION ALL SELECT BASIS, CCY, 'LISTED_IN_REF_POST_LINES', CAST(LISTED_IN_REF_POST_LINES AS DECIMAL(38,10)), CAST(NULL AS INTEGER) FROM m
  UNION ALL SELECT BASIS, CCY, 'OWN_HSWAE_NULL_LINES', CAST(OWN_HSWAE_NULL_LINES AS DECIMAL(38,10)), CAST(NULL AS INTEGER) FROM m
  UNION ALL SELECT BASIS, CCY, 'OWN_HSWAE_BLANK_LINES', CAST(OWN_HSWAE_BLANK_LINES AS DECIMAL(38,10)), CAST(NULL AS INTEGER) FROM m
  UNION ALL SELECT BASIS, CCY, 'OWN_HSWAE_DIFF_LINES', CAST(OWN_HSWAE_DIFF_LINES AS DECIMAL(38,10)), CAST(NULL AS INTEGER) FROM m
  UNION ALL SELECT BASIS, CCY, 'LINE_BAD_REF_LINES', CAST(LINE_BAD_REF_LINES AS DECIMAL(38,10)), CAST(NULL AS INTEGER) FROM m
  UNION ALL SELECT BASIS, CCY, 'LINE_BAD_REF_GR_EVENTS', CAST(LINE_BAD_REF_GR_EVENTS AS DECIMAL(38,10)), CAST(NULL AS INTEGER) FROM m
  UNION ALL SELECT BASIS, CCY, 'LINE_BAD_REF_GR_OWN_OK_EVENTS', CAST(LINE_BAD_REF_GR_OWN_OK_EVENTS AS DECIMAL(38,10)), CAST(NULL AS INTEGER) FROM m
  UNION ALL SELECT BASIS, CCY, 'LINE_BAD_ONLY_VGABE2_LINES', CAST(LINE_BAD_ONLY_VGABE2_LINES AS DECIMAL(38,10)), CAST(NULL AS INTEGER) FROM m
  UNION ALL SELECT BASIS, CCY, 'NEG_NET_LINES', CAST(NEG_NET_LINES AS DECIMAL(38,10)), CAST(NULL AS INTEGER) FROM m
  UNION ALL SELECT BASIS, CCY, 'NEG_NET_GR_EVENTS', CAST(NEG_NET_GR_EVENTS AS DECIMAL(38,10)), CAST(NULL AS INTEGER) FROM m
  UNION ALL SELECT BASIS, CCY, 'IND_AMT_ON_BADLINE_OWN_OK', CAST(IND_AMT_ON_BADLINE_OWN_OK AS DECIMAL(38,10)), CAST(NULL AS INTEGER) FROM m
  UNION ALL SELECT BASIS, CCY, 'IND_AMT_ON_NEG_NET', CAST(IND_AMT_ON_NEG_NET AS DECIMAL(38,10)), CAST(NULL AS INTEGER) FROM m
  UNION ALL SELECT BASIS, CCY, 'TCURF_BUDAT_DIFF_EVENTS', CAST(TCURF_BUDAT_DIFF_EVENTS AS DECIMAL(38,10)), CAST(NULL AS INTEGER) FROM m
  UNION ALL SELECT BASIS, CCY, 'TCURF_BUDAT_DELTA', CAST(TCURF_BUDAT_DELTA AS DECIMAL(38,10)), CAST(NULL AS INTEGER) FROM m
  UNION ALL SELECT BASIS, CCY, 'TCURF_TIE_EVENTS', CAST(TCURF_TIE_EVENTS AS DECIMAL(38,10)), CAST(NULL AS INTEGER) FROM m
  UNION ALL SELECT BASIS, CCY, 'TCURF_FACTOR_INVALID_EVENTS', CAST(TCURF_FACTOR_INVALID_EVENTS AS DECIMAL(38,10)), CAST(NULL AS INTEGER) FROM m
  UNION ALL SELECT BASIS, CCY, 'DIAG_STORED_AMOUNT', CAST(DIAG_STORED_AMOUNT AS DECIMAL(38,10)), CAST(NULL AS INTEGER) FROM m
  UNION ALL SELECT BASIS, CCY, 'IND_MINUS_DIAG_DELTA', CAST(IND_MINUS_DIAG_DELTA AS DECIMAL(38,10)), CAST(NULL AS INTEGER) FROM m
  UNION ALL SELECT BASIS, CCY, 'DIAG_MINUS_IND_COUNTED_DELTA', CAST(DIAG_MINUS_IND_COUNTED_DELTA AS DECIMAL(38,10)), CAST(NULL AS INTEGER) FROM m
  UNION ALL SELECT BASIS, CCY, 'EKBE_WAERS_DIFF_EVENTS', CAST(EKBE_WAERS_DIFF_EVENTS AS DECIMAL(38,10)), CAST(NULL AS INTEGER) FROM m
  UNION ALL SELECT BASIS, CCY, 'PEINH_NOT_1_EVENTS', CAST(PEINH_NOT_1_EVENTS AS DECIMAL(38,10)), CAST(NULL AS INTEGER) FROM m
  UNION ALL SELECT BASIS, CCY, 'PEINH_100_EVENTS', CAST(PEINH_100_EVENTS AS DECIMAL(38,10)), CAST(NULL AS INTEGER) FROM m
  UNION ALL SELECT BASIS, CCY, 'PEINH_INVALID_EVENTS', CAST(PEINH_INVALID_EVENTS AS DECIMAL(38,10)), CAST(NULL AS INTEGER) FROM m
  UNION ALL SELECT BASIS, CCY, 'DOC_TCURX_MISSING_EVENTS', CAST(DOC_TCURX_MISSING_EVENTS AS DECIMAL(38,10)), CAST(NULL AS INTEGER) FROM m
  UNION ALL SELECT BASIS, CCY, 'LOCAL_TCURX_MISSING_EVENTS', CAST(LOCAL_TCURX_MISSING_EVENTS AS DECIMAL(38,10)), CAST(NULL AS INTEGER) FROM m
  UNION ALL SELECT BASIS, CCY, 'DOC_DECIMALS_NE_2_EVENTS', CAST(DOC_DECIMALS_NE_2_EVENTS AS DECIMAL(38,10)), CAST(NULL AS INTEGER) FROM m
  UNION ALL SELECT BASIS, CCY, 'LOCAL_DECIMALS_NE_2_EVENTS', CAST(LOCAL_DECIMALS_NE_2_EVENTS AS DECIMAL(38,10)), CAST(NULL AS INTEGER) FROM m
  UNION ALL SELECT BASIS, CCY, 'IND_COUNTED_NO_PEINH_DELTA', CAST(IND_COUNTED_NO_PEINH_DELTA AS DECIMAL(38,10)), CAST(NULL AS INTEGER) FROM m
  UNION ALL SELECT BASIS, CCY, 'IND_COUNTED_NO_TCURX_DELTA', CAST(IND_COUNTED_NO_TCURX_DELTA AS DECIMAL(38,10)), CAST(NULL AS INTEGER) FROM m
  UNION ALL SELECT BASIS, CCY, 'H_RECEIPTS', CAST(H_RECEIPTS AS DECIMAL(38,10)), CAST(NULL AS INTEGER) FROM m
  UNION ALL SELECT BASIS, CCY, 'S_RECEIPTS', CAST(S_RECEIPTS AS DECIMAL(38,10)), CAST(NULL AS INTEGER) FROM m
  UNION ALL SELECT BASIS, CCY, 'INVALID_SHKZG_EVENTS', CAST(INVALID_SHKZG_EVENTS AS DECIMAL(38,10)), CAST(NULL AS INTEGER) FROM m
  UNION ALL SELECT BASIS, CCY, 'H_ABS_AMOUNT', CAST(H_ABS_AMOUNT AS DECIMAL(38,10)), CAST(NULL AS INTEGER) FROM m
  UNION ALL SELECT BASIS, CCY, 'UNSIGNED_MINUS_SIGNED_IND', CAST(UNSIGNED_MINUS_SIGNED_IND AS DECIMAL(38,10)), CAST(NULL AS INTEGER) FROM m
  UNION ALL SELECT BASIS, CCY, 'FLAG_LISTED_IN_REF_POST', CAST(0 AS DECIMAL(38,10)), CAST(FLAG_LISTED_IN_REF_POST AS INTEGER) FROM m
  UNION ALL SELECT BASIS, CCY, 'FLAG_IND_PRE_EQUALS_REF_PRE', CAST(0 AS DECIMAL(38,10)), CAST(FLAG_IND_PRE_EQUALS_REF_PRE AS INTEGER) FROM m
  UNION ALL SELECT BASIS, CCY, 'FLAG_APP_COUNTED_EQUALS_IND', CAST(0 AS DECIMAL(38,10)), CAST(FLAG_APP_COUNTED_EQUALS_IND AS INTEGER) FROM m
  UNION ALL SELECT BASIS, CCY, 'FLAG_APP_COUNTED_EQUALS_REF_POST', CAST(0 AS DECIMAL(38,10)), CAST(FLAG_APP_COUNTED_EQUALS_REF_POST AS INTEGER) FROM m
  UNION ALL SELECT BASIS, CCY, 'FLAG_APP_DELTA_EQUALS_NO_PEINH', CAST(0 AS DECIMAL(38,10)), CAST(FLAG_APP_DELTA_EQUALS_NO_PEINH AS INTEGER) FROM m
  UNION ALL SELECT BASIS, CCY, 'FLAG_APP_DELTA_EQUALS_NO_TCURX', CAST(0 AS DECIMAL(38,10)), CAST(FLAG_APP_DELTA_EQUALS_NO_TCURX AS INTEGER) FROM m
  UNION ALL SELECT BASIS, CCY, 'FLAG_APP_DELTA_EQUALS_SIGN_FLIP', CAST(0 AS DECIMAL(38,10)), CAST(FLAG_APP_DELTA_EQUALS_SIGN_FLIP AS INTEGER) FROM m
  UNION ALL SELECT BASIS, CCY, 'FLAG_APP_DELTA_EQUALS_STORED', CAST(0 AS DECIMAL(38,10)), CAST(FLAG_APP_DELTA_EQUALS_STORED AS INTEGER) FROM m
  UNION ALL SELECT BASIS, CCY, 'FLAG_LOCAL_RESIDUAL_EXPLAINED_BY_LISTED', CAST(0 AS DECIMAL(38,10)), CAST(FLAG_LOCAL_RESIDUAL_EXPLAINED_BY_LISTED AS INTEGER) FROM m
  UNION ALL SELECT BASIS, CCY, 'FLAG_DOC_LISTED_APP_EQUALS_IND', CAST(0 AS DECIMAL(38,10)), CAST(FLAG_DOC_LISTED_APP_EQUALS_IND AS INTEGER) FROM m
) benchmark
ORDER BY BASIS, METRIC
LIMIT 200;
