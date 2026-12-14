-- 30-sap-side-checks.sql
-- Copy-fidelity and coverage checks: SAP source versus the JOD_PILOT copy.
-- Run in two places and compare the result rows:
--   A) SAP QAS client 300, transaction DB02 > Diagnostics > SQL Editor (SELECT only; schema SAPABAP1).
--      The SQL Editor takes one statement; paste each check on its own line. Set Max. No. of Rows 1,000.
--   B) HANA Database Explorer on the pilot instance, same text with SAPABAP1 replaced by JOD_PILOT.
-- Every check returns one row of aggregates. Amounts are raw SAP amounts (unshifted, mixed currencies):
-- they are checksums that prove the two sides hold the same rows, not business totals.
-- Reading rule (A8/A62): MANDT = '300', FY2025 only, aggregates only, nothing written, nothing kept.

-- S1  Invoice items of posted invoices, posting date 2025 (RSEG with RBKP header)
SELECT COUNT(*) AS N, SUM(CASE S.SHKZG WHEN 'S' THEN S.WRBTR ELSE -S.WRBTR END) AS RAW_CHECKSUM, COUNT(DISTINCT H.BUKRS) AS COMPANIES FROM SAPABAP1.RSEG S JOIN SAPABAP1.RBKP H ON H.MANDT = S.MANDT AND H.GJAHR = S.GJAHR AND H.BELNR = S.BELNR WHERE S.MANDT = '300' AND S.GJAHR = '2025' AND H.RBSTAT = '5' AND SUBSTRING(H.BUDAT,1,4) = '2025'

-- S2  PO history invoice receipts (EKBE VGABE 2), invoice year 2025, posted invoice, same company, category F.
--     N_PO2025 and RAW_PO2025 count only POs dated 2025: that is what the pilot loaded.
--     N_ALL minus N_PO2025 is the PO-based Invoiced the pilot misses (see the runbook, finding 1).
SELECT COUNT(*) AS N_ALL, SUM(CASE E.SHKZG WHEN 'S' THEN E.WRBTR ELSE -E.WRBTR END) AS RAW_ALL, SUM(CASE WHEN SUBSTRING(K.BEDAT,1,4) = '2025' THEN 1 ELSE 0 END) AS N_PO2025, SUM(CASE WHEN SUBSTRING(K.BEDAT,1,4) = '2025' THEN (CASE E.SHKZG WHEN 'S' THEN E.WRBTR ELSE -E.WRBTR END) ELSE 0 END) AS RAW_PO2025 FROM SAPABAP1.EKBE E JOIN SAPABAP1.EKKO K ON K.MANDT = E.MANDT AND K.EBELN = E.EBELN JOIN SAPABAP1.RBKP H ON H.MANDT = E.MANDT AND H.GJAHR = E.GJAHR AND H.BELNR = E.BELNR WHERE E.MANDT = '300' AND E.VGABE = '2' AND E.GJAHR = '2025' AND H.RBSTAT = '5' AND K.BSTYP = 'F' AND K.BUKRS = H.BUKRS
--     Pilot side (B): only N_ALL and RAW_ALL are meaningful (EKKO in the pilot has no BEDAT column);
--     they must equal SAP's N_PO2025 and RAW_PO2025.

-- S3  Non-PO vendor invoice items (FI): not special G/L, posting key 21/22/31/32, not posted by invoice verification
SELECT COUNT(*) AS N, SUM(CASE V.SHKZG WHEN 'H' THEN V.WRBTR - V.WMWST ELSE -(V.WRBTR - V.WMWST) END) AS RAW_NET FROM (SELECT MANDT, BUKRS, BELNR, GJAHR, UMSKZ, BSCHL, SHKZG, WRBTR, WMWST FROM SAPABAP1.BSIK UNION ALL SELECT MANDT, BUKRS, BELNR, GJAHR, UMSKZ, BSCHL, SHKZG, WRBTR, WMWST FROM SAPABAP1.BSAK) V JOIN SAPABAP1.BKPF B ON B.MANDT = V.MANDT AND B.BUKRS = V.BUKRS AND B.GJAHR = V.GJAHR AND B.BELNR = V.BELNR WHERE V.MANDT = '300' AND V.GJAHR = '2025' AND TRIM(V.UMSKZ) = '' AND V.BSCHL IN ('21','22','31','32') AND TRIM(B.AWTYP) <> 'RMRP'

-- S4  Ordinary vendor payments: ZP/KZ documents, not reversed, payment posting key, not special G/L, cleared
SELECT COUNT(*) AS N, SUM(V.WRBTR) AS RAW_GROSS FROM (SELECT MANDT, BUKRS, BELNR, GJAHR, UMSKZ, AUGBL, BSCHL, WRBTR FROM SAPABAP1.BSIK UNION ALL SELECT MANDT, BUKRS, BELNR, GJAHR, UMSKZ, AUGBL, BSCHL, WRBTR FROM SAPABAP1.BSAK) V JOIN SAPABAP1.BKPF B ON B.MANDT = V.MANDT AND B.BUKRS = V.BUKRS AND B.GJAHR = V.GJAHR AND B.BELNR = V.BELNR JOIN SAPABAP1.TBSL X ON X.MANDT = V.MANDT AND X.BSCHL = V.BSCHL WHERE V.MANDT = '300' AND V.GJAHR = '2025' AND B.BLART IN ('ZP','KZ') AND TRIM(B.STBLG) = '' AND X.XZAHL = 'X' AND TRIM(V.UMSKZ) = '' AND TRIM(V.AUGBL) <> ''
