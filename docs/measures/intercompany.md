# Intercompany

Status: **synthetic implementation; SAP source mapping partly sampled, not certified; not reconciled
to SAP.** The reference app has no intercompany report, so the parity case is this app's own.

Items marked **PROPOSED** are working defaults that Finance or tax has not confirmed. The owner asked
for the report, the `Z_INTERNAL_VENDOR` flag, the trading partner, the G/L account and the document
references (24 December 2026).

## Definition

What group companies bought from, sold to and paid each other in the loaded year, whether both books
agree, and the documents behind every figure. It is trading volume, not cost to the group: the total
counts again at each step when one company buys and sells on. It never says whether a price is at
arm's length.

## Tooltip

"Intercompany: invoices and credit notes between group companies by posting date, in the buyer's and
the seller's books. Currencies are never added. Confirmed and to-be-confirmed companies are never
added. Paid is as in the Paid report: SAP payment documents, and netting looks the same."

## Source fields

"New" fields are not copied by planner 4. They are optional in the calculation: a load without them
shows **"Not copied in this load"**, never "empty in SAP".

| Field | Source | Use |
|---|---|---|
| Keys, `LIFNR` or `KUNNR`, `BSCHL`, `SHKZG`, `UMSKZ`, `WAERS`, `WRBTR`, `DMBTR`, `EBELN`, `AUGDT`, `AUGBL` | BSIK/BSAK, BSID/BSAD | Lines of both books and payments |
| `BLART`, `BUDAT`, `AWTYP`, `STBLG` | BKPF | Route, month, reversal link |
| `WAERS`; `CURRDEC` | T001; TCURX | Company currency, decimal places |
| `SAKTO` | EKKN | "Account on the order" for a chain |
| New: `XBLNR`, `BVORG`, `BKTXT`, `BLDAT`, `TCODE` | BKPF | Partner document, texts |
| New: `KOART`, `HKONT`, `KTOSL`, `VBUND` | BSEG (`KOART`, amounts already copied) | Account, VAT, trading partner on a line |
| New: `VBUND` | LFA1, KNA1 | Trading partner |
| New: `RCOMP`, `LAND1`, `KTOPL` | T001 | Company number, country, chart |
| New: `ATNAM`, `ATWRT` | CABN, AUSP (supplier class 010) | `Z_INTERNAL_VENDOR` |
| New: `TXT50` | SKAT (`SPRAS` E) | Account name |

Master data shows today's values, not those of the loaded year.

## Who is a group company

One record for each supplier or customer number. Evidence, in order:

| # | Evidence | Names the company | State |
|---|---|---|---|
| R1 | Number is `IC` + an existing company code | Yes | Confirmed |
| R2 | `VBUND` of the supplier or customer equals `RCOMP` of exactly one company | Yes | Confirmed |
| R3 | Finance list entry marked confirmed | Yes | Confirmed |
| R4 | `Z_INTERNAL_VENDOR = 'Y'` | No | To be confirmed, unless R1 to R3 name it |
| R5 | Finance list entry not yet confirmed | Yes, as a suggestion | To be confirmed |

- Two different companies in any evidence, the line `VBUND` included, is a conflict: to be confirmed,
  no pair, every value shown.
- Flag `N`, or both `Y` and `N`, against R1 or R2 is a conflict too. The company is kept.
- A line `VBUND` alone never makes a number a group company.
- A flag without a company is "Group company, not identified": no pair.
- A flag value other than `Y` or `N` is listed as a point and not interpreted.
- An `IC` number whose code is no company of the load is counted in no figure. It is listed as a point
  with the count and amount of its lines, so nothing disappears silently (Finance confirms later).
- Flag states are kept apart: table not in the load ("Not copied in this load"), characteristic not
  found (unavailable), and found with no value for a supplier.
- **Confirmed and to be confirmed are never added.** Every total exists once for each state.
- A company that is its own supplier or customer is left out of all pairs and listed.
- The `Intercompany` supplier class of Invoiced reads only the `IC` prefix and does not change.

## Figures

| Figure | Lines | Sign |
|---|---|---|
| Bought | BSIK/BSAK, posting keys 21, 22, 31, 32, `UMSKZ` blank, group supplier | Credit plus, debit minus |
| Sold | BSID/BSAD, posting keys 01, 02, 11, 12, `UMSKZ` blank, group customer | Debit plus, credit minus |
| Paid by the buyer | The vendor payments of [`paid.md`](paid.md) on a group supplier's lines | As Paid |
| Paid on account, not yet cleared | Payment lines of a group supplier that Paid leaves out because they have no clearing document and no invoice reference | Debit plus, credit minus |

- Bought and Sold take month and year from the posting date. A reversal counts on its own date, with its
  own sign.
- **Paid is the Paid measure, not a second rule**: the same lines, signs, months and reversals (a KA
  reversal of a KZ payment included), so the two reports cannot disagree. The specification first
  described its own rule; Finance confirms this choice later.
- "Paid on account, not yet cleared" is shown as its own line in the detail and is never added to Paid.
- Special G/L lines are shown in the detail and added to nothing.
- A line without its header is left out and counted.

## Booking route

From `AWTYP`, then `BLART`: `DIDPC` subcontract chain; `RMRP` purchase order invoice; `CATS`
timesheet labour; `COBK` cost reposting; `BKPF` with type KR, KG, KA, DR, DG or DA direct invoice
without an order; everything else journal.

## Pair

Seller, buyer, document currency and state. Bought in the buyer's books is compared with Sold in the
seller's books. Difference = Bought - Sold. Every size below is taken without its sign, so a net credit of
50,000 is as large as a net invoice of 50,000. First matching row wins (thresholds PROPOSED):

| Result | Rule |
|---|---|
| Cannot compare | The other company has no posting in this load. Its side stays empty, never zero |
| Small | Each side is below 1,000 without its sign. A side with no line counts as below 1,000 |
| Buyer only / Seller only | The other book has no line for this pair, currency and state |
| Agrees | The difference, without its sign, is at most 100, or at most 0.1% of the larger side without its sign |
| Differs | Above that |

A one-sided row says so when the other book has an amount in the other state. A number in conflict has no
company, so its amounts sit under "not identified", to be confirmed, with no pair. Finance confirms both
later.

## G/L account and net amount

| Case | Shown |
|---|---|
| Subcontract chain, buyer side | "Account on the order" from `EKKN-SAKTO` of the line's order, all listed, amount not split |
| Several supplier or customer lines in the document | "Several parties in one document", no split |
| One partner line, no special G/L line | Every other line with its account. `KTOSL` `VST` or `MWS` is VAT (confirm the list on the data); the rest is net |
| The same, but net plus VAT differs from the partner line in either currency, or there is a special G/L line | "Account could not be worked out" |

Timesheet and cost posting accounts are clearing accounts, so the route is the label. **The accounts
of a figure and these groups always equal the figure.** No tax category is named: until tax maps an
account, it is "To be set by tax".

## Partner document

Buyer lines are Bought, seller lines are Sold. Each line is used once. Rules run in order.

| # | Rule | Label |
|---|---|---|
| L1 | Same `BVORG`, not blank, in both companies of the pair | Linked by SAP cross-company number |
| L2 | Buyer's `XBLNR`, trimmed, is exactly 10 digits and is a document number of the seller for this buyer, same year and currency | Linked by reference |
| L3 | Same pair, currency and exact amount, posting dates at most 90 days apart, exactly one candidate on each side | Possible match, same amount |
| L4 | More than one candidate under L3 | Several possible matches |
| L5 | Nothing | No partner document found |

L1 and L2 link whole documents and link even when their totals differ. The difference between the totals is
shown only when both documents are in the same currency. L1 can link two currencies: then both totals are
shown, each in its own currency, no difference is worked out, and each document stays in the pair of its
own currency. References are never repaired. No result depends on the order of the input rows.

## Points to check

Each is a question for Finance or tax, never an error: company not confirmed; confirmed company that
the Invoiced class misses (supplier number without `IC`); books differ or one side only; no partner
document; linked documents in different months; no order (100,000 or more and a multiple of 50,000
first, PROPOSED); reference or text says dividend, div, loan or interest (shown as "Text says ...");
chain without an order; own supplier or customer; trading partner conflict; unknown flag value; `IC`
number with no company (with count and amount).

## Sign and currency basis

Exact decimal strings. Decimal places come from TCURX, as for the other measures. Each figure exists
in document currency and in company currency; company-currency totals are shown for one company
currency at a time. No conversion, no total across currencies.

## Parity cases

`parity/intercompany/`: synthetic companies, numbers and documents. It covers each evidence rule, the
conflicts (number against trading partner, flag `N` or both `Y` and `N`, another company on a line), both
states, signs, a pair that agrees, a pair of net credits, a reversal in a later month, a 3-decimal currency,
the account cases, the link rules and a company with no posting.

## Reconciliation test

On a load with the new fields, read only, results kept outside Git: lines and amounts by company and
currency equal an independent SQL sum; for each pair, Bought minus Sold equals the unmatched and
differing documents; counts of each kind of evidence, conflict, link rule and field fill are recorded.

## Open points

- Which ordinary numbers are group companies (Finance). Until then: to be confirmed.
- Is a trading partner always enough (Finance; default yes).
- Tolerance for "Agrees" (Finance; default 0.1% or 100 in document currency).
- Account to local file category (tax; default "To be set by tax").
- Are movements that are not trade, such as dividends or loans, booked as supplier invoices, and should they
  leave Invoiced (Group Finance; shown, flagged by their text).
- Residual items posted by payment or clearing documents with keys 21 to 32 count in Bought. Check
  them on real data.
- May a person who holds one company see the partner's side (owner; default no).
