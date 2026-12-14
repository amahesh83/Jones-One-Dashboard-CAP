-- 60-invoiced-nonpo.sql: Invoiced line view (PO-based + non-PO) and the Invoiced-side expected tables.
-- TR_INV is the Invoiced line view of docs/runbooks/pilot-reconciliation/10-invoiced.sql (PR 119, version V2)
-- rebuilt in the oracle schema, with one addition: the VENDOR column (EKKO.LIFNR for PO lines, RBKP.LIFNR for
-- invoice-verification G/L lines, vendor-item LIFNR for BSIK/BSAK), needed for supplier classes.
-- Keep the two in step: if 10-invoiced.sql changes, re-derive this file from it.
-- CAVEAT: PO-based Invoiced reads EKBE for the PO cohort. Until EKBE is reloaded by invoice/posting year
-- (PR 119 finding, 13.2% of 2025 invoice lines missed), PO-origin amounts are LOWER BOUNDS.
CREATE TABLE <REF>.TR_INV AS (
  WITH po AS (
    SELECT k.BUKRS, k.LIFNR AS VENDOR, k.BSTYP, e.GJAHR, e.BELNR, e.EBELN, e.EBELP, e.ZEKKN, e.BUZEI, e.BUDAT, e.SHKZG,
           e.WAERS AS CUR_DOC, e.HSWAE AS CUR_LOC, e.WRBTR, e.DMBTR, h.BUKRS AS H_BUKRS, h.RBSTAT, t.WAERS AS CO_CUR
    FROM <SRC>.EKBE e
    JOIN <SRC>.EKKO k ON k.MANDT = e.MANDT AND k.EBELN = e.EBELN
    LEFT JOIN <SRC>.RBKP h ON h.MANDT = e.MANDT AND h.GJAHR = e.GJAHR AND h.BELNR = e.BELNR
    LEFT JOIN <SRC>.T001 t ON t.MANDT = k.MANDT AND t.BUKRS = k.BUKRS
    WHERE e.MANDT = '<CLIENT>' AND e.VGABE = '2'),
  mixed AS (
    SELECT BUKRS, GJAHR, BELNR FROM po
    WHERE BSTYP = 'F' AND H_BUKRS = BUKRS AND RBSTAT = '5' AND CUR_LOC = CO_CUR
    GROUP BY BUKRS, GJAHR, BELNR
    HAVING COUNT(DISTINCT COALESCE(VENDOR,'') || '|' || COALESCE(CUR_DOC,'') || '|' || BUDAT) > 1),
  rseg_docs AS (SELECT DISTINCT MANDT, GJAHR, BELNR FROM <SRC>.RSEG WHERE MANDT = '<CLIENT>')
  -- 1) PO-based invoice receipts (EKBE VGABE 2)
  SELECT 'PO' AS ORIGIN, 'EKBE' AS SRC, p.BUKRS, p.BUDAT, p.GJAHR || '-' || p.BELNR AS DOC,
         p.EBELN || '-' || p.EBELP || '-' || p.ZEKKN || '-2-' || p.BUZEI AS LINE_KEY, p.VENDOR AS VENDOR,
         CASE
           WHEN p.BSTYP <> 'F' THEN 'Invoice receipts: purchasing document category ' || p.BSTYP || ' not selected'
           WHEN m.BELNR IS NOT NULL THEN 'Invoice documents: lines for different PO vendors, currencies or dates'
           WHEN p.H_BUKRS IS NULL THEN 'Invoice receipt has no matching header'
           WHEN p.H_BUKRS <> p.BUKRS THEN 'Invoice receipt links to a foreign-company header'
           WHEN p.RBSTAT <> '5' THEN 'Invoice documents: status ' || CASE WHEN TRIM(COALESCE(p.RBSTAT,'')) = '' THEN '(blank)' ELSE TRIM(p.RBSTAT) END || ' is not posted'
           WHEN p.CUR_LOC <> p.CO_CUR THEN 'Invoice line in another company local currency'
           ELSE 'INCLUDED' END AS REASON,
         p.CUR_DOC, (CASE p.SHKZG WHEN 'S' THEN 1 ELSE -1 END) * p.WRBTR * COALESCE(f1.FACT, 1) AS AMT_DOC,
         p.CUR_LOC, (CASE p.SHKZG WHEN 'S' THEN 1 ELSE -1 END) * p.DMBTR * COALESCE(f2.FACT, 1) AS AMT_LOC, p.SHKZG AS DC
  FROM po p
  LEFT JOIN mixed m ON m.BUKRS = p.BUKRS AND m.GJAHR = p.GJAHR AND m.BELNR = p.BELNR
  LEFT JOIN <REF>.TR_CURR f1 ON f1.CURRKEY = p.CUR_DOC
  LEFT JOIN <REF>.TR_CURR f2 ON f2.CURRKEY = p.CUR_LOC
  UNION ALL
  -- 2) Non-PO: G/L lines of invoice-verification documents without PO lines (RBCO)
  SELECT 'NON_PO', 'RBCO', h.BUKRS, h.BUDAT, h.GJAHR || '-' || h.BELNR, c.BUZEI || '-' || c.COBL_NR, h.LIFNR,
         CASE
           WHEN s.BELNR IS NULL AND h.RBSTAT = '5' AND h.WAERS <> t.WAERS THEN 'G/L lines: foreign currency, no local amount available'
           WHEN h.RBSTAT <> '5' THEN 'Invoice documents: status ' || CASE WHEN TRIM(COALESCE(h.RBSTAT,'')) = '' THEN '(blank)' ELSE TRIM(h.RBSTAT) END || ' is not posted'
           WHEN s.BELNR IS NOT NULL THEN 'G/L lines on PO invoices are not non-PO'
           ELSE 'INCLUDED' END,
         h.WAERS, (CASE c.SHKZG WHEN 'S' THEN 1 ELSE -1 END) * c.WRBTR * COALESCE(f.FACT, 1),
         h.WAERS, (CASE c.SHKZG WHEN 'S' THEN 1 ELSE -1 END) * c.WRBTR * COALESCE(f.FACT, 1), c.SHKZG
  FROM <SRC>.RBCO c
  JOIN <SRC>.RBKP h ON h.MANDT = c.MANDT AND h.GJAHR = c.GJAHR AND h.BELNR = c.BELNR
  LEFT JOIN <SRC>.T001 t ON t.MANDT = h.MANDT AND t.BUKRS = h.BUKRS
  LEFT JOIN rseg_docs s ON s.MANDT = c.MANDT AND s.GJAHR = c.GJAHR AND s.BELNR = c.BELNR
  LEFT JOIN <REF>.TR_CURR f ON f.CURRKEY = h.WAERS
  WHERE c.MANDT = '<CLIENT>'
  UNION ALL
  -- 3) Non-PO: vendor open and cleared items (BSIK / BSAK), net of tax
  SELECT 'NON_PO', v.SRC, v.BUKRS, b.BUDAT, v.GJAHR || '-' || v.BELNR, v.BUZEI, v.LIFNR,
         CASE
           WHEN TRIM(COALESCE(v.UMSKZ,'')) <> '' THEN 'Vendor lines: special G/L indicator ' || TRIM(v.UMSKZ) || ' is not Invoiced'
           WHEN TRIM(COALESCE(b.AWTYP,'')) = 'RMRP' THEN 'Vendor lines posted by invoice verification are represented by PO or type B'
           WHEN TRIM(COALESCE(v.BSCHL,'')) NOT IN ('21','22','31','32') THEN 'Vendor line posting key is not an invoice or credit memo'
           ELSE 'INCLUDED' END,
         v.WAERS, (CASE v.SHKZG WHEN 'H' THEN 1 ELSE -1 END) * (v.WRBTR - COALESCE(v.WMWST, 0)) * COALESCE(f1.FACT, 1),
         t.WAERS, (CASE v.SHKZG WHEN 'H' THEN 1 ELSE -1 END) * (v.DMBTR - COALESCE(v.MWSTS, 0)) * COALESCE(f2.FACT, 1), v.SHKZG
  FROM (SELECT 'BSIK' AS SRC, MANDT, BUKRS, LIFNR, BELNR, GJAHR, BUZEI, UMSKZ, BSCHL, SHKZG, WAERS, WRBTR, WMWST, DMBTR, MWSTS FROM <SRC>.BSIK WHERE MANDT = '<CLIENT>'
        UNION ALL
        SELECT 'BSAK', MANDT, BUKRS, LIFNR, BELNR, GJAHR, BUZEI, UMSKZ, BSCHL, SHKZG, WAERS, WRBTR, WMWST, DMBTR, MWSTS FROM <SRC>.BSAK WHERE MANDT = '<CLIENT>') v
  LEFT JOIN <SRC>.BKPF b ON b.MANDT = v.MANDT AND b.BUKRS = v.BUKRS AND b.GJAHR = v.GJAHR AND b.BELNR = v.BELNR
  LEFT JOIN <SRC>.T001 t ON t.MANDT = v.MANDT AND t.BUKRS = v.BUKRS
  LEFT JOIN <REF>.TR_CURR f1 ON f1.CURRKEY = v.WAERS
  LEFT JOIN <REF>.TR_CURR f2 ON f2.CURRKEY = t.WAERS);

-- Invoiced by company x month (invoice posting date) x origin x basis x currency, included lines only.
-- The month list is not limited to 2025 (BSAK/BSIK carry other years); the app filters FY2025.
CREATE TABLE <REF>.EXP_INVOICED AS (
  SELECT BUKRS, SUBSTRING(BUDAT,1,6) AS PERIOD, ORIGIN, 'DOCUMENT' AS BASIS, CUR_DOC AS CCY, COUNT(*) AS LINES, SUM(AMT_DOC) AS AMOUNT
  FROM <REF>.TR_INV WHERE REASON = 'INCLUDED' GROUP BY BUKRS, SUBSTRING(BUDAT,1,6), ORIGIN, CUR_DOC
  UNION ALL
  SELECT BUKRS, SUBSTRING(BUDAT,1,6), ORIGIN, 'LOCAL', CUR_LOC, COUNT(*), SUM(AMT_LOC)
  FROM <REF>.TR_INV WHERE REASON = 'INCLUDED' GROUP BY BUKRS, SUBSTRING(BUDAT,1,6), ORIGIN, CUR_LOC);

-- Incomplete origin: months that have only one origin (PO or non-PO) present, so a total would be understated.
CREATE TABLE <REF>.EXP_INCOMPLETE_ORIGIN AS (
  SELECT BUKRS, PERIOD, BASIS, CCY,
         MAX(CASE WHEN ORIGIN = 'PO' THEN 1 ELSE 0 END) AS HAS_PO,
         MAX(CASE WHEN ORIGIN = 'NON_PO' THEN 1 ELSE 0 END) AS HAS_NON_PO,
         SUM(AMOUNT) AS TOTAL_PRESENT
  FROM <REF>.EXP_INVOICED GROUP BY BUKRS, PERIOD, BASIS, CCY);

-- Supplier classes from the vendor number (rules: docs/measures/supplier-classes.md).
-- The 4-digit (employee) check comes before the prefix check, after stripping leading zeros.
CREATE TABLE <REF>.EXP_SUPPLIER_CLASS AS (
  WITH c AS (SELECT BUKRS, SUBSTRING(BUDAT,1,6) AS PERIOD, LTRIM(UPPER(TRIM(COALESCE(VENDOR,''))),'0') AS NUM,
                    CUR_DOC, AMT_DOC, CUR_LOC, AMT_LOC
             FROM <REF>.TR_INV WHERE REASON = 'INCLUDED'),
       d AS (SELECT c.*,
                    CASE WHEN NUM = '' THEN 'UNCLASSIFIED'
                         WHEN SUBSTRING(NUM,1,2) = 'IC' THEN 'INTERCOMPANY'
                         WHEN NUM LIKE_REGEXPR '^[0-9]{4}$' THEN 'INTERNAL_EMPLOYEE'
                         WHEN SUBSTRING(NUM,1,1) = '1' THEN 'CREDITOR'
                         WHEN SUBSTRING(NUM,1,1) = '8' THEN 'SUBCONTRACTOR'
                         WHEN SUBSTRING(NUM,1,1) IN ('5','6') THEN 'PROVISIONAL_OTHER'
                         ELSE 'UNCLASSIFIED' END AS CLS
             FROM c)
  SELECT BUKRS, PERIOD, CLS AS SUPPLIER_CLASS, 'DOCUMENT' AS BASIS, CUR_DOC AS CCY, COUNT(*) AS LINES, SUM(AMT_DOC) AS AMOUNT
  FROM d GROUP BY BUKRS, PERIOD, CLS, CUR_DOC
  UNION ALL
  SELECT BUKRS, PERIOD, CLS, 'LOCAL', CUR_LOC, COUNT(*), SUM(AMT_LOC) FROM d GROUP BY BUKRS, PERIOD, CLS, CUR_LOC);
