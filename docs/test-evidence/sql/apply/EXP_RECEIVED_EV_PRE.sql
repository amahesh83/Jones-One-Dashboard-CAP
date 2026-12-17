-- EXP_RECEIVED_EV_PRE.sql: apply-ready Received PRE-exclusion control view. NOT APPLIED.
--
-- Status: NOT APPLIED. No HANA session was used to write or run this file, and nothing here is
-- deployed fact. Owner-authorized session only: an owner-authorized session may run the STEP 0
-- capture and validation SELECTs below (SELECT-only, counts/flags only out of the session), and
-- may run the single CREATE OR REPLACE VIEW only on the owner's instruction. An agent never runs
-- this file. Value-free in what may leave the session: validation returns groups (company, posting
-- month, basis, currency) and counts only -- no document/supplier keys and no amounts. The view's
-- AMOUNT column is for in-session comparison only; sums are never exported or recorded (same rule
-- as docs/test-evidence/sql/received-pre-exclusion-control.sql:1-9).
--
-- Placeholder: <REF> = the reference schema holding TR_PO_HIST_EV / TR_PO_LINE_EV / TR_LEDGER_EV
-- (the runbook example schema is JOD_TESTREF; the owner substitutes the real schema name before
-- applying, including inside the STEP 0 string literal). Those _EV relations were built for one
-- client (MANDT = '<CLIENT>' at creation, 62-event-basis.sql:18,50), so the view needs no client
-- bind and no source-schema reference: it reads the already client-scoped reference tables only.
--
-- What this defines, in one CREATE OR REPLACE VIEW statement (STEP 1):
--   Relation:  <REF>.EXP_RECEIVED_EV_PRE
--   Grain:     one row per (BUKRS, PERIOD, BASIS, CCY) -- EXACTLY the grain the app compares
--              (load/controls.ts:29 PERIOD_SHAPE; runbook oracle-as-control-source.md Received row).
--   Columns:   BUKRS, PERIOD, BASIS, CCY, LINES, AMOUNT (the six mapped control columns), plus
--              four diagnostic count columns (below; never extra grain, never mapped -- see the
--              mapping note): HIST_CURR_LINES, NO_RATE_LINES and
--              BLANK_DOC_LINES size the app's listed-receipt reasons; STRUCTURAL_STOP_LINES is the
--              whole-population blank-company count (repeated on every row, never a grain).
--   PERIOD:    SUBSTRING(BUDAT,1,6) = YYYYMM (62-event-basis.sql:69). load/controls.ts accepts
--              YYYYMM or YYYY-MM: controlRows filters PERIOD LIKE '<load_year>%' (:83) and then
--              rewrites ^YYYYMM$ to YYYY-MM (:90-91), matching receivedTotals, which slices the
--              ISO posting date to 7 chars (srv/core-received.ts:356).
--   BASIS:     'DOCUMENT' |
--              'LOCAL' only. controlRows throws on any other basis (load/controls.ts:93), so this
--              view deliberately emits NO 'UNVALUED' row: blank-document-currency receipts have no
--              DOCUMENT currency group on either side, and the app synthesises the count-only
--              UNVALUED/XXX marker itself on BOTH sides (srv/received-exceptions.ts:162-185).
--              They are counted here only as the BLANK_DOC_LINES diagnostic (and in validation V4).
--   Population (PRE-exclusion): VGABE = '1' receipt events (62-event-basis.sql:39-47,69-75);
--              selected categories = the app's effective set, default BSTYP 'F' = CATEGORY 'PO'
--              (62-event-basis.sql:25 maps 'F'->'PO'; srv/core-received.ts:81 defaults
--              categories ['F'], :155 keeps only those BSTYPs; received-pre-exclusion-control.sql
--              :15-16,32-33). NOT a blanket all-category filter, and CATEGORY is aggregated away,
--              never a published key. Every PO line stays in regardless of EXCL_REASON: there is
--              NO TR_LEDGER_EV join and NO exclusion predicate in STEP 1 (contrast the
--              post-exclusion EXP_RECEIVED_EV at 62-event-basis.sql:70-71, EXCL_REASON IS NULL).
--   Amounts:   DOCUMENT = SUM(GR_DOC), LOCAL = SUM(GR_LOCAL) -- the reference's own valuation
--              columns built at 62-event-basis.sql:38-47 and summed by Q1 of
--              received-pre-exclusion-control.sql:43-52. No WRBTR/DMBTR, no PO rate, no company
--              currency is derived here. TODO(valuation): see TODO-3 below.
--   Windows:   no posting-date bind is baked in (a view takes no binds). The view carries every
--              period present in TR_PO_HIST_EV; the app reads only the load year's rows
--              (load/controls.ts:83), as with EXP_RECEIVED_EV (62-event-basis.sql:66-67). Rows
--              with a blank or '00000000' BUDAT are excluded by the guard in STEP 1 (mirroring the
--              'no posting period' structural stop, received-pre-exclusion-control.sql:94); those
--              structural rows belong to that file's Q3 diagnostic, not to this control. The same
--              applies to a blank/NULL BUKRS: a receipt with no usable company is a structural
--              stop (received-pre-exclusion-control.sql:25-26, Q3 'no company' at :93), so STEP 1
--              filters it out of every control group -- it is never grouped under a blank company
--              -- and counted instead in STRUCTURAL_STOP_LINES (below) and validation V5.
--
-- Diagnostic columns (per grain row, count of the group's pre-exclusion VGABE='1' rows; the app's
-- per-receipt classification is precedence-ordered at srv/core-received.ts:220,236,239, and the
-- flags below mirror that precedence so each receipt lands in at most one of the first three):
--   HIST_CURR_LINES:  the app's 'history_currency_mismatch' predicate WITH its precedence guards:
--              history currency blank or <> the line's CCY_LOCAL (:239), counted only when neither
--              'blank_po_currency' (:220, CCY_DOC blank) nor 'no_po_rate' (:236, CCY_DOC <> CCY_LOCAL
--              with no usable factor/rate) already took the receipt. The no-rate guard uses the
--              oracle's own shape (FFACT IS NULL OR RATE IS NULL OR RATE = 0, 62-event-basis.sql:44).
--              One component of the LOCAL count-only subtraction (next column is the other): the app
--              subtracts one LOCAL line (and NO local amount, ever) for every listed receipt EXCEPT
--              blank_po_currency (srv/received-exceptions.ts:117-119,172-173). These columns are
--              evidence for that subtraction, not the subtraction itself: the app subtracts from its
--              own exception list, never from these columns, and a nonzero LOCAL money residual
--              stays a hold, never fabricated away.
--   NO_RATE_LINES:  the app's 'no_po_rate' component of that same LOCAL subtraction: CCY_DOC
--              non-blank, CCY_DOC <> CCY_LOCAL, and FFACT IS NULL OR RATE IS NULL OR RATE = 0
--              (62-event-basis.sql:44, the shape srv/core-received.ts:236 judges from TCURF/WKURS).
--              On LOCAL rows, HIST_CURR_LINES + NO_RATE_LINES sizes the listed receipts the app
--              takes out count-only; neither column carries money.
--   BLANK_DOC_LINES:  CCY_DOC blank (the app's 'blank_po_currency'). Always 0 on DOCUMENT rows
--              (blank-ccy rows have no DOCUMENT group, per Q1's filter
--              received-pre-exclusion-control.sql:46). On LOCAL rows it sizes the blank-currency
--              receipts the app does NOT subtract from LOCAL at all (it makes the UNVALUED marker
--              instead, srv/received-exceptions.ts:162-171), so a LOCAL gap of exactly this size is
--              explained, not a counted-money residual.
--   STRUCTURAL_STOP_LINES:  NOT a per-grain count. It is the whole-population count of
--              pre-exclusion VGABE='1' PO rows with a blank/NULL BUKRS (over the same BUDAT guard
--              as the view), repeated identically on every row via the one-row structural CTE.
--              Never sum it across rows. Those rows are filtered out of LINES/AMOUNT entirely (see
--              Windows above: structural stops, never grouped); this column and validation V5 only make
--              them visible. A nonzero value means such receipts exist and STOP per the contract's
--              Q3 'no company' -- it is a finding to record, not a group to explain away.
--
-- Mapping note -- what the owner must set in jod.load.controls (deploy config, never in git with
-- real values; shape per docs/runbooks/oracle-as-control-source.md:22-27):
--   "received":{"relation":"\"<REF>\".\"EXP_RECEIVED_EV_PRE\"",
--     "columns":{"company_code":"BUKRS","period":"PERIOD","basis":"BASIS","currency":"CCY",
--                "lines":"LINES","total":"AMOUNT"}}
-- Map ONLY those six columns. Do not map HIST_CURR_LINES / NO_RATE_LINES / BLANK_DOC_LINES /
-- STRUCTURAL_STOP_LINES: they are not logical control names, controlRows refuses unlisted logical
-- names (load/controls.ts:64-71), and they exist for the STEP 2 validation queries only. Because
-- PERIOD is mapped, the app reads the load year only and sums repeated groups (load/controls.ts:
-- 83-85); the view emits one row per grain,
-- so no summing is expected. The runtime user needs SELECT on <REF> (owner grants it; runbook:33).
-- Pointing `received` at this view REPLACES the EXP_RECEIVED_EV mapping: keep the old mapping in
-- the session notes so the run can be pointed back (STEP 0 / rollback below).
--
-- Recovery: CREATE OR REPLACE replaces any previous definition of this VIEW. STEP 0 captures that
-- previous definition first -- run it before STEP 1 and keep its output in the owner session. If
-- STEP 0 returns no row, the view does not exist yet and one DROP VIEW <REF>.EXP_RECEIVED_EV_PRE
-- (rollback, below) fully recovers the prior state. If a row WAS returned, DROP alone does not
-- restore it: re-create it from the captured DEFINITION instead. If a TABLE with this name exists
-- (check SYS.TABLES the same way), CREATE OR REPLACE VIEW will not replace it -- stop and ask the
-- owner; do not drop a table on the strength of this file.
--
-- Uncertainties (TODO -- resolve in the owner session, never by guessing here):
--   TODO-1 (STEP 0 catalogue names): SELECT DEFINITION FROM SYS.VIEWS WHERE SCHEMA_NAME = ...
--          AND VIEW_NAME = ... is the prescribed companion query; the SYS.VIEWS column names were
--          NOT verified against a live HANA in writing this file (no HANA access). If a column
--          name differs, adjust the WHERE/SELECT to the session's SYS.VIEWS shape and record the
--          adjustment; do not proceed on an empty result alone until absence is confirmed.
--   TODO-2 (effective categories): 'PO' only is the DEFAULT run selection. If a run selects K/L
--          as well (srv/core-received.ts:84-85 allows the subset F,K,L; the staged run passes its
--          own categories, srv/received-publish.ts:46-47,81-82), this view is wrong for that run:
--          rebuild it with exactly that run's category list before pointing the control at it.
--   TODO-3 (amount rule): GR_DOC/GR_LOCAL are the oracle's columns (62-event-basis.sql:38-47).
--          The cohort rebuild EXP_RECEIVED was NOT reproduced (amounts differ in 327 of 864
--          groups; 50-expected-po-side.sql:4, docs/test-evidence/coverage-and-gaps.md G1), and
--          issue #58 evidence (comment 7792948884) left an unexplained counted-money residual on
--          BOTH bases for SA01/2025-04. This view standardises the pre-exclusion POPULATION and
--          grain; it does not decide which amount rule is right. SUM ignores NULLs, so a LOCAL
--          group containing no-rate receipts counts their lines in LINES but contributes no
--          GR_LOCAL money for them (62-event-basis.sql:44) -- expected under the count-only rule.
--   TODO-4 (validation "post" is the ledger's, not the app's): STEP 2 splits pre/post/excluded by
--          TR_LEDGER_EV.EXCL_REASON (62-event-basis.sql:60-63). The app's counted set differs in
--          general: it ignores 'negative net' and a line-level 'history currency' for receipts,
--          and re-classifies 'no PO rate' per receipt (srv/core-received.ts:67-73). So ledger-post
--          is a diagnostic split, not a prediction of the app total. For the #58 litmus group the
--          two happen to share the shape pre 7 / listed-or-excluded 5 / post 2 -- V2 verifies it
--          in-session; a difference there is a finding to record, not a reason to edit the counts.
--   TODO-5 (diagnostic flags vs the app list): HIST_CURR_FLAG now mirrors the app's precedence
--          exactly in shape -- blank_po_currency (:220) and no_po_rate (:236) guard it, as at :239
--          -- and NO_RATE_FLAG mirrors :236 via the oracle's FFACT/RATE shape (62-event-basis.sql:
--          44) in place of the app's TCURF-as-of-PO-date match and WKURS checks. Remaining gaps:
--          HANA TRIM/blank semantics vs the app's sapBlank, a blank WKURS's representation in the
--          numeric RATE column, and the app's ambiguous-factor STOP (core-received.ts:230-235),
--          which no flag here models. Verify against the app's listed counts by code for the #58
--          group (listed total 5 across ALL codes there -- the comment does not split the code, so
--          neither HIST_CURR_LINES = 5 nor any single component is asserted here; the LOCAL check
--          is HIST_CURR_LINES + NO_RATE_LINES against the app's non-blank listed count).

-- ===== STEP 0 (run FIRST, in the owner session): capture any previous definition =====
-- Replace the '<REF>' string literal with the real reference schema name. Keep the output in the
-- session: it is the only copy of the definition CREATE OR REPLACE is about to replace.
-- Zero rows returned = no such view yet (then DROP VIEW below is the full rollback).
SELECT DEFINITION
FROM SYS.VIEWS
WHERE SCHEMA_NAME = '<REF>' AND VIEW_NAME = 'EXP_RECEIVED_EV_PRE';

-- ===== STEP 1 (owner instruction only): the pre-exclusion control view itself =====
CREATE OR REPLACE VIEW <REF>.EXP_RECEIVED_EV_PRE AS
WITH universe_all AS (
  SELECT l.BUKRS AS BUKRS,
         SUBSTRING(h.BUDAT, 1, 6) AS PERIOD,
         l.CCY_DOC AS CCY_DOC,
         l.CCY_LOCAL AS CCY_LOCAL,
         h.GR_DOC AS GR_DOC,
         h.GR_LOCAL AS GR_LOCAL,
         CASE WHEN l.CCY_DOC IS NULL OR TRIM(l.CCY_DOC) = '' THEN 1 ELSE 0 END AS BLANK_DOC_FLAG,
         CASE WHEN l.CCY_DOC IS NOT NULL AND TRIM(l.CCY_DOC) <> ''
                   AND l.CCY_DOC <> l.CCY_LOCAL
                   AND (l.FFACT IS NULL OR l.RATE IS NULL OR l.RATE = 0)
              THEN 1 ELSE 0 END AS NO_RATE_FLAG,
         CASE WHEN l.CCY_DOC IS NOT NULL AND TRIM(l.CCY_DOC) <> ''
                   AND NOT (l.CCY_DOC <> l.CCY_LOCAL
                            AND (l.FFACT IS NULL OR l.RATE IS NULL OR l.RATE = 0))
                   AND (h.HSWAE IS NULL OR TRIM(h.HSWAE) = '' OR h.HSWAE <> l.CCY_LOCAL)
              THEN 1 ELSE 0 END AS HIST_CURR_FLAG,
         CASE WHEN l.BUKRS IS NULL OR TRIM(l.BUKRS) = '' THEN 1 ELSE 0 END AS STRUCT_FLAG
  FROM <REF>.TR_PO_HIST_EV h
  JOIN <REF>.TR_PO_LINE_EV l ON l.EBELN = h.EBELN AND l.EBELP = h.EBELP
  WHERE h.VGABE = '1'
    AND l.CATEGORY = 'PO'
    AND h.BUDAT IS NOT NULL AND TRIM(h.BUDAT) <> '' AND h.BUDAT <> '00000000'
),
structural AS (
  SELECT COUNT(*) AS STRUCTURAL_STOP_LINES FROM universe_all WHERE STRUCT_FLAG = 1
),
universe AS (
  SELECT BUKRS, PERIOD, CCY_DOC, CCY_LOCAL, GR_DOC, GR_LOCAL,
         HIST_CURR_FLAG, NO_RATE_FLAG, BLANK_DOC_FLAG
  FROM universe_all
  WHERE STRUCT_FLAG = 0
)
SELECT BUKRS, PERIOD, 'DOCUMENT' AS BASIS, CCY_DOC AS CCY,
       COUNT(*) AS LINES, SUM(GR_DOC) AS AMOUNT,
       SUM(HIST_CURR_FLAG) AS HIST_CURR_LINES, SUM(NO_RATE_FLAG) AS NO_RATE_LINES,
       SUM(BLANK_DOC_FLAG) AS BLANK_DOC_LINES,
       MAX(s.STRUCTURAL_STOP_LINES) AS STRUCTURAL_STOP_LINES
FROM universe CROSS JOIN structural s
WHERE CCY_DOC IS NOT NULL AND TRIM(CCY_DOC) <> ''
GROUP BY BUKRS, PERIOD, CCY_DOC
UNION ALL
SELECT BUKRS, PERIOD, 'LOCAL', CCY_LOCAL,
       COUNT(*), SUM(GR_LOCAL),
       SUM(HIST_CURR_FLAG), SUM(NO_RATE_FLAG), SUM(BLANK_DOC_FLAG),
       MAX(s.STRUCTURAL_STOP_LINES)
FROM universe CROSS JOIN structural s
WHERE CCY_LOCAL IS NOT NULL AND TRIM(CCY_LOCAL) <> ''
GROUP BY BUKRS, PERIOD, CCY_LOCAL;

-- ===== STEP 2: validation (SELECT-only, aggregate; counts/flags only out of the session) =====
-- Every join/predicate below is from 62-event-basis.sql / received-pre-exclusion-control.sql.
-- No amounts are selected except inside V3's existence checks on the view grain (counts only).

-- V1. Pre / ledger-post / ledger-excluded per company, period, basis, currency, recomputed from
-- the _EV relations with the TR_LEDGER_EV split (62-event-basis.sql:53-64,69-75). PRE_LINES must
-- equal the view's LINES group by group (checked as a set in V3b). POST_LINES_LEDGER/EXCLUDED_*
-- are the oracle ledger's split -- see TODO-4 before comparing them with any app total. Blank/
-- NULL BUKRS rows are excluded exactly as in the view (structural stops, never grouped); their
-- count is V5, not a row here.
WITH pop AS (
  SELECT l.BUKRS AS BUKRS,
         SUBSTRING(h.BUDAT, 1, 6) AS PERIOD,
         l.CCY_DOC AS CCY_DOC,
         l.CCY_LOCAL AS CCY_LOCAL,
         e.EXCL_REASON AS EXCL_REASON,
         CASE WHEN l.CCY_DOC IS NULL OR TRIM(l.CCY_DOC) = '' THEN 1 ELSE 0 END AS BLANK_DOC_FLAG,
         CASE WHEN l.CCY_DOC IS NOT NULL AND TRIM(l.CCY_DOC) <> ''
                   AND l.CCY_DOC <> l.CCY_LOCAL
                   AND (l.FFACT IS NULL OR l.RATE IS NULL OR l.RATE = 0)
              THEN 1 ELSE 0 END AS NO_RATE_FLAG,
         CASE WHEN l.CCY_DOC IS NOT NULL AND TRIM(l.CCY_DOC) <> ''
                   AND NOT (l.CCY_DOC <> l.CCY_LOCAL
                            AND (l.FFACT IS NULL OR l.RATE IS NULL OR l.RATE = 0))
                   AND (h.HSWAE IS NULL OR TRIM(h.HSWAE) = '' OR h.HSWAE <> l.CCY_LOCAL)
              THEN 1 ELSE 0 END AS HIST_CURR_FLAG
  FROM <REF>.TR_PO_HIST_EV h
  JOIN <REF>.TR_PO_LINE_EV l ON l.EBELN = h.EBELN AND l.EBELP = h.EBELP
  JOIN <REF>.TR_LEDGER_EV e ON e.EBELN = h.EBELN AND e.EBELP = h.EBELP
  WHERE h.VGABE = '1'
    AND l.CATEGORY = 'PO'
    AND l.BUKRS IS NOT NULL AND TRIM(l.BUKRS) <> ''
    AND h.BUDAT IS NOT NULL AND TRIM(h.BUDAT) <> '' AND h.BUDAT <> '00000000'
)
SELECT BUKRS, PERIOD, 'DOCUMENT' AS BASIS, CCY_DOC AS CCY,
       COUNT(*) AS PRE_LINES,
       SUM(CASE WHEN EXCL_REASON IS NULL THEN 1 ELSE 0 END) AS POST_LINES_LEDGER,
       SUM(CASE WHEN EXCL_REASON IS NOT NULL THEN 1 ELSE 0 END) AS EXCLUDED_LINES,
       SUM(HIST_CURR_FLAG) AS HIST_CURR_LINES,
       SUM(NO_RATE_FLAG) AS NO_RATE_LINES,
       SUM(BLANK_DOC_FLAG) AS BLANK_DOC_LINES
FROM pop
WHERE CCY_DOC IS NOT NULL AND TRIM(CCY_DOC) <> ''
GROUP BY BUKRS, PERIOD, CCY_DOC
UNION ALL
SELECT BUKRS, PERIOD, 'LOCAL', CCY_LOCAL,
       COUNT(*),
       SUM(CASE WHEN EXCL_REASON IS NULL THEN 1 ELSE 0 END),
       SUM(CASE WHEN EXCL_REASON IS NOT NULL THEN 1 ELSE 0 END),
       SUM(HIST_CURR_FLAG),
       SUM(NO_RATE_FLAG),
       SUM(BLANK_DOC_FLAG)
FROM pop
WHERE CCY_LOCAL IS NOT NULL AND TRIM(CCY_LOCAL) <> ''
GROUP BY BUKRS, PERIOD, CCY_LOCAL
ORDER BY 1, 2, 3, 4;

-- V2. The #58 litmus group (comment 7792948884): SA01, 2025-04, PO. Expected shape to verify
-- in-session (counts only; the comment records no amounts and none are selected):
--   DOCUMENT/GBP: pre 7, listed 5, post 2 (money mismatch unexplained there -- see TODO-3)
--   LOCAL:        pre 959, listed 5, post 954
-- Here "post/excluded" are the LEDGER split (TODO-4); the diagnostic columns size the app-side
-- listed reasons (same precedence flags as the view; on LOCAL rows HIST_CURR_LINES + NO_RATE_LINES
-- is the non-blank listed component -- see TODO-5). EXPECTED_SHAPE flags the DOCUMENT row only;
-- every row's counts are returned for the record, flags or not.
WITH pop AS (
  SELECT l.BUKRS AS BUKRS,
         SUBSTRING(h.BUDAT, 1, 6) AS PERIOD,
         l.CCY_DOC AS CCY_DOC,
         l.CCY_LOCAL AS CCY_LOCAL,
         e.EXCL_REASON AS EXCL_REASON,
         CASE WHEN l.CCY_DOC IS NULL OR TRIM(l.CCY_DOC) = '' THEN 1 ELSE 0 END AS BLANK_DOC_FLAG,
         CASE WHEN l.CCY_DOC IS NOT NULL AND TRIM(l.CCY_DOC) <> ''
                   AND l.CCY_DOC <> l.CCY_LOCAL
                   AND (l.FFACT IS NULL OR l.RATE IS NULL OR l.RATE = 0)
              THEN 1 ELSE 0 END AS NO_RATE_FLAG,
         CASE WHEN l.CCY_DOC IS NOT NULL AND TRIM(l.CCY_DOC) <> ''
                   AND NOT (l.CCY_DOC <> l.CCY_LOCAL
                            AND (l.FFACT IS NULL OR l.RATE IS NULL OR l.RATE = 0))
                   AND (h.HSWAE IS NULL OR TRIM(h.HSWAE) = '' OR h.HSWAE <> l.CCY_LOCAL)
              THEN 1 ELSE 0 END AS HIST_CURR_FLAG
  FROM <REF>.TR_PO_HIST_EV h
  JOIN <REF>.TR_PO_LINE_EV l ON l.EBELN = h.EBELN AND l.EBELP = h.EBELP
  JOIN <REF>.TR_LEDGER_EV e ON e.EBELN = h.EBELN AND e.EBELP = h.EBELP
  WHERE h.VGABE = '1'
    AND l.CATEGORY = 'PO'
    AND l.BUKRS = 'SA01'
    AND SUBSTRING(h.BUDAT, 1, 6) = '202504'
    AND h.BUDAT IS NOT NULL AND TRIM(h.BUDAT) <> '' AND h.BUDAT <> '00000000'
),
g AS (
  SELECT BUKRS, PERIOD, 'DOCUMENT' AS BASIS, CCY_DOC AS CCY,
         COUNT(*) AS PRE_LINES,
         SUM(CASE WHEN EXCL_REASON IS NULL THEN 1 ELSE 0 END) AS POST_LINES,
         SUM(CASE WHEN EXCL_REASON IS NOT NULL THEN 1 ELSE 0 END) AS EXCLUDED_LINES,
         SUM(HIST_CURR_FLAG) AS HIST_CURR_LINES,
         SUM(NO_RATE_FLAG) AS NO_RATE_LINES,
         SUM(BLANK_DOC_FLAG) AS BLANK_DOC_LINES
  FROM pop
  WHERE CCY_DOC IS NOT NULL AND TRIM(CCY_DOC) <> ''
  GROUP BY BUKRS, PERIOD, CCY_DOC
  UNION ALL
  SELECT BUKRS, PERIOD, 'LOCAL', CCY_LOCAL,
         COUNT(*),
         SUM(CASE WHEN EXCL_REASON IS NULL THEN 1 ELSE 0 END),
         SUM(CASE WHEN EXCL_REASON IS NOT NULL THEN 1 ELSE 0 END),
         SUM(HIST_CURR_FLAG),
         SUM(NO_RATE_FLAG),
         SUM(BLANK_DOC_FLAG)
  FROM pop
  WHERE CCY_LOCAL IS NOT NULL AND TRIM(CCY_LOCAL) <> ''
  GROUP BY BUKRS, PERIOD, CCY_LOCAL
)
SELECT BUKRS, PERIOD, BASIS, CCY, PRE_LINES, POST_LINES, EXCLUDED_LINES,
       HIST_CURR_LINES, NO_RATE_LINES, BLANK_DOC_LINES,
       CASE WHEN BASIS = 'DOCUMENT' AND CCY = 'GBP'
                 AND PRE_LINES = 7 AND POST_LINES = 2 AND EXCLUDED_LINES = 5
            THEN 'EXPECTED_SHAPE' ELSE 'OTHER' END AS SHAPE_FLAG
FROM g
ORDER BY BASIS, CCY;

-- V3a. Duplicate grains in the view itself (expect 0 rows: controlRows would sum duplicates
-- silently, load/controls.ts:80-85, and reconcileReceived refuses a repeated source group).
SELECT BUKRS, PERIOD, BASIS, CCY, COUNT(*) AS GRAIN_ROWS
FROM <REF>.EXP_RECEIVED_EV_PRE
GROUP BY BUKRS, PERIOD, BASIS, CCY
HAVING COUNT(*) > 1;

-- V3b. View LINES vs the recomputed pre-exclusion count (V1 population), both directions.
-- Each query returns ONE count row; expect 0 and 0. Counts only, no group keys leave the session
-- beyond the mismatch total the owner chooses to record. Both sides exclude blank/NULL BUKRS
-- (V5 counts those), so no NULL-company group can appear as a mismatch here.
WITH pop AS (
  SELECT l.BUKRS AS BUKRS,
         SUBSTRING(h.BUDAT, 1, 6) AS PERIOD,
         l.CCY_DOC AS CCY_DOC,
         l.CCY_LOCAL AS CCY_LOCAL
  FROM <REF>.TR_PO_HIST_EV h
  JOIN <REF>.TR_PO_LINE_EV l ON l.EBELN = h.EBELN AND l.EBELP = h.EBELP
  WHERE h.VGABE = '1'
    AND l.CATEGORY = 'PO'
    AND l.BUKRS IS NOT NULL AND TRIM(l.BUKRS) <> ''
    AND h.BUDAT IS NOT NULL AND TRIM(h.BUDAT) <> '' AND h.BUDAT <> '00000000'
),
pre AS (
  SELECT BUKRS, PERIOD, 'DOCUMENT' AS BASIS, CCY_DOC AS CCY, COUNT(*) AS PRE_LINES
  FROM pop
  WHERE CCY_DOC IS NOT NULL AND TRIM(CCY_DOC) <> ''
  GROUP BY BUKRS, PERIOD, CCY_DOC
  UNION ALL
  SELECT BUKRS, PERIOD, 'LOCAL', CCY_LOCAL, COUNT(*)
  FROM pop
  WHERE CCY_LOCAL IS NOT NULL AND TRIM(CCY_LOCAL) <> ''
  GROUP BY BUKRS, PERIOD, CCY_LOCAL
)
SELECT COUNT(*) AS VIEW_GROUPS_MISMATCHING_PRE
FROM <REF>.EXP_RECEIVED_EV_PRE v
LEFT JOIN pre p
  ON p.BUKRS = v.BUKRS AND p.PERIOD = v.PERIOD AND p.BASIS = v.BASIS AND p.CCY = v.CCY
WHERE p.PRE_LINES IS NULL OR p.PRE_LINES <> v.LINES;

WITH pop AS (
  SELECT l.BUKRS AS BUKRS,
         SUBSTRING(h.BUDAT, 1, 6) AS PERIOD,
         l.CCY_DOC AS CCY_DOC,
         l.CCY_LOCAL AS CCY_LOCAL
  FROM <REF>.TR_PO_HIST_EV h
  JOIN <REF>.TR_PO_LINE_EV l ON l.EBELN = h.EBELN AND l.EBELP = h.EBELP
  WHERE h.VGABE = '1'
    AND l.CATEGORY = 'PO'
    AND l.BUKRS IS NOT NULL AND TRIM(l.BUKRS) <> ''
    AND h.BUDAT IS NOT NULL AND TRIM(h.BUDAT) <> '' AND h.BUDAT <> '00000000'
),
pre AS (
  SELECT BUKRS, PERIOD, 'DOCUMENT' AS BASIS, CCY_DOC AS CCY, COUNT(*) AS PRE_LINES
  FROM pop
  WHERE CCY_DOC IS NOT NULL AND TRIM(CCY_DOC) <> ''
  GROUP BY BUKRS, PERIOD, CCY_DOC
  UNION ALL
  SELECT BUKRS, PERIOD, 'LOCAL', CCY_LOCAL, COUNT(*)
  FROM pop
  WHERE CCY_LOCAL IS NOT NULL AND TRIM(CCY_LOCAL) <> ''
  GROUP BY BUKRS, PERIOD, CCY_LOCAL
)
SELECT COUNT(*) AS PRE_GROUPS_MISSING_FROM_VIEW
FROM pre p
LEFT JOIN <REF>.EXP_RECEIVED_EV_PRE v
  ON v.BUKRS = p.BUKRS AND v.PERIOD = p.PERIOD AND v.BASIS = p.BASIS AND v.CCY = p.CCY
WHERE v.BUKRS IS NULL;

-- V3c. The #58 group as the VIEW holds it (counts only): expect DOCUMENT/GBP LINES 7 and the
-- LOCAL row LINES 959; HIST_CURR_LINES + NO_RATE_LINES (LOCAL) and BLANK_DOC_LINES explain the
-- listed side (TODO-5). STRUCTURAL_STOP_LINES here is the repeated whole-population total (V5),
-- not an SA01 count -- do not sum it across rows.
SELECT BUKRS, PERIOD, BASIS, CCY, LINES, HIST_CURR_LINES, NO_RATE_LINES, BLANK_DOC_LINES,
       STRUCTURAL_STOP_LINES
FROM <REF>.EXP_RECEIVED_EV_PRE
WHERE BUKRS = 'SA01' AND PERIOD = '202504'
ORDER BY BASIS, CCY;

-- V4. Blank-document-currency diagnostic (contract Q2 shape, count only, NOT part of the view):
-- receipts with no DOCUMENT group, per company and period. The app carries these as its
-- synthesised UNVALUED/XXX marker (received-pre-exclusion-control.sql:55-73); this query only
-- sizes them in-session so a LOCAL gap can be attributed (see BLANK_DOC_LINES above). Blank/NULL
-- BUKRS rows are excluded (structural stops, counted in V5), so no blank-company group forms here.
SELECT l.BUKRS AS BUKRS, SUBSTRING(h.BUDAT, 1, 6) AS PERIOD, COUNT(*) AS BLANK_DOC_LINES
FROM <REF>.TR_PO_HIST_EV h
JOIN <REF>.TR_PO_LINE_EV l ON l.EBELN = h.EBELN AND l.EBELP = h.EBELP
WHERE h.VGABE = '1'
  AND l.CATEGORY = 'PO'
  AND l.BUKRS IS NOT NULL AND TRIM(l.BUKRS) <> ''
  AND (l.CCY_DOC IS NULL OR TRIM(l.CCY_DOC) = '')
  AND h.BUDAT IS NOT NULL AND TRIM(h.BUDAT) <> '' AND h.BUDAT <> '00000000'
GROUP BY l.BUKRS, SUBSTRING(h.BUDAT, 1, 6)
ORDER BY 1, 2;

-- V5. Structural-stop diagnostic: pre-exclusion VGABE='1' PO receipts with a blank/NULL BUKRS,
-- over the same BUDAT guard as the view (one count row; counts only). These rows are filtered out
-- of the view's control groups and of V1-V4 (never grouped under a blank company) and STOP per
-- the contract's Q3 'no company' (received-pre-exclusion-control.sql:93). Expect this count to
-- equal STRUCTURAL_STOP_LINES on any view row (e.g. V3c); a nonzero value is a finding to record.
SELECT COUNT(*) AS STRUCTURAL_STOP_LINES
FROM <REF>.TR_PO_HIST_EV h
JOIN <REF>.TR_PO_LINE_EV l ON l.EBELN = h.EBELN AND l.EBELP = h.EBELP
WHERE h.VGABE = '1'
  AND l.CATEGORY = 'PO'
  AND (l.BUKRS IS NULL OR TRIM(l.BUKRS) = '')
  AND h.BUDAT IS NOT NULL AND TRIM(h.BUDAT) <> '' AND h.BUDAT <> '00000000';

-- ===== Rollback (owner session only) =====
-- Valid ONLY if STEP 0 returned no row (the view did not exist before STEP 1):
-- DROP VIEW <REF>.EXP_RECEIVED_EV_PRE;
-- If STEP 0 captured a previous definition, restore THAT instead of dropping:
-- re-run the captured DEFINITION as a CREATE VIEW statement in the owner session.
