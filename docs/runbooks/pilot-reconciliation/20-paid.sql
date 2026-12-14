-- 20-paid.sql  (HANA SQL; read-only SELECTs plus one helper view in JOD_PILOT)
-- Paid per company code x payment month x currency, FY2025 pilot load.
-- Mirrors srv/core-paid.ts and srv/measures/paid.ts (rules P1 to P10 in docs/measures/paid.md).
-- Needs RC_FACT from 10-invoiced.sql. Run each statement on its own.
--
-- What "Paid" is here (class VENDOR_PAYMENT): the vendor line of a ZP or KZ payment document whose
-- posting key is a payment key (TBSL-XZAHL = X), not special G/L, gross amount, positive.
--   * Ordinary payment: counts only when cleared (AUGBL set) or when it names an invoice (REBZG set).
--     An open payment on account is excluded (P8). Event date = posting date if REBZG is set, else the
--     clearing date AUGDT, else the posting date.
--   * Reversed payment (STBLG links two payment documents): the original line counts + on its posting
--     date and - on the reversal document's posting date. The reversal document itself is skipped.
--   * Down payments (special G/L A, debit) are a separate class DOWN_PAYMENT, never in Paid.
-- Not computed here: NON_CASH_21 and UNCLASSIFIED clearing classes (they are not part of the Paid total).
-- Month = calendar month of the event date. Document basis = payment currency, local basis = company
-- currency. Never add across currencies.
--
-- Known approximation: when a reversed payment's reversal document is not in the load, the app takes the
-- first non-blank AUGDT of the original's lines; this file takes the earliest (MIN). Q3 counts these.

-- V3 ------------------------------------------------------------------------------------------
CREATE VIEW JOD_PILOT.RC_PAID_EVT AS
WITH
hp AS (SELECT MANDT, BUKRS, GJAHR, BELNR, BUDAT, STBLG FROM JOD_PILOT.BKPF WHERE MANDT = '300' AND BLART IN ('ZP','KZ')),
rel AS (   -- every payment document that names a reversal partner
  SELECT h.BUKRS, h.GJAHR, h.BELNR AS H_BELNR, h.BUDAT AS H_DATE, t.BELNR AS T_BELNR, t.BUDAT AS T_DATE,
         CASE WHEN t.BELNR IS NOT NULL AND h.BUDAT <> '00000000' AND t.BUDAT <> '00000000'
                   AND (t.BUDAT < h.BUDAT OR (t.BUDAT = h.BUDAT AND t.BELNR < h.BELNR)) THEN 1 ELSE 0 END AS IS_REV
  FROM hp h LEFT JOIN JOD_PILOT.BKPF t ON t.MANDT = h.MANDT AND t.BUKRS = h.BUKRS AND t.GJAHR = h.GJAHR AND t.BELNR = h.STBLG
  WHERE TRIM(COALESCE(h.STBLG,'')) <> ''),
pairs AS ( -- original document and its reversal document (reversal may be missing from the load)
  SELECT DISTINCT BUKRS, GJAHR,
         CASE WHEN IS_REV = 1 THEN T_BELNR ELSE H_BELNR END AS O_BELNR, CASE WHEN IS_REV = 1 THEN T_DATE ELSE H_DATE END AS O_DATE,
         CASE WHEN IS_REV = 1 THEN H_BELNR ELSE T_BELNR END AS R_BELNR, CASE WHEN IS_REV = 1 THEN H_DATE ELSE T_DATE END AS R_DATE
  FROM rel),
it AS (
  SELECT MANDT, BUKRS, GJAHR, BELNR, BUZEI, UMSKZ, AUGDT, AUGBL, REBZG, BSCHL, SHKZG, WAERS, WRBTR, DMBTR FROM JOD_PILOT.BSIK WHERE MANDT = '300'
  UNION ALL
  SELECT MANDT, BUKRS, GJAHR, BELNR, BUZEI, UMSKZ, AUGDT, AUGBL, REBZG, BSCHL, SHKZG, WAERS, WRBTR, DMBTR FROM JOD_PILOT.BSAK WHERE MANDT = '300'),
pit AS (   -- vendor items of payment documents, with the class each may carry
  SELECT i.BUKRS, i.GJAHR, i.BELNR, i.BUZEI, i.UMSKZ, i.AUGDT, i.AUGBL, i.REBZG, i.WAERS, i.WRBTR, i.DMBTR, h.BUDAT AS H_DATE,
         CASE WHEN TRIM(COALESCE(i.UMSKZ,'')) = '' AND x.XZAHL = 'X' THEN 'VENDOR_PAYMENT'
              WHEN i.UMSKZ = 'A' AND i.SHKZG = 'S' THEN 'DOWN_PAYMENT' END AS CLS
  FROM it i
  JOIN hp h ON h.MANDT = i.MANDT AND h.BUKRS = i.BUKRS AND h.GJAHR = i.GJAHR AND h.BELNR = i.BELNR
  LEFT JOIN JOD_PILOT.TBSL x ON x.MANDT = i.MANDT AND x.BSCHL = i.BSCHL),
fb AS (SELECT BUKRS, GJAHR, BELNR, MIN(AUGDT) AS FB_DATE FROM pit
       WHERE CLS IS NOT NULL AND LENGTH(TRIM(AUGDT)) = 8 AND AUGDT <> '00000000' GROUP BY BUKRS, GJAHR, BELNR),
ev AS (
  SELECT p.BUKRS, p.GJAHR, p.BELNR, p.BUZEI, p.CLS, 'ORDINARY' AS KIND, 1 AS SGN,
         CASE WHEN p.CLS = 'DOWN_PAYMENT' THEN p.H_DATE
              WHEN TRIM(COALESCE(p.REBZG,'')) <> '' THEN p.H_DATE
              WHEN LENGTH(TRIM(COALESCE(p.AUGDT,''))) = 8 AND p.AUGDT <> '00000000' THEN p.AUGDT ELSE p.H_DATE END AS EVT_DATE,
         p.WAERS, p.WRBTR, p.DMBTR
  FROM pit p
  WHERE p.CLS IS NOT NULL
    AND NOT EXISTS (SELECT 1 FROM pairs q WHERE q.BUKRS = p.BUKRS AND q.GJAHR = p.GJAHR AND (q.O_BELNR = p.BELNR OR q.R_BELNR = p.BELNR))
    AND (p.CLS = 'DOWN_PAYMENT' OR TRIM(COALESCE(p.AUGBL,'')) <> '' OR TRIM(COALESCE(p.REBZG,'')) <> '')
  UNION ALL
  SELECT p.BUKRS, p.GJAHR, p.BELNR, p.BUZEI, p.CLS, 'PAIR_ORIGINAL', 1, q.O_DATE, p.WAERS, p.WRBTR, p.DMBTR
  FROM pit p JOIN pairs q ON q.BUKRS = p.BUKRS AND q.GJAHR = p.GJAHR AND q.O_BELNR = p.BELNR
  WHERE p.CLS IS NOT NULL
  UNION ALL
  SELECT p.BUKRS, p.GJAHR, p.BELNR, p.BUZEI, p.CLS, 'PAIR_REVERSAL', -1, COALESCE(q.R_DATE, g.FB_DATE), p.WAERS, p.WRBTR, p.DMBTR
  FROM pit p JOIN pairs q ON q.BUKRS = p.BUKRS AND q.GJAHR = p.GJAHR AND q.O_BELNR = p.BELNR
  LEFT JOIN fb g ON g.BUKRS = p.BUKRS AND g.GJAHR = p.GJAHR AND g.BELNR = p.BELNR
  WHERE p.CLS IS NOT NULL)
SELECT e.BUKRS, e.GJAHR, e.BELNR, e.BUZEI, e.CLS, e.KIND, e.EVT_DATE,
       e.WAERS AS CUR_DOC, e.SGN * e.WRBTR * COALESCE(f1.FACT, 1) AS AMT_DOC,
       t.WAERS AS CUR_LOC, e.SGN * e.DMBTR * COALESCE(f2.FACT, 1) AS AMT_LOC
FROM ev e
LEFT JOIN JOD_PILOT.T001 t ON t.MANDT = '300' AND t.BUKRS = e.BUKRS
LEFT JOIN JOD_PILOT.RC_FACT f1 ON f1.CURRKEY = e.WAERS
LEFT JOIN JOD_PILOT.RC_FACT f2 ON f2.CURRKEY = t.WAERS;

-- Q1: Paid per company x month x basis x currency (class VENDOR_PAYMENT) ----------------------
SELECT BUKRS, PERIOD, BASIS, CUR, COUNT(*) AS EVENTS, SUM(AMT) AS TOTAL
FROM (
  SELECT BUKRS, SUBSTRING(EVT_DATE,1,4) || '-' || SUBSTRING(EVT_DATE,5,2) AS PERIOD, 'DOC' AS BASIS, CUR_DOC AS CUR, AMT_DOC AS AMT
    FROM JOD_PILOT.RC_PAID_EVT WHERE CLS = 'VENDOR_PAYMENT'
  UNION ALL
  SELECT BUKRS, SUBSTRING(EVT_DATE,1,4) || '-' || SUBSTRING(EVT_DATE,5,2), 'LOC', CUR_LOC, AMT_LOC
    FROM JOD_PILOT.RC_PAID_EVT WHERE CLS = 'VENDOR_PAYMENT')
GROUP BY BUKRS, PERIOD, BASIS, CUR
ORDER BY BUKRS, PERIOD, BASIS, CUR;

-- Q2: annual view per company (local currency), with the separate classes -----------------------
SELECT BUKRS, CUR_LOC AS CUR,
       SUM(CASE WHEN CLS = 'VENDOR_PAYMENT' THEN 1 ELSE 0 END) AS PAY_EVENTS,
       SUM(CASE WHEN CLS = 'VENDOR_PAYMENT' THEN AMT_LOC ELSE 0 END) AS PAID_LOCAL,
       SUM(CASE WHEN CLS = 'VENDOR_PAYMENT' AND KIND = 'PAIR_REVERSAL' THEN 1 ELSE 0 END) AS REVERSAL_EVENTS,
       SUM(CASE WHEN CLS = 'DOWN_PAYMENT' THEN 1 ELSE 0 END) AS DP_EVENTS,
       SUM(CASE WHEN CLS = 'DOWN_PAYMENT' THEN AMT_LOC ELSE 0 END) AS DOWNPAY_LOCAL,
       SUM(CASE WHEN SUBSTRING(EVT_DATE,1,4) <> '2025' THEN 1 ELSE 0 END) AS EVENTS_OUTSIDE_2025
FROM JOD_PILOT.RC_PAID_EVT
GROUP BY BUKRS, CUR_LOC
ORDER BY BUKRS;

-- Q3: control counts (information; the app refuses a run on the first two) -----------------------
SELECT 'Negative payment amounts in source (must be 0)' AS CHECK_NAME, COUNT(*) AS N
  FROM (SELECT WRBTR, DMBTR FROM JOD_PILOT.BSIK WHERE MANDT = '300' UNION ALL SELECT WRBTR, DMBTR FROM JOD_PILOT.BSAK WHERE MANDT = '300')
  WHERE WRBTR < 0 OR DMBTR < 0
UNION ALL
SELECT 'Reversal events with no reversal document in the load (fallback date used)', COUNT(*)
  FROM JOD_PILOT.RC_PAID_EVT e WHERE e.KIND = 'PAIR_REVERSAL' AND e.CLS = 'VENDOR_PAYMENT'
    AND NOT EXISTS (SELECT 1 FROM JOD_PILOT.BKPF b WHERE b.MANDT = '300' AND b.BUKRS = e.BUKRS AND b.GJAHR = e.GJAHR AND TRIM(b.STBLG) = e.BELNR)
UNION ALL
SELECT 'Payment events dated outside calendar 2025 (information)', COUNT(*)
  FROM JOD_PILOT.RC_PAID_EVT WHERE CLS = 'VENDOR_PAYMENT' AND SUBSTRING(EVT_DATE,1,4) <> '2025';
