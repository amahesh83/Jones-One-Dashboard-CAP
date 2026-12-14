-- sap-digest-templates.sql: run the SAME statement on the SAP source schema (DB02 SQL editor, SELECT only) and on the pilot schema.
-- Each returns ONE short row, because the WebGUI result grid shows about 7 rows and cuts cells at about 100 characters.
-- Digest columns: G = number of groups, T = sum of the amount, W = SUM(amount * ROW_NUMBER over the group key order),
-- N = row count. W detects a moved amount between groups that T alone would miss.
-- Replace <SCHEMA> with the SAP source schema (QAS) or the pilot schema, <CLIENT> with the test client.
-- Always bound: client filter, fiscal-year filter, aggregate output only. No business rows leave the system.

-- D1: PO items, all states, by company x month x document currency (net in internal 2-decimal units)
SELECT COUNT(*) AS G, SUM(T) AS T, SUM(T * RN) AS W
FROM (SELECT k.BUKRS, SUBSTRING(k.BEDAT,1,6) AS PERIOD, k.WAERS, SUM(p.NETWR) AS T,
             ROW_NUMBER() OVER (ORDER BY k.BUKRS, SUBSTRING(k.BEDAT,1,6), k.WAERS) AS RN
      FROM <SCHEMA>.EKPO p JOIN <SCHEMA>.EKKO k ON k.MANDT = p.MANDT AND k.EBELN = p.EBELN
      WHERE p.MANDT = '<CLIENT>' AND k.BEDAT BETWEEN '20250101' AND '20251231'
      GROUP BY k.BUKRS, SUBSTRING(k.BEDAT,1,6), k.WAERS);

-- D2: PO history (goods and invoice receipts) for the PO cohort, by company x movement type x currency
-- (same shape: replace the inner select with the grouping you want to prove).
-- D3: vendor-item ageing base, D4: down-payment chain segments: see docs/test-evidence/sap-cross-check-method.md.
