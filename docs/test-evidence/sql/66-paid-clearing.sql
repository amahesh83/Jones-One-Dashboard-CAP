-- 66-paid-clearing.sql: the two Paid classes that 65-paid.sql leaves out (NON_CASH_21 and UNCLASSIFIED), and the two control
-- views the run reads for Paid. NOT RUN on HANA: written from srv/core-paid.ts (the clearing block) and srv/measures/paid.ts
-- (classify, signs). Run each statement on its own. Placeholders: <SRC> source schema (JOD_PILOT), <REF> oracle schema
-- (JOD_TESTREF), <CLIENT> client. SELECT and CREATE in <REF> only; nothing in <SRC> is touched.
--
-- Independence, said plainly: 65-paid.sql came from the PR 119 reconciliation (cross-checked to DB02 on payments: 43,829).
-- This file is a second statement of the APP's clearing rules in SQL, so a pass proves the app code equals the rules in
-- docs/measures/paid.md (P1, P5, P8). It does not prove the rules are right for SAP: that needs Finance on the two classes.

-- ===== A. Checks before building (each must return what is stated; if not, stop and tell Claude) =====

-- A1: expect 0. The app gives any posting-key-21 line the class NON_CASH_21 even inside the cash and down-payment paths;
-- 65-paid.sql does not look at the key. They agree only if no payment-type line carries key 21.
SELECT COUNT(*) AS A1_KEY21_IN_CASH_PATH
FROM (SELECT MANDT, BUKRS, GJAHR, BELNR, UMSKZ, BSCHL, SHKZG FROM <SRC>.BSIK UNION ALL
      SELECT MANDT, BUKRS, GJAHR, BELNR, UMSKZ, BSCHL, SHKZG FROM <SRC>.BSAK) i
JOIN <SRC>.BKPF h ON h.MANDT = i.MANDT AND h.BUKRS = i.BUKRS AND h.GJAHR = i.GJAHR AND h.BELNR = i.BELNR AND h.BLART IN ('ZP','KZ')
LEFT JOIN <SRC>.TBSL x ON x.MANDT = i.MANDT AND x.BSCHL = i.BSCHL
WHERE i.MANDT = '<CLIENT>' AND i.BSCHL = '21'
  AND ((TRIM(COALESCE(i.UMSKZ,'')) = '' AND x.XZAHL = 'X') OR (i.UMSKZ = 'A' AND i.SHKZG = 'S'));

-- A2: expect 0. The app takes the date of a clearing from the first cleared item it meets; this file takes the earliest.
-- They agree only if every item of one clearing document carries the same clearing date.
SELECT COUNT(*) AS A2_CLEARINGS_WITH_TWO_DATES
FROM (SELECT BUKRS, SUBSTRING(AUGDT,1,4) AS AY, AUGBL
      FROM (SELECT MANDT, BUKRS, AUGDT, AUGBL FROM <SRC>.BSIK UNION ALL SELECT MANDT, BUKRS, AUGDT, AUGBL FROM <SRC>.BSAK) u
      WHERE MANDT = '<CLIENT>' AND TRIM(COALESCE(AUGBL,'')) <> '' AND LENGTH(TRIM(AUGDT)) = 8 AND AUGDT <> '00000000'
      GROUP BY BUKRS, SUBSTRING(AUGDT,1,4), AUGBL HAVING COUNT(DISTINCT AUGDT) > 1);

-- ===== B. The clearing events =====
-- One row per cleared vendor item that the app turns into a clearing event. Same columns as TR_PAID_EVT.
CREATE TABLE <REF>.TR_PAID_CLR AS (
WITH
hp AS (SELECT MANDT, BUKRS, GJAHR, BELNR, BUDAT, STBLG FROM <SRC>.BKPF WHERE MANDT = '<CLIENT>' AND BLART IN ('ZP','KZ')),
rel AS (
  SELECT h.BUKRS, h.GJAHR, h.BELNR AS H_BELNR, h.BUDAT AS H_DATE, t.BELNR AS T_BELNR, t.BUDAT AS T_DATE,
         CASE WHEN t.BELNR IS NOT NULL AND h.BUDAT <> '00000000' AND t.BUDAT <> '00000000'
                   AND (t.BUDAT < h.BUDAT OR (t.BUDAT = h.BUDAT AND t.BELNR < h.BELNR)) THEN 1 ELSE 0 END AS IS_REV
  FROM hp h LEFT JOIN <SRC>.BKPF t ON t.MANDT = h.MANDT AND t.BUKRS = h.BUKRS AND t.GJAHR = h.GJAHR AND t.BELNR = h.STBLG
  WHERE TRIM(COALESCE(h.STBLG,'')) <> ''),
pairs AS (
  SELECT DISTINCT BUKRS, GJAHR,
         CASE WHEN IS_REV = 1 THEN T_BELNR ELSE H_BELNR END AS O_BELNR, CASE WHEN IS_REV = 1 THEN H_BELNR ELSE T_BELNR END AS R_BELNR
  FROM rel),
it AS (
  SELECT MANDT, BUKRS, GJAHR, BELNR, BUZEI, UMSKZ, AUGDT, AUGBL, BSCHL, SHKZG, WAERS, WRBTR, DMBTR FROM <SRC>.BSIK WHERE MANDT = '<CLIENT>'
  UNION ALL
  SELECT MANDT, BUKRS, GJAHR, BELNR, BUZEI, UMSKZ, AUGDT, AUGBL, BSCHL, SHKZG, WAERS, WRBTR, DMBTR FROM <SRC>.BSAK WHERE MANDT = '<CLIENT>'),
cl AS (   -- items with a clearing document and a real clearing date, and the year of that date
  SELECT i.*, SUBSTRING(i.AUGDT,1,4) AS AY FROM it i
  WHERE TRIM(COALESCE(i.AUGBL,'')) <> '' AND LENGTH(TRIM(i.AUGDT)) = 8 AND i.AUGDT <> '00000000'),
grp AS (  -- one row per clearing document (company, year of the clearing date, number) with its type, if the header is loaded
  SELECT c.BUKRS, c.AY, c.AUGBL, MIN(c.AUGDT) AS ADATE, MAX(h.BLART) AS BLART
  FROM cl c LEFT JOIN <SRC>.BKPF h ON h.MANDT = '<CLIENT>' AND h.BUKRS = c.BUKRS AND h.GJAHR = c.AY AND h.BELNR = c.AUGBL
  GROUP BY c.BUKRS, c.AY, c.AUGBL),
own AS (  -- the clearing document's own cash lines: payment keys (TBSL XZAHL), no special G/L
  SELECT DISTINCT i.BUKRS, i.GJAHR, i.BELNR, i.WAERS
  FROM it i JOIN <SRC>.TBSL x ON x.MANDT = i.MANDT AND x.BSCHL = i.BSCHL
  WHERE x.XZAHL = 'X' AND TRIM(COALESCE(i.UMSKZ,'')) = ''),
ev AS (
  SELECT c.BUKRS, c.GJAHR, c.BELNR, c.BUZEI,
         CASE WHEN c.BSCHL = '21' THEN 'NON_CASH_21' ELSE 'UNCLASSIFIED' END AS CLS,
         'CLEARING' AS KIND,
         CASE WHEN c.BSCHL = '21' THEN (CASE WHEN c.SHKZG = 'S' THEN 1 ELSE -1 END)    -- key 21: debit plus, credit minus
              ELSE (CASE WHEN c.SHKZG = 'H' THEN 1 ELSE -1 END) END AS SGN,            -- unclassified: credit plus, debit minus
         g.ADATE AS EVT_DATE, c.WAERS, c.WRBTR, c.DMBTR
  FROM cl c
  JOIN grp g ON g.BUKRS = c.BUKRS AND g.AY = c.AY AND g.AUGBL = c.AUGBL
  WHERE COALESCE(g.BLART,'') <> 'ZR'                                                    -- ZR clearings are excluded
    AND NOT EXISTS (SELECT 1 FROM pairs q WHERE q.BUKRS = g.BUKRS AND q.GJAHR = g.AY
                    AND (q.O_BELNR = g.AUGBL OR q.R_BELNR = g.AUGBL))                    -- a reversed payment is not a clearing
    AND NOT (c.BELNR = c.AUGBL AND c.GJAHR = c.AY)                                       -- the clearing document's own line
    AND TRIM(COALESCE(c.UMSKZ,'')) = ''                                                  -- special G/L lines are skipped
    AND NOT (COALESCE(g.BLART,'') IN ('ZP','KZ')                                         -- a payment clearing keeps only key 21 in
             AND EXISTS (SELECT 1 FROM own o WHERE o.BUKRS = g.BUKRS AND o.GJAHR = g.AY AND o.BELNR = g.AUGBL)   -- the currency of its own
             AND (c.BSCHL <> '21'                                                         -- cash line (when it has one)
                  OR NOT EXISTS (SELECT 1 FROM own o WHERE o.BUKRS = g.BUKRS AND o.GJAHR = g.AY AND o.BELNR = g.AUGBL AND o.WAERS = c.WAERS))))
SELECT e.BUKRS, e.GJAHR, e.BELNR, e.BUZEI, e.CLS, e.KIND, e.EVT_DATE,
       e.WAERS AS CUR_DOC, e.SGN * e.WRBTR * COALESCE(f1.FACT, 1) AS AMT_DOC,
       t.WAERS AS CUR_LOC, e.SGN * e.DMBTR * COALESCE(f2.FACT, 1) AS AMT_LOC
FROM ev e
LEFT JOIN <SRC>.T001 t ON t.MANDT = '<CLIENT>' AND t.BUKRS = e.BUKRS
LEFT JOIN <REF>.TR_CURR f1 ON f1.CURRKEY = e.WAERS
LEFT JOIN <REF>.TR_CURR f2 ON f2.CURRKEY = t.WAERS);

-- ===== C. All four classes together, and the two views the run reads =====
CREATE VIEW <REF>.TR_PAID_ALL AS (
  SELECT BUKRS, GJAHR, BELNR, BUZEI, CLS, KIND, EVT_DATE, CUR_DOC, AMT_DOC, CUR_LOC, AMT_LOC FROM <REF>.TR_PAID_EVT
  UNION ALL
  SELECT BUKRS, GJAHR, BELNR, BUZEI, CLS, KIND, EVT_DATE, CUR_DOC, AMT_DOC, CUR_LOC, AMT_LOC FROM <REF>.TR_PAID_CLR);

-- paid_classes: one row per company, month, basis, currency and class; LINES = events, AMOUNT = signed total of the class.
-- map: company_code=BUKRS, period=PERIOD, basis=BASIS, currency=CCY, entry_class=ENTRY_CLASS, lines=LINES, total=AMOUNT
CREATE VIEW <REF>.CTL_PAID_CLASSES AS (
  SELECT BUKRS, SUBSTRING(EVT_DATE,1,6) AS PERIOD, 'DOCUMENT' AS BASIS, CUR_DOC AS CCY, CLS AS ENTRY_CLASS, COUNT(*) AS LINES, SUM(AMT_DOC) AS AMOUNT
  FROM <REF>.TR_PAID_ALL GROUP BY BUKRS, SUBSTRING(EVT_DATE,1,6), CUR_DOC, CLS
  UNION ALL
  SELECT BUKRS, SUBSTRING(EVT_DATE,1,6), 'LOCAL', CUR_LOC, CLS, COUNT(*), SUM(AMT_LOC)
  FROM <REF>.TR_PAID_ALL GROUP BY BUKRS, SUBSTRING(EVT_DATE,1,6), CUR_LOC, CLS);

-- paid: one row per company, month, basis and currency; LINES = every classified event (all four classes, down payments
-- included), AMOUNT = VENDOR_PAYMENT only (0 for a group with none). It must hold exactly the groups of CTL_PAID_CLASSES.
-- map: company_code=BUKRS, period=PERIOD, basis=BASIS, currency=CCY, lines=LINES, total=AMOUNT
CREATE VIEW <REF>.CTL_PAID AS (
  SELECT BUKRS, SUBSTRING(EVT_DATE,1,6) AS PERIOD, 'DOCUMENT' AS BASIS, CUR_DOC AS CCY, COUNT(*) AS LINES,
         SUM(CASE WHEN CLS = 'VENDOR_PAYMENT' THEN AMT_DOC ELSE 0 END) AS AMOUNT
  FROM <REF>.TR_PAID_ALL GROUP BY BUKRS, SUBSTRING(EVT_DATE,1,6), CUR_DOC
  UNION ALL
  SELECT BUKRS, SUBSTRING(EVT_DATE,1,6), 'LOCAL', CUR_LOC, COUNT(*),
         SUM(CASE WHEN CLS = 'VENDOR_PAYMENT' THEN AMT_LOC ELSE 0 END)
  FROM <REF>.TR_PAID_ALL GROUP BY BUKRS, SUBSTRING(EVT_DATE,1,6), CUR_LOC);

-- ===== D. Checks after building =====

-- D1: expect 0 rows both ways. The vendor-payment part of the new views is the existing EXP_PAID, unchanged.
SELECT BUKRS, PERIOD, BASIS, CCY, AMOUNT FROM <REF>.CTL_PAID_CLASSES WHERE ENTRY_CLASS = 'VENDOR_PAYMENT'
EXCEPT SELECT BUKRS, PERIOD, BASIS, CCY, AMOUNT FROM <REF>.EXP_PAID WHERE PAY_CLASS = 'VENDOR_PAYMENT';
SELECT BUKRS, PERIOD, BASIS, CCY, AMOUNT FROM <REF>.EXP_PAID WHERE PAY_CLASS = 'VENDOR_PAYMENT'
EXCEPT SELECT BUKRS, PERIOD, BASIS, CCY, AMOUNT FROM <REF>.CTL_PAID_CLASSES WHERE ENTRY_CLASS = 'VENDOR_PAYMENT';

-- D2: expect 0. CTL_PAID and CTL_PAID_CLASSES hold the same groups.
SELECT COUNT(*) AS D2_GROUP_MISMATCH FROM (
  (SELECT DISTINCT BUKRS, PERIOD, BASIS, CCY FROM <REF>.CTL_PAID EXCEPT SELECT DISTINCT BUKRS, PERIOD, BASIS, CCY FROM <REF>.CTL_PAID_CLASSES)
  UNION ALL
  (SELECT DISTINCT BUKRS, PERIOD, BASIS, CCY FROM <REF>.CTL_PAID_CLASSES EXCEPT SELECT DISTINCT BUKRS, PERIOD, BASIS, CCY FROM <REF>.CTL_PAID))) d;

-- D3: information only. Events per class and month range (names and counts, no amounts). Months outside 2025 appear when a
-- 2025 item was cleared in 2026; the app builds those too.
SELECT CLS, COUNT(*) AS EVENTS, MIN(SUBSTRING(EVT_DATE,1,6)) AS FIRST_MONTH, MAX(SUBSTRING(EVT_DATE,1,6)) AS LAST_MONTH
FROM <REF>.TR_PAID_ALL GROUP BY CLS ORDER BY CLS;

-- D4: information only. Clearing documents whose header is not in the copy (cleared in a later year): the app types them ''
-- (not ZR, not payment) and counts their lines as UNCLASSIFIED or NON_CASH_21, as this file does.
SELECT COUNT(*) AS D4_CLEARINGS_WITHOUT_HEADER FROM (
  SELECT c.BUKRS, SUBSTRING(c.AUGDT,1,4) AS AY, c.AUGBL
  FROM (SELECT MANDT, BUKRS, AUGDT, AUGBL FROM <SRC>.BSIK UNION ALL SELECT MANDT, BUKRS, AUGDT, AUGBL FROM <SRC>.BSAK) c
  LEFT JOIN <SRC>.BKPF h ON h.MANDT = c.MANDT AND h.BUKRS = c.BUKRS AND h.GJAHR = SUBSTRING(c.AUGDT,1,4) AND h.BELNR = c.AUGBL
  WHERE c.MANDT = '<CLIENT>' AND TRIM(COALESCE(c.AUGBL,'')) <> '' AND LENGTH(TRIM(c.AUGDT)) = 8 AND c.AUGDT <> '00000000' AND h.BELNR IS NULL
  GROUP BY c.BUKRS, SUBSTRING(c.AUGDT,1,4), c.AUGBL) g;
