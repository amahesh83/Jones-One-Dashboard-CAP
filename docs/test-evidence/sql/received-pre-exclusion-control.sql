-- received-pre-exclusion-control.sql: the DOCUMENTED pre-exclusion Received control contract.
--
-- For an OWNER-AUTHORIZED, READ-ONLY session only. SELECT-only text: nothing here is applied, and an
-- agent never runs it. Value-free by design: every statement returns groups (company, posting month,
-- basis, currency), counts and booleans -- never a document, supplier or amount exported from the
-- session. This is a STARTING DIAGNOSTIC, NOT ACCEPTANCE PROOF: a matching result does not certify the
-- app, the snapshot or the oracle, and it does not replace an independently agreed business benchmark.
--
-- Contract (handover section 4 P1.1-P1.3; docs/measures/received.md):
-- * Universe: ONE kept load -- its client (:client), source and snapshot. Never mix a reload with an
--   older materialized reference, and never compare a different snapshot's rows.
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
-- * Structural stops or orphans without a usable company, period or currency are counted separately
--   (Q3), never folded into the control groups of Q1/Q2 or into the listed-receipt exceptions.

-- Q1. Pre-exclusion control totals, every PO line included whatever the ledger's exclusion reason.
-- Bind :client, the kept load's posting window (:date_from/:date_to, YYYYMMDD) and the same snapshot
-- as the app run. The category list is the app's effective one: default ('PO') for BSTYP 'F'; add
-- 'CONTRACT'/'SCHEDULING_AGREEMENT' only when the app itself selects K/L for that run.
WITH universe AS (
  SELECT l.BUKRS AS BUKRS, h.BUDAT AS BUDAT, l.CATEGORY AS CATEGORY,
         l.CCY_DOC AS CCY_DOC, l.CCY_LOCAL AS CCY_LOCAL, h.GR_DOC AS GR_DOC, h.GR_LOCAL AS GR_LOCAL
  FROM <REF>.TR_PO_HIST_EV h
  JOIN <REF>.TR_PO_LINE_EV l ON l.EBELN = h.EBELN AND l.EBELP = h.EBELP
  WHERE h.VGABE = '1'
    AND l.CATEGORY IN ('PO')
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

-- Q2. Blank document currency: count-only UNVALUED/XXX markers, no amount.
-- There is no DOCUMENT currency group on either side, so the marker carries lines only. Its LOCAL leg
-- is never valued from the PO rate: where the LOCAL excluded contribution is not independently known
-- under the approved rule, only its line is taken out and any LOCAL money residual is left to the
-- app's stage check (a hold), never fabricated away.
WITH universe AS (
  SELECT l.BUKRS AS BUKRS, h.BUDAT AS BUDAT, l.CCY_DOC AS CCY_DOC
  FROM <REF>.TR_PO_HIST_EV h
  JOIN <REF>.TR_PO_LINE_EV l ON l.EBELN = h.EBELN AND l.EBELP = h.EBELP
  WHERE h.VGABE = '1'
    AND l.CATEGORY IN ('PO')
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
-- are NOT the Received exception list (blank document currency, no rate, history currency): an in-year
-- orphan or a broken key STOPs the build, while a window orphan (history only in another year) is
-- listed as orphan_item with no control contribution. Bind :load_year from the kept load's
-- LoadHeader, and :client from the same load.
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
)
SELECT REASON,
       CASE WHEN GJAHR IS NULL OR LENGTH(TRIM(GJAHR)) <> 4 THEN 'STOP_MALFORMED'
            WHEN GJAHR = :load_year THEN 'STOP'
            ELSE 'WINDOW_ORPHAN_LIST' END AS OUTCOME,
       COUNT(*) AS LINES
FROM events
WHERE REASON IS NOT NULL
GROUP BY REASON,
         CASE WHEN GJAHR IS NULL OR LENGTH(TRIM(GJAHR)) <> 4 THEN 'STOP_MALFORMED'
              WHEN GJAHR = :load_year THEN 'STOP'
              ELSE 'WINDOW_ORPHAN_LIST' END
ORDER BY 1, 2;
