-- 40-line-exp.sql: per-line expected Committed and Open values for the included lines.
-- COMMIT: deleted lines count only what was consumed; every other state counts the full net.
-- The values here are UNSIGNED; SIGN_ (-1 for return items) is applied when the EXP_* tables are built.
-- OPEN (decision table, docs/measures/open-commitment.md):
--   deleted / final invoice / no invoice expected -> 0
--   delivery completed -> max(received - invoiced, 0), else max(net - invoiced, 0); returns negative (via SIGN_).
CREATE TABLE <REF>.TR_LINE_EXP AS (
  SELECT BUKRS, EBELN, EBELP, CATEGORY, ITEM_STATE, RETURN_ITEM, DOC_DATE, CCY_DOC, CCY_LOCAL,
         DELIVERY_COMPLETED, FINAL_INVOICE, INVOICE_EXPECTED, NET_DOC, NET_LOCAL, REC_DOC, REC_LOC, INV_DOC, INV_LOC,
         CASE WHEN ITEM_STATE = 'DELETED' THEN CONS_DOC ELSE NET_DOC END AS COMMIT_DOC,
         CASE WHEN ITEM_STATE = 'DELETED' THEN CONS_LOC ELSE NET_LOCAL END AS COMMIT_LOC,
         CASE WHEN ITEM_STATE = 'DELETED' OR FINAL_INVOICE = 'Y' OR INVOICE_EXPECTED = 'N' THEN 0
                    WHEN DELIVERY_COMPLETED = 'Y' THEN GREATEST(REC_DOC - INV_DOC, 0)
                    ELSE GREATEST(NET_DOC - INV_DOC, 0) END AS OPEN_DOC,
         CASE WHEN ITEM_STATE = 'DELETED' OR FINAL_INVOICE = 'Y' OR INVOICE_EXPECTED = 'N' THEN 0
                    WHEN DELIVERY_COMPLETED = 'Y' THEN GREATEST(REC_LOC - INV_LOC, 0)
                    ELSE GREATEST(NET_LOCAL - INV_LOC, 0) END AS OPEN_LOC,
         SGN AS SIGN_
  FROM (SELECT *, CASE WHEN RETURN_ITEM = 'Y' THEN -1 ELSE 1 END AS SGN FROM <REF>.TR_LEDGER WHERE EXCL_REASON IS NULL));
