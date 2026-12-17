-- 62-event-basis.sql: Received and Timing on the EVENT basis (receipts and invoices posted in 2025, any PO year).
-- Needs the pilot EKBE reloaded by its own posting year 2025 (all GJAHR 2025 rows, PR 119 amendment) and EKKO/EKPO
-- loaded for every PO those EKBE rows reference. The TR_PO_HIST_EV read also carries `AND h.GJAHR = '<YEAR>'`
-- explicitly (single-year scope, owner decision 17 Dec 2026, as in 20-po-hist.sql): TR_PO_HIST_EV feeds the
-- TR_LEDGER_EV history-currency (BAD) rollup and the EXP_RECEIVED_EV / EXP_TIMING_EV controls, so it must read
-- the same GJAHR-scoped input as the loader (load/plan.ts:63,187) even if <SRC>.EKBE ever holds other years;
-- the pilot reload alone is no longer the only guard. TR_PO_LINE_EV deliberately stays unfiltered by BEDAT
-- (any PO year) - that is the event-basis cohort, not the history scope. '<YEAR>' is a placeholder like
-- <REF>/<SRC>/<CLIENT>, replaced by hand before running. Written to separate *_EV tables: the cohort-basis oracle
-- (POs dated 2025, tables without _EV) is not changed. Committed, Open, Ageing and Lifecycle are PO-cohort measures
-- and stay on the cohort tables (an older PO would show a wrong open value with only its 2025 history).
-- Timing caveat: the goods receipt of an older PO may be posted before 2025 and is then not loaded (row KIND UNKNOWN).
CREATE TABLE <REF>.TR_PO_LINE_EV AS (
  WITH j AS (
    SELECT k.BUKRS, p.EBELN, p.EBELP, k.BSTYP, p.LOEKZ, CASE WHEN p.RETPO = 'X' THEN 'Y' ELSE 'N' END AS RETURN_ITEM,
           k.BEDAT AS DOC_DATE, k.LIFNR, k.WAERS AS CCY_DOC, o.LOCAL_CCY AS CCY_LOCAL, k.WKURS AS RATE,
           COALESCE(d.CURRDEC, 2) AS DDEC, COALESCE(d.FACT, 1) AS DFACT, COALESCE(l.CURRDEC, 2) AS LDEC,
           p.NETWR, p.NETPR, p.PEINH, p.MENGE
    FROM <SRC>.EKPO p
    JOIN <SRC>.EKKO k ON k.MANDT = p.MANDT AND k.EBELN = p.EBELN
    JOIN <REF>.TR_CO o ON o.BUKRS = k.BUKRS
    LEFT JOIN <REF>.TR_CURR d ON d.CURRKEY = k.WAERS
    LEFT JOIN <REF>.TR_CURR l ON l.CURRKEY = o.LOCAL_CCY
    WHERE p.MANDT = '<CLIENT>'),      -- no BEDAT filter: includes the older POs
  f AS (
    SELECT j.*, t.FFACT, t.TFACT,
           ROW_NUMBER() OVER (PARTITION BY j.EBELN, j.EBELP ORDER BY t.VALID_FROM DESC) AS RN
    FROM j LEFT JOIN <REF>.TR_TCURF t
      ON t.FCURR = j.CCY_DOC AND t.TCURR = j.CCY_LOCAL AND t.VALID_FROM <= j.DOC_DATE)
  SELECT BUKRS, EBELN, EBELP,
    CASE BSTYP WHEN 'F' THEN 'PO' WHEN 'K' THEN 'CONTRACT' WHEN 'L' THEN 'SCHEDULING_AGREEMENT'
               WHEN 'A' THEN 'RFQ' ELSE 'UNKNOWN' END AS CATEGORY,
    LOEKZ, RETURN_ITEM, DOC_DATE, LIFNR, CCY_DOC, CCY_LOCAL, RATE, FFACT, TFACT, DDEC, LDEC,
    NETWR * DFACT AS NET_DOC, NETPR * DFACT AS PRICE_EXT, PEINH, MENGE,
    CASE WHEN CCY_DOC = CCY_LOCAL THEN NETWR * DFACT
         WHEN FFACT IS NULL OR RATE = 0 OR RATE IS NULL THEN NULL
         WHEN RATE > 0 THEN ROUND(NETWR * DFACT * RATE * TFACT / FFACT, LDEC, ROUND_HALF_UP)
         ELSE ROUND(NETWR * DFACT * TFACT / (-RATE * FFACT), LDEC, ROUND_HALF_UP) END AS NET_LOCAL
  FROM f WHERE RN = 1);

CREATE TABLE <REF>.TR_PO_HIST_EV AS (
  SELECT l.BUKRS, h.EBELN, h.EBELP, h.ZEKKN, h.VGABE, h.GJAHR, h.BELNR, h.BUZEI, h.BUDAT, h.SHKZG,
         h.BPMNG, h.MENGE, h.WAERS, h.HSWAE,
         CASE WHEN h.VGABE = '1'
              THEN (CASE WHEN h.SHKZG = 'S' THEN 1 ELSE -1 END)
                   * ROUND(h.BPMNG * l.PRICE_EXT / l.PEINH, l.DDEC, ROUND_HALF_UP) END AS GR_DOC,
         CASE WHEN h.VGABE = '1' THEN
              (CASE WHEN h.SHKZG = 'S' THEN 1 ELSE -1 END) *
              CASE WHEN l.CCY_DOC = l.CCY_LOCAL THEN ROUND(h.BPMNG * l.PRICE_EXT / l.PEINH, l.DDEC, ROUND_HALF_UP)
                   WHEN l.FFACT IS NULL OR l.RATE = 0 OR l.RATE IS NULL THEN NULL
                   WHEN l.RATE > 0 THEN ROUND(ROUND(h.BPMNG * l.PRICE_EXT / l.PEINH, l.DDEC, ROUND_HALF_UP) * l.RATE * l.TFACT / l.FFACT, l.LDEC, ROUND_HALF_UP)
                   ELSE ROUND(ROUND(h.BPMNG * l.PRICE_EXT / l.PEINH, l.DDEC, ROUND_HALF_UP) * l.TFACT / (-l.RATE * l.FFACT), l.LDEC, ROUND_HALF_UP) END
              END AS GR_LOCAL
  FROM <SRC>.EKBE h
  JOIN <REF>.TR_PO_LINE_EV l ON l.EBELN = h.EBELN AND l.EBELP = h.EBELP
  WHERE h.MANDT = '<CLIENT>' AND h.VGABE IN ('1', '2') AND h.GJAHR = '<YEAR>'));

-- Exclusion reason only (the full ledger is a cohort measure).
CREATE TABLE <REF>.TR_LEDGER_EV AS (
  WITH h AS (
    SELECT hh.EBELN, hh.EBELP,
           SUM(CASE WHEN hh.HSWAE <> l.CCY_LOCAL OR (hh.VGABE = '2' AND hh.WAERS <> l.CCY_DOC) THEN 1 ELSE 0 END) AS BAD
    FROM <REF>.TR_PO_HIST_EV hh JOIN <REF>.TR_PO_LINE_EV l ON l.EBELN = hh.EBELN AND l.EBELP = hh.EBELP
    GROUP BY hh.EBELN, hh.EBELP)
  SELECT l.BUKRS, l.EBELN, l.EBELP, l.CATEGORY, l.CCY_DOC, l.CCY_LOCAL,
    CASE WHEN l.CATEGORY = 'UNKNOWN' THEN 'unknown category'
         WHEN l.NET_DOC < 0 THEN 'negative net'
         WHEN l.NET_LOCAL IS NULL THEN 'no PO rate'
         WHEN COALESCE(h.BAD,0) > 0 THEN 'history currency' END AS EXCL_REASON
  FROM <REF>.TR_PO_LINE_EV l LEFT JOIN h ON h.EBELN = l.EBELN AND h.EBELP = l.EBELP);

-- Same statements as EXP_RECEIVED and EXP_TIMING in 50-expected-po-side.sql, over the *_EV tables.
-- The app filters FY2025; the '<YEAR>' predicate above keeps other years out of TR_PO_HIST_EV entirely.
CREATE TABLE <REF>.EXP_RECEIVED_EV AS (
  SELECT l.BUKRS, SUBSTRING(h.BUDAT,1,6) AS PERIOD, l.CATEGORY, 'DOCUMENT' AS BASIS, l.CCY_DOC AS CCY, COUNT(*) AS EVENTS, SUM(h.GR_DOC) AS AMOUNT
  FROM <REF>.TR_PO_HIST_EV h JOIN <REF>.TR_LEDGER_EV l ON l.EBELN = h.EBELN AND l.EBELP = h.EBELP
  WHERE h.VGABE = '1' AND l.EXCL_REASON IS NULL GROUP BY l.BUKRS, SUBSTRING(h.BUDAT,1,6), l.CATEGORY, l.CCY_DOC
  UNION ALL
  SELECT l.BUKRS, SUBSTRING(h.BUDAT,1,6), l.CATEGORY, 'LOCAL', l.CCY_LOCAL, COUNT(*), SUM(h.GR_LOCAL)
  FROM <REF>.TR_PO_HIST_EV h JOIN <REF>.TR_LEDGER_EV l ON l.EBELN = h.EBELN AND l.EBELP = h.EBELP
  WHERE h.VGABE = '1' AND l.EXCL_REASON IS NULL GROUP BY l.BUKRS, SUBSTRING(h.BUDAT,1,6), l.CATEGORY, l.CCY_LOCAL);

CREATE TABLE <REF>.EXP_TIMING_EV AS (
  WITH gr AS (SELECT EBELN, EBELP, COUNT(*) AS N_GR, MIN(BUDAT) AS GR_DATE FROM <REF>.TR_PO_HIST_EV
              WHERE VGABE='1' AND SHKZG='S' GROUP BY EBELN, EBELP),
  ir AS (SELECT h.BUKRS, h.EBELN, h.EBELP, h.BUDAT AS IR_DATE FROM <REF>.TR_PO_HIST_EV h
         WHERE h.VGABE='2' AND h.SHKZG='S' AND SUBSTRING(h.BUDAT,1,4)='2025'),
  j AS (SELECT ir.BUKRS, SUBSTRING(ir.IR_DATE,1,6) AS PERIOD,
               CASE WHEN gr.N_GR IS NULL THEN 'UNKNOWN' WHEN gr.N_GR>1 THEN 'AMBIGUOUS' ELSE 'MEASURED' END AS KIND,
               CASE WHEN gr.N_GR=1 AND gr.GR_DATE<>'00000000' AND ir.IR_DATE<>'00000000'
                    THEN DAYS_BETWEEN(TO_DATE(gr.GR_DATE,'YYYYMMDD'), TO_DATE(ir.IR_DATE,'YYYYMMDD')) END AS LAG
        FROM ir LEFT JOIN gr ON gr.EBELN=ir.EBELN AND gr.EBELP=ir.EBELP)
  SELECT BUKRS, PERIOD, COUNT(*) AS INVOICE_ROWS,
         SUM(CASE WHEN KIND='MEASURED' THEN 1 ELSE 0 END) AS MEASURED,
         SUM(CASE WHEN KIND='UNKNOWN' THEN 1 ELSE 0 END) AS UNKNOWN_,
         SUM(CASE WHEN KIND='AMBIGUOUS' THEN 1 ELSE 0 END) AS AMBIGUOUS,
         MEDIAN(LAG) AS MEDIAN_LAG, MIN(LAG) AS MIN_LAG, MAX(LAG) AS MAX_LAG,
         SUM(CASE WHEN LAG<0 THEN 1 ELSE 0 END) AS NEGATIVE_LAGS
  FROM j GROUP BY BUKRS, PERIOD);
