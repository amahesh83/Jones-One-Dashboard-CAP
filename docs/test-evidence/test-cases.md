# Test-case structure

All numbers below are **synthetic placeholders**. Real expected values are in the oracle schema (`JOD_TESTREF`, `EXP_*` tables) and in the private headline file; never copy them into a test file that is committed.

## How a test reads the oracle

1. Select the oracle rows with the same company, month, currency, basis and selection as the screen or API call.
2. Compare the measure output with the oracle `AMOUNT` (or counts). Document and local bases are compared separately.
3. Tolerance: **exact** (difference 0.00). All values are deterministic: integer arithmetic on stored amounts and half-up or half-even rounding at the currency decimals. A non-zero difference is a defect, not noise.
4. The EKBE reload is done (14 Dec 2026): test Invoiced, Received and supplier classes for equality against the rebuilt tables (`EXP_INVOICED`, `EXP_RECEIVED_EV`, `EXP_SUPPLIER_CLASS`). Timing for older POs whose goods receipt was posted before 2025 is still partial (kind UNKNOWN).

## Test families (apply to every relevant measure)

| ID | Family | Check | Synthetic example |
|---|---|---|---|
| F1 | Oracle equality | App value = oracle value for each company × month × currency × basis | company C1, 2025-03, CUR_A, DOCUMENT: oracle 1,000.00 → app 1,000.00 |
| F2 | Basis separation | DOCUMENT and LOCAL never added across currencies | two currencies in one company: two rows, no combined total |
| F3 | Sign | Returns negative in Committed, Open, Ageing; credit memos negative in Invoiced | return line net 100.00 → committed −100.00 |
| F4 | State selection | Default = ACTIVE + DELETED consumed; HELD, BLOCKED, UNRELEASED only when selected | deleted line net 500.00, received 120.00, invoiced 200.00 → committed 200.00 |
| F5 | Identity: classes | Six supplier classes sum to Invoiced for the same group | 40.00 + 25.00 + 10.00 + 5.00 + 15.00 + 5.00 = 100.00 |
| F6 | Identity: allocation | Allocated shares sum to the line amount exactly | 100.00 over 3 equal shares → 33.33, 33.33, 33.34 (remainder to the largest share; tie by account number) |
| F7 | Identity: chains | Certified = Awaiting + Payable + Retention per chain; breaking chains counted, not summed | 300.00 = 100.00 + 150.00 + 50.00 |
| F8 | Open ≤ committed | Per line: open commitment never exceeds net; never negative before the return sign | net 100.00, invoiced 30.00 → open 70.00 |
| F9 | Closure rules | Deleted, final invoice, no invoice expected → open 0 | final-invoice line net 100.00, invoiced 60.00 → open 0.00 |
| F10 | Delivery-completed rule | Delivery complete → open = max(received − invoiced, 0) | net 100.00, received 80.00, invoiced 50.00 → open 30.00; received 40.00, invoiced 50.00 → 0.00 |
| F11 | Currency decimals | Stored amount × 10^(2 − decimals) | 0-decimal currency: stored 1,234.00 → 123,400; 3-decimal currency: stored 1,234.00 → 123.40 |
| F12 | Local conversion, direct | net × rate × TFACT / FFACT, half-up at local decimals | net 1,000.00, rate 0.09000, TFACT 1, FFACT 1 → 90.00 |
| F13 | Local conversion, indirect | net × TFACT / (−rate × FFACT) | net 1,000.00, rate −10.00000 → 100.00 |
| F14 | Exclusions listed | A line excluded for currency mismatch or missing rate appears in the exclusion list with its reason, not silently | history in another currency → reason "history currency" |
| F15 | Ageing buckets | Day count from PO date to as-of date; boundaries 30/31, 60/61, 90/91 | 30 days → 0–30; 31 days → 31–60; 91 days → 91+; older than 730 days → counted separately |
| F16 | Company scope | A user with company scope A sees only A; super admin sees all; totals never include unassigned companies | scope {C1} → only C1 rows |
| F17 | Fiscal period | Posting date → period by company calendar | posting 2025-03-15, calendar year variant → period 3 |
| F18 | Descriptions | Code kept; text missing → "unavailable", never a guess | code with blank text → code + "unavailable" |

## Edge-case classes (row-level samples, 13)

Stored in `JOD_TESTREF.TR_SAMPLE` (up to three per class). Each sample carries the net, received, invoiced, consumed values and flags, so a test can be written per class from the table. Structure of a sample case:

| Field | Meaning |
|---|---|
| CASE_ | class name |
| BUKRS / EBELN / EBELP | keys (real; stay in the oracle schema) |
| ITEM_STATE, RETURN_ITEM, flags | the inputs the rule reads |
| CCY_DOC, CCY_LOCAL, RATE | currency inputs |
| NET_DOC, NET_LOCAL, REC_*, INV_*, CONS_DOC | expected values |
| EXCL_REASON | blank, or why the line is excluded |

| Class | What it exercises | Expected behaviour |
|---|---|---|
| RETURN_WITH_HISTORY | Return item with receipts or invoices | History sign turned, floored at 0, line counts negative |
| DELETED_WITH_CONSUMPTION | Deleted line with received or invoiced value | Committed = min(max(received, invoiced), net); open 0 |
| FOREIGN_CCY_RECEIVED | Foreign-currency line with receipts | Received local = receipt value at the PO rate, not the receipt-day rate |
| OVER_INVOICED | Invoiced above net | Open floored at 0; committed unchanged |
| DELIVERY_COMPLETE_REC_LT_INV | Delivery complete, received below invoiced | Open 0 |
| GR_REVERSAL | Goods-receipt reversal (SHKZG H) | Reduces received; event counted |
| CREDIT_MEMO_ON_PO | Invoice credit (SHKZG H) on a PO line | Reduces invoiced |
| HISTORY_CURRENCY_EXCLUDED | History in another currency than the PO | Excluded with reason |
| NO_PO_RATE_EXCLUDED | Foreign line without a PO rate | Excluded with reason |
| BHD_THREE_DECIMALS | Three-decimal currency | Amount × 0.1 external, half-up at 3 decimals |
| INDIRECT_RATE | Negative PO rate | Net × TFACT / (−rate × FFACT) |
| FINAL_INVOICE_OPEN_ZERO | Final-invoice flag with net above invoiced | Open 0 |
| BLOCKED_OR_HELD_OR_UNRELEASED | Non-default states | Excluded from default selection, present when selected |

## Not yet testable from this data (see coverage-and-gaps.md)

Paid (separate oracle in PR 119), payment status in Lifecycle, People technical and business classes, PR counts by company, non-calendar fiscal calendars and special periods, descriptions for plant, purchasing organisation and group, document type, item category, material and material group.
