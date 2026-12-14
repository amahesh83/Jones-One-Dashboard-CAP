# SAP cross-check method

Scope and limits: QAS client 300, FY2025 only, display only, SELECT only, aggregate output only. The owner signs in; agents never enter credentials. No business rows, vendor numbers or document numbers are written to git. The WebGUI address and the HANA tooling address are kept out of git.

## Three layers of evidence

| Layer | What it proves | How |
|---|---|---|
| 1. Load fidelity | The pilot copy equals SAP for the base data | Row counts per table vs SAP (`docs/qas-fy2025-source-counts-2026-12-14.md`), plus digests below |
| 2. Native recomputation | A calculation done inside SAP's own database gives the same result as the same calculation on the pilot copy | Same SQL, run in the DB02 SQL editor on the SAP schema and in the HANA console on the pilot schema |
| 3. Standard transaction spot checks | The business view in SAP (what a user sees) agrees with the oracle for chosen rows | WebGUI display transactions (ME23N, ME2N, FBL1N, MIR5), a few documents, aggregates recorded only |

The oracle's transformations (state rules, currency conversion, open commitment, classes) are applied on the pilot copy only. Layers 1 and 2 prove the inputs; the transformation rules are proven by the measure sheets, the re-runnable SQL in `sql/`, and the per-line sample cases (layer 3).

## Digest technique (layer 2)

The WebGUI result grid shows about 7 rows and truncates cells at about 100 characters, so large comparisons cannot be read row by row. Instead the same statement is run on both sides and returns one short row:

| Column | Meaning |
|---|---|
| G | number of groups |
| T | sum of the amount |
| W | sum of (amount × ROW_NUMBER over the group key order) — detects an amount moved between groups, which T alone would miss |
| N | row count |

Templates: `sql/sap-digest-templates.sql`. Both sides must show identical G, T, W, N.

### Results (all matched exactly)

| # | Data set compared | Result |
|---|---|---|
| D1 | PO net value by currency, default selection (category F, ACTIVE, not held or unreleased, FY2025 PO date, returns negative) — per-currency totals read from the SAP result and compared with the oracle ledger | match for the seven currencies visible on the SAP result page; two further currencies exist on the pilot side only because the SAP result list was not scrolled (not a difference) |
| D2 | PO items, company × month × currency, all states: 435 groups | match (G, T, W) |
| D3 | PO history (goods and invoice receipts) for the PO cohort: 1,201 groups, 687,346 rows | match (G, T, W, N) |
| D4 | Down-payment chains base (TDPC21 + TDPC20 + TDPC01, vendor/subcontract, status 1/3/4, FY2025): 152,719 segment rows, 4,658 chains | match (N, chains, net signed, certified) |
| D5 | Payables ageing base (open vendor items for 2025 + items cleared after 2025-12-31): 231 groups, 39,015 items | match (G, T, W, N) |

## DB02 SQL editor recipe (preferred route)

1. Owner is logged in to WebGUI. Open the DB02 SQL editor (transaction `DBACOCKPIT`, SQL editor).
2. Click the "Input Query" tab (click twice with a one-second wait: the first click is often swallowed). Click the input area, select all, type the statement.
3. Click Execute, wait about 6 seconds, read the page text. The result tab shows after execution.
4. Statements: SELECT only, client filter, FY filter, aggregates only, one short row. In full-screen mode the command field is at the top left.

## WebGUI spot checks (layer 3)

Procedure per sample: take the case from the oracle sample table (`TR_SAMPLE`, class list in `sql/90-samples.sql`), open the document in the display transaction, and compare PO currency, item net price per price unit, quantity, receipts and invoices on the PO history tab, status flags (deletion, delivery completed, final invoice).

Performed so far: one PO item (foreign-currency, indirect-rate case): unit net price and currency read in ME23N agree with the oracle line (net = quantity × price per price unit). The PO history tab (receipts, invoices) was **not** opened: open gap G3.

## HANA console notes (for whoever repeats this)

- Use a real F8 key press after setting the editor text; a script-dispatched F8 does not run.
- A long script evaluation times out at about 45 seconds: poll in short waits and read the result in a separate call.
- A modal SQL error needs the Abort or OK click before the console accepts anything else.
- Multi-statement scripts run with F8 (all statements run).
- Statement history keeps the last 50 statements of a console; the original statements of the oracle build were recovered from it.
