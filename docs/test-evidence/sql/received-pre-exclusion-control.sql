-- received-pre-exclusion-control.sql: the DOCUMENTED pre-exclusion Received control contract.
--
-- For an OWNER-AUTHORIZED, READ-ONLY session only. SELECT-only text: nothing here is applied, and an
-- agent never runs it. Value-free in what may leave the session: every statement returns groups
-- (company, posting month, basis, currency) and counts, and Q1 also returns group monetary sums
-- for in-session comparison only. No document or supplier is returned, and Q1's sums are never
-- exported or recorded -- only counts, booleans and the match outcome may leave the session.
-- This is a STARTING DIAGNOSTIC, NOT ACCEPTANCE PROOF: a matching result does not certify the
-- app, the snapshot or the oracle, and it does not replace an independently agreed business benchmark.
--
-- Contract (handover section 4 P1.1-P1.3; docs/measures/received.md):
-- * Universe: ONE kept load -- its client (the <CLIENT> its reference tables were built for; see Q1),
--   source and snapshot. Never mix a reload with an older materialized reference, and never compare
--   a different snapshot's rows.
-- * Categories: exactly the app's effective set (default BSTYP 'F' = 'PO'). No blanket all-category
--   filter, and CATEGORY is never a published key: it is selected first, then aggregated away.
-- * Event kind: VGABE = '1' (goods receipt) only.
-- * Every PO line stays in regardless of EXCL_REASON: this control is PRE-exclusion.
-- * Grain: company, posting month, basis (DOCUMENT/LOCAL), currency -- re-aggregated AFTER the
--   category selection.
-- * A receipt with a blank document currency has no currency group: it is reported as a count-only
--   UNVALUED/XXX marker, never with an amount (Q2).
-- * Where the LOCAL excluded contribution is not independently known under the approved rule, LOCAL is
--   taken out by count only; it is NEVER derived from the PO rate, DMBTR or the company currency.
-- * Structural stops or orphans without a usable company, period or currency are counted separately (Q3), never folded
--   into Q1/Q2 groups or the listed-receipt exceptions; blank/NULL BUKRS excluded from Q1/Q2, counted only in Q3 ('no company').

-- Q1. Pre-exclusion control totals, every PO line included whatever the ledger's exclusion reason (blank/NULL BUKRS excluded: structural).
-- No client bind is used in Q1/Q2: <REF>.TR_PO_HIST_EV and <REF>.TR_PO_LINE_EV are built for one
-- client (the '<CLIENT>' filter at creation, as in 62-event-basis.sql), so they are already
-- client-scoped. Bind the kept load's posting window (:date_from/:date_to, YYYYMMDD) and use the
-- same snapshot as the app run. The category list is the app's effective one: default ('PO') for BSTYP 'F'; add
-- 'CONTRACT'/'SCHEDULING_AGREEMENT' only when the app itself selects K/L for that run.
WITH universe AS (
  SELECT l.BUKRS AS BUKRS, h.BUDAT AS BUDAT, l.CATEGORY AS CATEGORY,
         l.CCY_DOC AS CCY_DOC, l.CCY_LOCAL AS CCY_LOCAL, h.GR_DOC AS GR_DOC, h.GR_LOCAL AS GR_LOCAL
  FROM <REF>.TR_PO_HIST_EV h
  JOIN <REF>.TR_PO_LINE_EV l ON l.EBELN = h.EBELN AND l.EBELP = h.EBELP
  WHERE h.VGABE = '1'
    AND l.CATEGORY IN ('PO') AND l.BUKRS IS NOT NULL AND TRIM(l.BUKRS) <> ''
    AND h.BUDAT BETWEEN :date_from AND :date_to
)
SELECT BUKRS, SUBSTRING(BUDAT,1,6) AS PERIOD, 'DOCUMENT' AS BASIS, CCY_DOC AS CCY,
       COUNT(*) AS LINES, SUM(GR_DOC) AS AMOUNT
FROM universe
WHERE CCY_DOC IS NOT NULL AND TRIM(CCY_DOC) <> ''
GROUP BY BUKRS, SUBSTRING(BUDAT,1,6), CCY_DOC
UNION ALL
SELECT BUKRS, SUBSTRING(BUDAT,1,6), 'LOCAL', CCY_LOCAL, COUNT(*), SUM(GR_LOCAL)
FROM universe
WHERE CCY_LOCAL IS NOT NULL AND TRIM(CCY_LOCAL) <> ''
GROUP BY BUKRS, SUBSTRING(BUDAT,1,6), CCY_LOCAL
ORDER BY 1, 2, 3, 4;

-- Q2. Blank document currency: count-only UNVALUED/XXX markers, no amount (blank/NULL BUKRS excluded: structural, Q3).
-- There is no DOCUMENT currency group on either side, so the marker carries lines only. Its LOCAL leg
-- is never valued from the PO rate: where the LOCAL excluded contribution is not independently known
-- under the approved rule, only its line is taken out and any LOCAL money residual is left to the
-- app's stage check (a hold), never fabricated away.
WITH universe AS (
  SELECT l.BUKRS AS BUKRS, h.BUDAT AS BUDAT, l.CCY_DOC AS CCY_DOC
  FROM <REF>.TR_PO_HIST_EV h
  JOIN <REF>.TR_PO_LINE_EV l ON l.EBELN = h.EBELN AND l.EBELP = h.EBELP
  WHERE h.VGABE = '1'
    AND l.CATEGORY IN ('PO') AND l.BUKRS IS NOT NULL AND TRIM(l.BUKRS) <> ''
    AND h.BUDAT BETWEEN :date_from AND :date_to
)
SELECT BUKRS, SUBSTRING(BUDAT,1,6) AS PERIOD, 'UNVALUED' AS BASIS, 'XXX' AS CCY,
       COUNT(*) AS LINES, 0 AS AMOUNT
FROM universe
WHERE CCY_DOC IS NULL OR TRIM(CCY_DOC) = ''
GROUP BY BUKRS, SUBSTRING(BUDAT,1,6)
ORDER BY 1, 2;

-- Q3. Structural stops / orphans, separate from the listed-receipt exceptions.
-- No usable company, posting month or LOCAL currency means no control group exists at all. These rows
-- are NOT the Received exception list (blank document currency, no rate, history currency).
-- Category scope: rows with a line are restricted to the app's effective selected categories (default
-- ('PO') for BSTYP 'F'; add 'CONTRACT'/'SCHEDULING_AGREEMENT' only when the app itself selects K/L), as
-- in Q1/Q2 -- buildReceived skips a non-selected category before the company/period/currency checks.
-- Missing-line rows are kept unscoped, because an absent line carries no category to judge by.
-- Outcome semantics: a broken key on a present line ('no company', 'no posting period', 'no company
-- currency') STOPs in the app whatever its GJAHR, so those rows are 'STOP' (or 'STOP_MALFORMED' when
-- GJAHR itself is blank/malformed) -- never a window-orphan label. Only a missing header/item row is
-- classified by GJAHR: in the load year 'STOP', blank/malformed 'STOP_MALFORMED', and outside the load
-- year 'WINDOW_ORPHAN_CANDIDATE' -- evidence of a possible window orphan, NOT a proven orphan_item
-- listing, because Q3 cannot distinguish a missing header from a missing item on a non-selected PO,
-- and the app lists only after its own header, item and GJAHR checks. Bind :load_year from the kept
-- load's LoadHeader; substitute the '<CLIENT>' literal for MANDT (no client bind).
WITH events AS (
  SELECT h.GJAHR AS GJAHR,
         CASE WHEN l.EBELN IS NULL THEN 'no PO header or item'
              WHEN l.BUKRS IS NULL OR TRIM(l.BUKRS) = '' THEN 'no company'
              WHEN h.BUDAT IS NULL OR h.BUDAT = '00000000' OR TRIM(h.BUDAT) = '' THEN 'no posting period'
              WHEN l.CCY_LOCAL IS NULL OR TRIM(l.CCY_LOCAL) = '' THEN 'no company currency'
         END AS REASON
  FROM <SRC>.EKBE h
  LEFT JOIN <REF>.TR_PO_LINE_EV l ON l.EBELN = h.EBELN AND l.EBELP = h.EBELP
  WHERE h.MANDT = '<CLIENT>' AND h.VGABE = '1'
    AND (l.EBELN IS NULL OR l.CATEGORY IN ('PO'))
)
SELECT REASON,
       CASE WHEN GJAHR IS NULL OR LENGTH(TRIM(GJAHR)) <> 4 THEN 'STOP_MALFORMED'
            WHEN REASON <> 'no PO header or item' THEN 'STOP'
            WHEN GJAHR = :load_year THEN 'STOP'
            ELSE 'WINDOW_ORPHAN_CANDIDATE' END AS OUTCOME,
       COUNT(*) AS LINES
FROM events
WHERE REASON IS NOT NULL
GROUP BY REASON,
         CASE WHEN GJAHR IS NULL OR LENGTH(TRIM(GJAHR)) <> 4 THEN 'STOP_MALFORMED'
              WHEN REASON <> 'no PO header or item' THEN 'STOP'
              WHEN GJAHR = :load_year THEN 'STOP'
              ELSE 'WINDOW_ORPHAN_CANDIDATE' END
ORDER BY 1, 2;
