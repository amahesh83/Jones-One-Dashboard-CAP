-- 30-ledger.sql: PO-line ledger = line + receipt/invoice history rolled up, with exclusion reason.
-- Returns: history sign is turned, floored at 0 (a return line "receives" and "invoices" positive quantities back).
CREATE TABLE <REF>.TR_LEDGER AS (
  WITH h AS (
    SELECT hh.EBELN, hh.EBELP,
           SUM(hh.GR_DOC) AS R_DOC, SUM(hh.GR_LOCAL) AS R_LOC,
           SUM(hh.INV_DOC) AS I_DOC, SUM(hh.INV_LOCAL) AS I_LOC,
           SUM(CASE WHEN hh.HSWAE <> l.CCY_LOCAL OR (hh.VGABE = '2' AND hh.WAERS <> l.CCY_DOC) THEN 1 ELSE 0 END) AS BAD
    FROM <REF>.TR_PO_HIST hh JOIN <REF>.TR_PO_LINE l ON l.EBELN = hh.EBELN AND l.EBELP = hh.EBELP
    GROUP BY hh.EBELN, hh.EBELP),
  x AS (
    SELECT l.*, COALESCE(h.R_DOC, 0) AS R_DOC, COALESCE(h.R_LOC, 0) AS R_LOC,
           COALESCE(h.I_DOC, 0) AS I_DOC, COALESCE(h.I_LOC, 0) AS I_LOC, COALESCE(h.BAD, 0) AS BAD,
           CASE WHEN l.RETURN_ITEM = 'Y' THEN -1 ELSE 1 END AS TURN
    FROM <REF>.TR_PO_LINE l LEFT JOIN h ON h.EBELN = l.EBELN AND h.EBELP = l.EBELP)
  SELECT x.*,
    GREATEST(TURN * R_DOC, 0) AS REC_DOC, GREATEST(TURN * R_LOC, 0) AS REC_LOC,
    GREATEST(TURN * I_DOC, 0) AS INV_DOC, GREATEST(TURN * I_LOC, 0) AS INV_LOC,
    CASE WHEN CATEGORY = 'UNKNOWN' THEN 'unknown category'
         WHEN NET_DOC < 0 THEN 'negative net'
         WHEN NET_LOCAL IS NULL THEN 'no PO rate'
         WHEN BAD > 0 THEN 'history currency' END AS EXCL_REASON,
    -- consumed value of a deleted line: what was received or invoiced, never more than the net
    LEAST(GREATEST(GREATEST(TURN * R_DOC, 0), GREATEST(TURN * I_DOC, 0)), NET_DOC) AS CONS_DOC,
    LEAST(GREATEST(GREATEST(TURN * R_LOC, 0), GREATEST(TURN * I_LOC, 0)), NET_LOCAL) AS CONS_LOC
  FROM x);
