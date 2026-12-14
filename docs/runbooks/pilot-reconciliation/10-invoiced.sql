-- 10-invoiced.sql  (HANA SQL; read-only SELECTs plus two helper views in JOD_PILOT)
-- Invoiced per company code x posting month x basis x currency x origin, FY2025 pilot load.
-- Mirrors srv/core-invoiced.ts (which rows are read and joined) and srv/invoiced.ts (signs, tax,
-- exclusions, TCURX shift). Rules I1 to I16 in docs/measures/invoiced.md. If this file and the app
-- code disagree, the app code wins and this file is corrected.
--
-- Run order: 1) V1 and V2 (CREATE VIEW), 2) queries Q1 to Q4, 3) 90-cleanup.sql.
-- Run each statement on its own. The views hold no data.
-- Month = calendar month of the posting date (variant K4 has no T009B rows for 2025).
--
-- Amounts: SAP stores every amount with two decimals. The app multiplies by 10^(2 - TCURX.CURRDEC)
-- once (a currency missing from TCURX has 2 places). Done here with exact DECIMAL factors.

-- V1 ------------------------------------------------------------------------------------------
CREATE VIEW JOD_PILOT.RC_FACT AS
SELECT CURRKEY, CURRDEC,
       CASE CURRDEC
         WHEN 0 THEN CAST(100    AS DECIMAL(12,6))
         WHEN 1 THEN CAST(10     AS DECIMAL(12,6))
         WHEN 2 THEN CAST(1      AS DECIMAL(12,6))
         WHEN 3 THEN CAST(0.1    AS DECIMAL(12,6))
         WHEN 4 THEN CAST(0.01   AS DECIMAL(12,6))
         WHEN 5 THEN CAST(0.001  AS DECIMAL(12,6))
         WHEN 6 THEN CAST(0.0001 AS DECIMAL(12,6))
       END AS FACT   -- NULL when decimals are outside 0..6 (the app refuses the run; Q3 counts them)
FROM JOD_PILOT.TCURX;

-- V2: every candidate invoice line with its verdict -------------------------------------------
-- REASON = 'INCLUDED' or the exclusion reason (wording as in the app's InvoiceNotes).
-- Amounts are signed (credit memos negative), net of tax for vendor lines, in external units.
CREATE VIEW JOD_PILOT.RC_INV AS
WITH
po AS (   -- I13: PO history invoice receipts (EKBE VGABE = 2), checked against the RBKP header
  SELECT k.BUKRS, k.LIFNR AS VENDOR, k.BSTYP,
         e.GJAHR, e.BELNR, e.EBELN, e.EBELP, e.ZEKKN, e.BUZEI, e.BUDAT, e.SHKZG,
         e.WAERS AS CUR_DOC, e.HSWAE AS CUR_LOC, e.WRBTR, e.DMBTR,
         h.BUKRS AS H_BUKRS, h.RBSTAT, t.WAERS AS CO_CUR
  FROM JOD_PILOT.EKBE e
  JOIN JOD_PILOT.EKKO k ON k.MANDT = e.MANDT AND k.EBELN = e.EBELN
  LEFT JOIN JOD_PILOT.RBKP h ON h.MANDT = e.MANDT AND h.GJAHR = e.GJAHR AND h.BELNR = e.BELNR
  LEFT JOIN JOD_PILOT.T001 t ON t.MANDT = k.MANDT AND t.BUKRS = k.BUKRS
  WHERE e.MANDT = '300' AND e.VGABE = '2'
),
mixed AS (  -- I15: countable lines of one invoice differ in vendor, currency or date: left out whole
  SELECT BUKRS, GJAHR, BELNR
  FROM po
  WHERE BSTYP = 'F' AND H_BUKRS = BUKRS AND RBSTAT = '5' AND CUR_LOC = CO_CUR
  GROUP BY BUKRS, GJAHR, BELNR
  HAVING COUNT(DISTINCT COALESCE(VENDOR,'') || '|' || COALESCE(CUR_DOC,'') || '|' || BUDAT) > 1
),
rseg_docs AS (  -- I4: type B lines count as non-PO only for invoices with no RSEG lines
  SELECT DISTINCT MANDT, GJAHR, BELNR FROM JOD_PILOT.RSEG WHERE MANDT = '300'
)
-- PO-based --------------------------------------------------------------------------------
SELECT 'PO' AS ORIGIN, 'EKBE' AS SRC, p.BUKRS, p.BUDAT,
       p.GJAHR || '-' || p.BELNR AS DOC,
       p.EBELN || '-' || p.EBELP || '-' || p.ZEKKN || '-2-' || p.BUZEI AS LINE_KEY,
       CASE
         WHEN p.BSTYP <> 'F' THEN 'Invoice receipts: purchasing document category ' || p.BSTYP || ' not selected'
         WHEN m.BELNR IS NOT NULL THEN 'Invoice documents: lines for different PO vendors, currencies or dates'
         WHEN p.H_BUKRS IS NULL THEN 'Invoice receipt has no matching header'
         WHEN p.H_BUKRS <> p.BUKRS THEN 'Invoice receipt links to a foreign-company header'
         WHEN p.RBSTAT <> '5' THEN 'Invoice documents: status ' ||
              CASE WHEN TRIM(COALESCE(p.RBSTAT,'')) = '' THEN '(blank)' ELSE TRIM(p.RBSTAT) END || ' is not posted'
         WHEN p.CUR_LOC <> p.CO_CUR THEN 'Invoice line in another company local currency'
         ELSE 'INCLUDED'
       END AS REASON,
       p.CUR_DOC, (CASE p.SHKZG WHEN 'S' THEN 1 ELSE -1 END) * p.WRBTR * COALESCE(f1.FACT, 1) AS AMT_DOC,
       p.CUR_LOC, (CASE p.SHKZG WHEN 'S' THEN 1 ELSE -1 END) * p.DMBTR * COALESCE(f2.FACT, 1) AS AMT_LOC,
       p.SHKZG AS DC
FROM po p
LEFT JOIN mixed m ON m.BUKRS = p.BUKRS AND m.GJAHR = p.GJAHR AND m.BELNR = p.BELNR
LEFT JOIN JOD_PILOT.RC_FACT f1 ON f1.CURRKEY = p.CUR_DOC
LEFT JOIN JOD_PILOT.RC_FACT f2 ON f2.CURRKEY = p.CUR_LOC
UNION ALL
-- Non-PO type B: RBCO lines (amount and currency of the invoice header; no separate local amount, I16)
SELECT 'NON_PO', 'RBCO', h.BUKRS, h.BUDAT,
       h.GJAHR || '-' || h.BELNR,
       c.BUZEI || '-' || c.COBL_NR,
       CASE
         WHEN s.BELNR IS NULL AND h.RBSTAT = '5' AND h.WAERS <> t.WAERS
              THEN 'G/L lines: foreign currency, no local amount available'
         WHEN h.RBSTAT <> '5' THEN 'Invoice documents: status ' ||
              CASE WHEN TRIM(COALESCE(h.RBSTAT,'')) = '' THEN '(blank)' ELSE TRIM(h.RBSTAT) END || ' is not posted'
         WHEN s.BELNR IS NOT NULL THEN 'G/L lines on PO invoices are not non-PO'
         ELSE 'INCLUDED'
       END,
       h.WAERS, (CASE c.SHKZG WHEN 'S' THEN 1 ELSE -1 END) * c.WRBTR * COALESCE(f.FACT, 1),
       h.WAERS, (CASE c.SHKZG WHEN 'S' THEN 1 ELSE -1 END) * c.WRBTR * COALESCE(f.FACT, 1),
       c.SHKZG
FROM JOD_PILOT.RBCO c
JOIN JOD_PILOT.RBKP h ON h.MANDT = c.MANDT AND h.GJAHR = c.GJAHR AND h.BELNR = c.BELNR
LEFT JOIN JOD_PILOT.T001 t ON t.MANDT = h.MANDT AND t.BUKRS = h.BUKRS
LEFT JOIN rseg_docs s ON s.MANDT = c.MANDT AND s.GJAHR = c.GJAHR AND s.BELNR = c.BELNR
LEFT JOIN JOD_PILOT.RC_FACT f ON f.CURRKEY = h.WAERS
WHERE c.MANDT = '300'
UNION ALL
-- Non-PO type A: FI vendor lines, open (BSIK) and cleared (BSAK); I2 inverted sign, I7 net of tax
SELECT 'NON_PO', v.SRC, v.BUKRS, b.BUDAT,
       v.GJAHR || '-' || v.BELNR,
       v.BUZEI,
       CASE
         WHEN TRIM(COALESCE(v.UMSKZ,'')) <> '' THEN 'Vendor lines: special G/L indicator ' || TRIM(v.UMSKZ) || ' is not Invoiced'
         WHEN TRIM(COALESCE(b.AWTYP,'')) = 'RMRP' THEN 'Vendor lines posted by invoice verification are represented by PO or type B'
         WHEN TRIM(COALESCE(v.BSCHL,'')) NOT IN ('21','22','31','32') THEN 'Vendor line posting key is not an invoice or credit memo'
         ELSE 'INCLUDED'
       END,
       v.WAERS, (CASE v.SHKZG WHEN 'H' THEN 1 ELSE -1 END) * (v.WRBTR - COALESCE(v.WMWST, 0)) * COALESCE(f1.FACT, 1),
       t.WAERS, (CASE v.SHKZG WHEN 'H' THEN 1 ELSE -1 END) * (v.DMBTR - COALESCE(v.MWSTS, 0)) * COALESCE(f2.FACT, 1),
       v.SHKZG
FROM (
  SELECT 'BSIK' AS SRC, MANDT, BUKRS, BELNR, GJAHR, BUZEI, UMSKZ, BSCHL, SHKZG, WAERS, WRBTR, WMWST, DMBTR, MWSTS
    FROM JOD_PILOT.BSIK WHERE MANDT = '300'
  UNION ALL
  SELECT 'BSAK', MANDT, BUKRS, BELNR, GJAHR, BUZEI, UMSKZ, BSCHL, SHKZG, WAERS, WRBTR, WMWST, DMBTR, MWSTS
    FROM JOD_PILOT.BSAK WHERE MANDT = '300'
) v
LEFT JOIN JOD_PILOT.BKPF b ON b.MANDT = v.MANDT AND b.BUKRS = v.BUKRS AND b.GJAHR = v.GJAHR AND b.BELNR = v.BELNR
LEFT JOIN JOD_PILOT.T001 t ON t.MANDT = v.MANDT AND t.BUKRS = v.BUKRS
LEFT JOIN JOD_PILOT.RC_FACT f1 ON f1.CURRKEY = v.WAERS
LEFT JOIN JOD_PILOT.RC_FACT f2 ON f2.CURRKEY = t.WAERS;

-- Q1: Invoiced totals (what the dashboard card should show) -----------------------------------
-- One row per company x month x basis x currency. PO + non-PO = TOTAL. 'DOC' basis is in the
-- document currency, 'LOC' basis in the company currency. Never add across currencies.
SELECT BUKRS, PERIOD, BASIS, CUR,
       SUM(CASE WHEN ORIGIN = 'PO'     THEN 1 ELSE 0 END)   AS PO_LINES,
       SUM(CASE WHEN ORIGIN = 'PO'     THEN AMT ELSE 0 END) AS PO_TOTAL,
       SUM(CASE WHEN ORIGIN = 'NON_PO' THEN 1 ELSE 0 END)   AS NONPO_LINES,
       SUM(CASE WHEN ORIGIN = 'NON_PO' THEN AMT ELSE 0 END) AS NONPO_TOTAL,
       SUM(AMT) AS TOTAL
FROM (
  SELECT ORIGIN, BUKRS, SUBSTRING(BUDAT,1,4) || '-' || SUBSTRING(BUDAT,5,2) AS PERIOD, 'DOC' AS BASIS, CUR_DOC AS CUR, AMT_DOC AS AMT
    FROM JOD_PILOT.RC_INV WHERE REASON = 'INCLUDED'
  UNION ALL
  SELECT ORIGIN, BUKRS, SUBSTRING(BUDAT,1,4) || '-' || SUBSTRING(BUDAT,5,2), 'LOC', CUR_LOC, AMT_LOC
    FROM JOD_PILOT.RC_INV WHERE REASON = 'INCLUDED'
)
GROUP BY BUKRS, PERIOD, BASIS, CUR
ORDER BY BUKRS, PERIOD, BASIS, CUR;

-- Q2: what was left out, and why (rule I9, I10, I15 and others). Local amounts, signed. -------
SELECT BUKRS, ORIGIN, SRC, REASON,
       COUNT(*) AS LINES, COUNT(DISTINCT DOC) AS DOCS, CUR_LOC, SUM(AMT_LOC) AS LOCAL_AMOUNT
FROM JOD_PILOT.RC_INV
WHERE REASON <> 'INCLUDED'
GROUP BY BUKRS, ORIGIN, SRC, REASON, CUR_LOC
ORDER BY BUKRS, ORIGIN, REASON;

-- Q3: control counts. The app refuses the whole run when any "must be 0" count is not 0. ------
SELECT 'PO history (VGABE 2) without an EKKO header (must be 0)' AS CHECK_NAME, COUNT(*) AS N
  FROM JOD_PILOT.EKBE e
  WHERE e.MANDT = '300' AND e.VGABE = '2'
    AND NOT EXISTS (SELECT 1 FROM JOD_PILOT.EKKO k WHERE k.MANDT = e.MANDT AND k.EBELN = e.EBELN)
UNION ALL
SELECT 'RBCO lines without an RBKP header (must be 0)', COUNT(*)
  FROM JOD_PILOT.RBCO c
  WHERE c.MANDT = '300'
    AND NOT EXISTS (SELECT 1 FROM JOD_PILOT.RBKP h WHERE h.MANDT = c.MANDT AND h.GJAHR = c.GJAHR AND h.BELNR = c.BELNR)
UNION ALL
SELECT 'Invoice documents counted as both PO-based and non-PO (RBCO, no RSEG, has EKBE receipt) (must be 0)', COUNT(*)
  FROM JOD_PILOT.RBCO c
  WHERE c.MANDT = '300'
    AND NOT EXISTS (SELECT 1 FROM JOD_PILOT.RSEG s WHERE s.MANDT = c.MANDT AND s.GJAHR = c.GJAHR AND s.BELNR = c.BELNR)
    AND EXISTS (SELECT 1 FROM JOD_PILOT.EKBE e WHERE e.MANDT = c.MANDT AND e.VGABE = '2' AND e.GJAHR = c.GJAHR AND e.BELNR = c.BELNR)
UNION ALL
SELECT 'Vendor lines without a BKPF header (must be 0)', COUNT(*)
  FROM (SELECT MANDT, BUKRS, GJAHR, BELNR FROM JOD_PILOT.BSIK UNION ALL SELECT MANDT, BUKRS, GJAHR, BELNR FROM JOD_PILOT.BSAK) v
  WHERE v.MANDT = '300'
    AND NOT EXISTS (SELECT 1 FROM JOD_PILOT.BKPF b WHERE b.MANDT = v.MANDT AND b.BUKRS = v.BUKRS AND b.GJAHR = v.GJAHR AND b.BELNR = v.BELNR)
UNION ALL
SELECT 'Vendor items both open (BSIK) and cleared (BSAK) (must be 0)', COUNT(*)
  FROM JOD_PILOT.BSIK i
  JOIN JOD_PILOT.BSAK a ON a.MANDT = i.MANDT AND a.BUKRS = i.BUKRS AND a.GJAHR = i.GJAHR AND a.BELNR = i.BELNR AND a.BUZEI = i.BUZEI
  WHERE i.MANDT = '300'
UNION ALL
SELECT 'Posting date missing or not a real date (must be 0)', COUNT(*)
  FROM JOD_PILOT.RC_INV WHERE BUDAT IS NULL OR BUDAT = '00000000' OR LENGTH(TRIM(BUDAT)) <> 8
UNION ALL
SELECT 'Debit/credit indicator not S or H (must be 0)', COUNT(*)
  FROM JOD_PILOT.RC_INV WHERE COALESCE(DC,'') NOT IN ('S','H')
UNION ALL
SELECT 'Included line in a currency with TCURX decimals outside 0 to 6 (must be 0)', COUNT(*)
  FROM JOD_PILOT.RC_INV r
  JOIN JOD_PILOT.TCURX x ON x.CURRKEY IN (r.CUR_DOC, r.CUR_LOC)
  WHERE r.REASON = 'INCLUDED' AND (x.CURRDEC < 0 OR x.CURRDEC > 6)
UNION ALL
SELECT 'Duplicate posting line identity (origin, company, document, line) (must be 0)', COUNT(*)
  FROM (SELECT ORIGIN, BUKRS, DOC, LINE_KEY FROM JOD_PILOT.RC_INV GROUP BY ORIGIN, BUKRS, DOC, LINE_KEY HAVING COUNT(*) > 1)
UNION ALL
SELECT 'Included lines posted outside calendar 2025 (information)', COUNT(*)
  FROM JOD_PILOT.RC_INV WHERE REASON = 'INCLUDED' AND SUBSTRING(BUDAT,1,4) <> '2025'
UNION ALL
SELECT 'Flagged: included vendor lines with a tax code but no tax amount (value may be gross) (information)', COUNT(*)
  FROM (SELECT MANDT, BUKRS, GJAHR, BELNR, BUZEI, MWSKZ, WMWST FROM JOD_PILOT.BSIK UNION ALL
        SELECT MANDT, BUKRS, GJAHR, BELNR, BUZEI, MWSKZ, WMWST FROM JOD_PILOT.BSAK) v
  JOIN JOD_PILOT.RC_INV r ON r.SRC IN ('BSIK','BSAK') AND r.BUKRS = v.BUKRS AND r.DOC = v.GJAHR || '-' || v.BELNR
                          AND r.LINE_KEY = v.BUZEI AND r.REASON = 'INCLUDED'
  WHERE v.MANDT = '300' AND TRIM(COALESCE(v.MWSKZ,'')) <> '' AND COALESCE(v.WMWST, 0) = 0;

-- Q4: coverage cross-check of the PO-based part ------------------------------------------------
-- The pilot loaded PO history (EKBE) only for POs dated 2025. An invoice posted in 2025 for an
-- older PO has RBKP and RSEG rows here but no EKBE row, so the app's PO-based Invoiced misses it.
-- This compares the app's PO-based total with the invoice tables (RBKP posted, RSEG lines), which
-- are loaded by invoice year. Document-currency basis, per company and currency, FY2025 invoices.
SELECT x.BUKRS, x.CUR,
       x.RSEG_LINES, x.RSEG_NET  AS INVOICE_TABLE_TOTAL,
       COALESCE(y.PO_LINES, 0)   AS APP_PO_LINES,
       COALESCE(y.PO_TOTAL, 0)   AS APP_PO_TOTAL,
       x.RSEG_NET - COALESCE(y.PO_TOTAL, 0) AS DIFFERENCE
FROM (
  SELECT h.BUKRS, h.WAERS AS CUR, COUNT(*) AS RSEG_LINES,
         SUM((CASE s.SHKZG WHEN 'S' THEN 1 ELSE -1 END) * s.WRBTR * COALESCE(f.FACT, 1)) AS RSEG_NET
  FROM JOD_PILOT.RSEG s
  JOIN JOD_PILOT.RBKP h ON h.MANDT = s.MANDT AND h.GJAHR = s.GJAHR AND h.BELNR = s.BELNR
  LEFT JOIN JOD_PILOT.RC_FACT f ON f.CURRKEY = h.WAERS
  WHERE s.MANDT = '300' AND h.RBSTAT = '5' AND SUBSTRING(h.BUDAT,1,4) = '2025'
  GROUP BY h.BUKRS, h.WAERS
) x
LEFT JOIN (
  SELECT BUKRS, CUR_DOC AS CUR, COUNT(*) AS PO_LINES, SUM(AMT_DOC) AS PO_TOTAL
  FROM JOD_PILOT.RC_INV
  WHERE ORIGIN = 'PO' AND REASON = 'INCLUDED' AND SUBSTRING(BUDAT,1,4) = '2025'
  GROUP BY BUKRS, CUR_DOC
) y ON y.BUKRS = x.BUKRS AND y.CUR = x.CUR
ORDER BY x.BUKRS, x.CUR;
