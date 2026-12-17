-- 20-po-hist.sql: goods-receipt and invoice-receipt history (EKBE VGABE 1 and 2) for the FY2025 PO cohort.
-- NOTE (single-year scope, owner decision 17 Dec 2026: "history limited to a single year, same year scope
-- only for all - this is testing; production loads full data"): the cohort is whatever
-- 10-po-line.sql selects (it hardcodes BEDAT between '20250101' and '20251231'); the event-year
-- filter added here is `AND h.GJAHR = '<YEAR>'`. Keep the join to TR_PO_LINE so the cohort stays the same.
-- WHY the GJAHR predicate: the app loader loads EKBE by GJAHR = load year (load/plan.ts:63, mandtYear,
-- applied to EKBE at load/plan.ts:187). Without `AND h.GJAHR = '<YEAR>'` this reference would see
-- later-year invoice/receipt history the app never loads in a single-year load, and would wrongly exclude
-- lines for history currency (the BAD rollup in 30-ledger.sql). Making the reference read the same input
-- as the loader keeps the control comparison like-for-like.
-- Placeholders: <SRC>/<REF>/<CLIENT> as in 00-ref-tables.sql, plus '<YEAR>' = the load/event year (the
-- same convention as dpc-control-views.sql), replaced by hand before running.
-- Production loads full history and is not affected by this test-reference scoping; '<YEAR>' here scopes
-- only this reference model to the single-year test load it is compared with.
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
  WHERE h.MANDT = '<CLIENT>' AND h.VGABE IN ('1', '2') AND h.GJAHR = '<YEAR>'));
