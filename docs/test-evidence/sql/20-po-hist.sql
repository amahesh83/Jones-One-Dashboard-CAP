-- 20-po-hist.sql: goods-receipt and invoice-receipt history (EKBE VGABE 1 and 2) for the FY2025 PO cohort.
-- NOTE: the cohort is "POs dated in FY2025". If EKBE is loaded by invoice/posting year (PR 119 amendment),
-- keep the join to TR_PO_LINE so the cohort stays the same; add an event-year view separately for Invoiced/Paid.
CREATE TABLE <REF>.TR_PO_HIST AS (
  SELECT l.BUKRS, h.EBELN, h.EBELP, h.ZEKKN, h.VGABE, h.GJAHR, h.BELNR, h.BUZEI, h.BUDAT, h.SHKZG,
         CASE WHEN h.SHKZG = 'S' THEN 1 ELSE -1 END AS SGN,          -- S = debit (+), H = credit (-)
         h.BPMNG, h.MENGE, h.WAERS, h.HSWAE, h.BEWTP, h.BWART,
         -- goods receipt valued at PO price: BPMNG * external net price / price unit, half-up at doc decimals
         CASE WHEN h.VGABE = '1'
              THEN (CASE WHEN h.SHKZG = 'S' THEN 1 ELSE -1 END)
                   * ROUND(h.BPMNG * l.PRICE_EXT / l.PEINH, l.DDEC, ROUND_HALF_UP) END AS GR_DOC,
         -- the same value in local currency at the PO's own rate
         CASE WHEN h.VGABE = '1' THEN
              (CASE WHEN h.SHKZG = 'S' THEN 1 ELSE -1 END) *
              CASE WHEN l.CCY_DOC = l.CCY_LOCAL THEN ROUND(h.BPMNG * l.PRICE_EXT / l.PEINH, l.DDEC, ROUND_HALF_UP)
                   WHEN l.FFACT IS NULL OR l.RATE = 0 OR l.RATE IS NULL THEN NULL
                   WHEN l.RATE > 0 THEN ROUND(ROUND(h.BPMNG * l.PRICE_EXT / l.PEINH, l.DDEC, ROUND_HALF_UP) * l.RATE * l.TFACT / l.FFACT, l.LDEC, ROUND_HALF_UP)
                   ELSE ROUND(ROUND(h.BPMNG * l.PRICE_EXT / l.PEINH, l.DDEC, ROUND_HALF_UP) * l.TFACT / (-l.RATE * l.FFACT), l.LDEC, ROUND_HALF_UP) END
              END AS GR_LOCAL,
         -- invoice receipt: EKBE amounts, signed, external units
         CASE WHEN h.VGABE = '2' THEN (CASE WHEN h.SHKZG = 'S' THEN 1 ELSE -1 END) * h.WRBTR * COALESCE(dw.FACT, 1) END AS INV_DOC,
         CASE WHEN h.VGABE = '2' THEN (CASE WHEN h.SHKZG = 'S' THEN 1 ELSE -1 END) * h.DMBTR * COALESCE(dh.FACT, 1) END AS INV_LOCAL
  FROM <SRC>.EKBE h
  JOIN <REF>.TR_PO_LINE l ON l.EBELN = h.EBELN AND l.EBELP = h.EBELP
  LEFT JOIN <REF>.TR_CURR dw ON dw.CURRKEY = h.WAERS
  LEFT JOIN <REF>.TR_CURR dh ON dh.CURRKEY = h.HSWAE
  WHERE h.MANDT = '<CLIENT>' AND h.VGABE IN ('1', '2'));
