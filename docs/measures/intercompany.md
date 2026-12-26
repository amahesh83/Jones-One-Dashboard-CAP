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
arm's length. SAP holds no sales orders or billing documents between group companies for the loaded
year, so the seller's side comes from accounting documents, and the page says so.

## Tooltip

"Intercompany: invoices and credit notes between group companies by posting date, in the buyer's and
the seller's books. Bought and Sold mean goods and services; dividends, loans, migration entries and other
bookings are shown apart. Currencies are never added. Confirmed and to-be-confirmed companies are never added.
Paid is as in the Paid report: SAP payment documents, and netting looks the same."

## Source fields

"New" fields are not copied by planner 4. They are optional in the calculation: a load without them
shows **"Not copied in this load"**, never "empty in SAP".

| Field | Source | Use |
|---|---|---|
| Keys, `LIFNR` or `KUNNR`, `BSCHL`, `SHKZG`, `UMSKZ`, `WAERS`, `WRBTR`, `DMBTR`, `EBELN`, `AUGDT`, `AUGBL`, `REBZG` | BSIK/BSAK, BSID/BSAD | Lines of both books and payments |
| `BLART`, `BUDAT`, `AWTYP`, `STBLG` | BKPF | Route, month, reversal link |
| `WAERS`; `CURRDEC` | T001; TCURX | Company currency, decimal places |
| `SAKTO` | EKKN | "Account on the order" for a chain |
| New: `XBLNR`, `BVORG`, `BKTXT`, `BLDAT`, `TCODE` | BKPF | Partner document, texts |
| New: `KOART`, `HKONT`, `KTOSL`, `VBUND` | BSEG (`KOART`, amounts already copied) | Account, VAT, trading partner on a line |
| New: `VBUND` | LFA1, KNA1 | Trading partner |
| New: `KTOKK` | LFA1 | Supplier account group |
| New: `KTOKD`, `LIFNR` | KNA1 | Customer account group, linked supplier |
| New: `RCOMP`, `LAND1`, `KTOPL` | T001 | Company number, country, chart |
| New: `ATNAM`, `ATWRT` | CABN, AUSP (supplier class 010) | `Z_INTERNAL_VENDOR` |
| New: `TXT50` | SKAT (`SPRAS` E) | Account name |

Master data shows today's values, not those of the loaded year.

## Who is a group company

One record for each supplier or customer number. Evidence, in order:

| # | Evidence | Names the company | State |
|---|---|---|---|
| R1 | Number is `IC` + an existing company code | Yes | Confirmed |
| R2 | `VBUND` equals the `RCOMP` of exactly one company, **and** a second sign (below) | Yes | Confirmed |
| R3 | Finance list entry marked confirmed | Yes | Confirmed |
| R4 | The same `VBUND` without a second sign | Yes, as a suggestion | To be confirmed |
| R5 | `Z_INTERNAL_VENDOR = 'Y'`, an account group on the admin's list, or an `IC` number whose code is no company of the load | No | To be confirmed, unless R1 to R3 name it |
| R6 | Finance list entry not yet confirmed | Yes, as a suggestion | To be confirmed |

| Side | Second sign for R2 |
|---|---|
| Supplier | `Z_INTERNAL_VENDOR = 'Y'`, or the supplier account group (`LFA1-KTOKK`) is on the list |
| Customer | The customer account group (`KNA1-KTOKD`) is on the list, or the linked supplier (`KNA1-LIFNR`) is confirmed for the same company |

- A trading partner alone is never proof: it also sits on some outside customers and suppliers.
  Customers have no internal flag.
- The `IC` number, the trading partner, the flag and the account group are **signs** an admin can switch on
  or off. The account groups that count are two admin lists, one for suppliers and one for customers. Neither
  is written in the program, and no group counts until it is entered. Every supplier and customer shows the
  signs it was matched by.
- An `IC` number whose code is no company of the load is still intercompany: "Group company, not
  identified", with no pair. It is listed with the count and amount of its lines (Finance confirms later).
- Two different companies in any evidence, the line `VBUND` included, is a conflict: to be confirmed, no
  pair, every value shown.
- A line `VBUND` alone never makes a number a group company.
- A flag or account group without a company is "Group company, not identified": no pair.
- The **Finance list** above is the **group partner list**, an app table an admin replaces on Admin Settings
  with a CSV file: side, number, company, state and, if wanted, a note. State is PROPOSED, CONFIRMED or
  OUTSIDE. The numbers are never written in the program or in the repository.
- A listed number is a group company even when the list names no company, or one the load does not know:
  "Group company, not identified", no pair. An unknown company code is also listed as a point. A list that
  says CONFIRMED and names no company is confirmed as a group company.
- **OUTSIDE** says the number is no group company. It wins over a trading partner alone: the number leaves
  every figure, and the count and amount of its invoices and credit notes are told, in company currency.
  Payments and special G/L items are not counted. Against an `IC` number, the internal flag or a listed
  account group it is a conflict: the number stays, to be confirmed.
- The list is read when the report is built, inside the load run. A published report is not rebuilt, so
  upload the list before the load; the screen says when the list has changed since.
- A flag value other than `Y` is listed as a point and not interpreted.
- A missing flag never removes a company that another rule found. A supplier named by its `IC` number or
  trading partner with no `Y` is listed as a point for Finance.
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
- Every line of these figures has one nature (below), so each figure is split by nature, and the natures
  add up to the figure in amount and in number of lines. **The headlines Bought and Sold mean goods and
  services only.**
- **Paid is the Paid measure, not a second rule**: the same lines, signs, months and reversals (a KA
  reversal of a KZ payment included), so the two reports cannot disagree. The specification first
  described its own rule; Finance confirms this choice later.
- The report is built only when the Paid figure of the same load passed its check. A refused Paid build
  leaves its lines stored, so the lines alone are not enough.
- The group currency amount of a line is its document currency amount for every company (rule 2 of
  [group-currency.md](group-currency.md)), at the translation date, so that both sides of a pair start from the
  same amount. A company with books in EUR can therefore show a slightly different EUR amount here than in
  Invoiced, for an invoice in another currency. The amounts are worked out when the load is built, with the
  rates used, the lines without a rate and the checks E1 to E5.
- Asked for in EUR, every figure gets a EUR amount beside the document or company currency one, which stays.
  A pair row keeps its document currency, so that a result is read against the amounts that decided it; the
  totals run over every currency. A figure with a line without a rate is incomplete and tells what was left
  out; a difference in EUR is shown only when both sides are complete. The amounts taken out by the group
  partner list are in EUR too, from their document amounts, with the same checks E1 and E4; one without a rate
  makes that amount incomplete, not the report's figures.
- For its group currency amount a paid line is dated by its payment document. When that document is not in
  the load, the line has no date and says so; it has no EUR amount unless it is already in EUR, and it is
  counted with the lines without a rate.
- "Paid on account, not yet cleared" is shown as its own line in the detail and is never added to Paid.
- Special G/L lines are shown in the detail and added to nothing.
- A line without its header is left out and counted.
- Each line keeps its amount in document and in company currency, so that a group currency amount can be
  added per line later.

## Booking route

From `AWTYP`, then `BLART`: `DIDPC` subcontract chain; `RMRP` purchase order invoice; `CATS`
timesheet labour; `COBK` cost reposting; `BKPF` with type KR, KG, KA, DR, DG or DA direct invoice
without an order; everything else journal. A document whose type is on the migration list (below) has the
route "Migration", before any other rule.

## Nature of a line

| Nature | Meaning | In the headline |
|---|---|---|
| Goods and services | Works, materials, labour, rent, recharges and other running costs or income | Yes |
| Migration entry | An open item carried over from another system, not trade of the year | No |
| Dividend | Profit paid to an owner | No |
| Loan | Money lent or paid back, not the interest | No |
| Other | Known, but none of the above. Interest and moves between bank accounts (PROPOSED) | No |
| Not known | No nature could be given; the reason is always shown | No, shown beside it |

The **account list** is an app table, changed without code: chart of accounts, account, nature (or
"clearing"), direction for dividends and loans, state (proposed or confirmed), who and when. Finance
confirms each account. No account number is written in the program or in Git. A change takes effect at
the next build, and the report names the list version it used. A report already published on a load is
not rebuilt (the rebuild rule), so it then acts at the next load, and the screen says "the account list has
changed since this report was built". The list is uploaded before the first build.

An administrator replaces the whole list with a CSV file whose first line is
`chart,account,nature,direction,state`: nature `GOODS_SERVICES`, `DIVIDEND`, `LOAN`, `OTHER` or `CLEARING`;
direction `PAYABLE` or `RECEIVABLE` for a dividend or a loan and empty otherwise; state `PROPOSED` or
`CONFIRMED`. A file with one wrong line changes nothing.

The first row that fits gives a line its nature. Rows N2 to N4 read a document whose accounts could be
worked out (see below: one party, no special G/L line, net plus VAT equal to its lines). Several lines of one
supplier or customer number (payable, awaiting release, retention) are one party; "several parties" means two
different numbers. One amount is never split: a partner line among several shows its account only when the
document has one.

| # | Case | Nature |
|---|---|---|
| N0 | The document type (`BLART`) is on the migration list | Migration entry, whatever the accounts say |
| N1 | Reversal of a document that is in the load (`STBLG`; the earlier of the two is the reversed one) | That of the reversed document |
| N2 | All other lines of the document without VAT are on the list, with one nature | That nature; VAT follows it |
| N3 | They have different natures | Not known: "Several natures in one document" |
| N4 | Some of these accounts are not on the list | Not known: "Account not on the list" |
| N5 | Subcontract chain, purchase order invoice, timesheet labour or cost reposting with no usable account: none on the document, or only clearing accounts | Goods and services, "from the booking route" (PROPOSED) |
| N6 | Everything else: several parties in one document, account could not be worked out, field not copied in this load | Not known, with that reason |

- **Order routes** (PROPOSED; in place of N4 and N6): for a subcontract chain, purchase order invoice,
  timesheet labour or cost reposting of one party, an account listed as dividend, loan or other still decides,
  and two different natures are still "Several natures". In every other case the nature is goods and services,
  "from the booking route": also with several lines of the party, a special G/L line or an account not on the
  list. That account is still listed as a point.
- A clearing account says nothing by itself: beside an account with a nature, that nature holds.
- An account listed as dividend or loan always beats the booking route.
- The account decides, never the text.
- A nature from a proposed account says "proposed" beside it.
- One amount is never split over natures.
- A payment takes the nature of the invoices it cleared (`AUGBL`, or `REBZG` for a part payment). Several
  natures, or none cleared, is "Not known".
- On a load without the new fields only the booking route can give a nature; direct invoices and journals
  are "Not known: account not copied in this load".
- A dividend or a loan is not a tax category, and "not a purchase" does not mean not relevant for tax. The
  page says that Invoiced may include dividends and loans booked as supplier invoices.

## Migration entries

The **migration list** is the admin setting `intercompany.migration_document_types`, starting value `ZZ`,
not written into the calculation. Each value is exactly two letters or digits; an empty list treats nothing
as migration. A change is recorded in the audit, takes effect at the next build, and the report names the
list version it used.

- The document type alone decides: no test of the posting or entry date, and no guessing about other
  entries. A reversal of a migration entry is one too, also when its own type is not on the list.
- Shown apart, never lost: part of "all booked" in amount and count, never of Bought, Sold, the difference,
  "Largest flows", "No order" or "Not settled".
- No partner document is looked for: they are left out of every matching rule ("Migration entry, not
  matched"), since an equal reference or amount can be chance here.

The list is the admin setting `intercompany.migration_document_types` (`ZZ` to start with; each value two letters or
digits; it may be empty). A change is audited and acts at the next build. The report keeps the version of the list it
used and says when the setting has changed since. Payables Ageing keeps its own fixed list.

On the Intercompany screen:

- Migration entries are named as open items carried over from another system, not trade of the year, that stay in
  Invoiced; here they are shown apart and never compared.
- A changed list says: "The list of migration document types has changed since this report was built. The change shows
  after the next load."
- An unchanged list says so, and an empty list says nothing is a migration entry. A report built before the list
  version was recorded, or an answer without the field, says the list is not available rather than guessing.

## Pair

Seller, buyer, document currency and state. Only **goods and services** are compared: Bought in the
buyer's books with Sold in the seller's books. Difference = Bought - Sold. Sizes are taken without their
sign, so a net credit of 50,000 is as large as a net invoice of 50,000. First matching row wins
(thresholds PROPOSED):

| Result | Rule |
|---|---|
| Cannot compare | The other company has no posting in this load, or one side's only lines for this pair, currency and state are migration entries. The reason is shown; a side is never shown as zero |
| Small | On each side, goods and services and not known amounts, each without its sign, are together below 1,000. A side with no line counts as below 1,000 |
| Not settled | The not known amounts of both sides, each without its sign, are together more than "Agrees" allows: they could explain the difference or hide one |
| Buyer only / Seller only | The other book has no goods and services line for this pair, currency and state |
| Agrees | The difference, without its sign, is at most 100, or at most 0.1% of the larger side without its sign |
| Differs | Above that |

- Every pair row says when the other state holds an amount for the same pair and currency.
- A number in conflict has no company, so its amounts sit under "not identified", to be confirmed, with no
  pair. Finance confirms both later.
- "Paid" in a pair row is every payment of the pair; its split by nature is in the figure.
- Migration entries of a pair stand in their own block with amount and count.
- **Dividends, loans and other** amounts are never part of the comparison and never "Differs". They stand in
  their own block, "Booked as invoices, but not purchases", with the direction of a dividend or loan from
  the account list: "No comparison in version 1", or "Cannot compare" when the other book is not loaded. A
  pair that holds nothing else has no comparison row.
  The report still lists such a pair, marked "not compared", with its payments, and its lines open like any
  other. The same holds for a pair with only payments or held back lines. None of these has a stored pair row.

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

Each is a question for Finance or tax, never an error: company not confirmed; trading partner without a
second sign; confirmed company that the Invoiced class misses (supplier number without `IC`); trading
partner conflict; flag not set on a supplier that its number or trading partner names; flag value other
than `Y`; `IC` number with no company (with count and amount); books differ or one side only (one for each such pair row); no partner
document; linked documents in different months, or with different natures; no order (goods and services or
not known; 100,000 or more and a multiple of 50,000 first, PROPOSED); booked as an invoice but not a
purchase; nature not known, by reason; account not confirmed (one for each account that gave a nature); reference or text says dividend, div, loan or
interest while the nature is goods and services or not known (shown as "Text says ..."); migration entries,
by company, partner and currency; chain without an order; own supplier or customer; taken out by the group
partner list (with count and amount); the list says outside but another sign says group company.

A person is counted the points of the lines in the books they hold. A point about a partner or an account
belongs to no line, so it is counted only for a person who holds every company of the report.

## Sign and currency basis

Exact decimal strings. Decimal places come from TCURX, as for the other measures. Each figure exists
in document currency and in company currency; company-currency totals are shown for one company
currency at a time. No conversion, no total across currencies.

## Export

The overview's pair table can be taken as CSV or Excel, from the same answer the screen gets: the same companies,
version and currency, and a book the person does not hold is empty. Each company's country (`T001-LAND1`) is added
where the load holds it. In group EUR an amount that is not complete is empty and the row names it under
`incomplete`. The file's notes say what the group partner list left out. The export is audited before it is sent.
There is no country table, on screen or as a file.

## Parity cases

`parity/intercompany/`: synthetic companies, numbers, accounts, account groups and documents. It covers
each evidence row, the second signs of both sides, the conflicts, both states, signs, the natures, the ways
to "Not known" that need neither a reversal nor a payment of mixed natures, a pair that agrees, one that is
not settled and one of net credits, a reversal in a later month, a 3-decimal currency, the account cases,
the link rules and a company with no posting.

## Reconciliation test

On a load with the new fields, read only, results kept outside Git: lines and amounts by company and
currency equal an independent SQL sum; for each pair, Bought minus Sold equals the unmatched and
differing documents; counts of each kind of evidence, conflict, nature, reason, link rule and field fill
are recorded.

## Open points

- Which ordinary numbers are group companies, and which company each is (Finance). Until then the signs
  above are a starter rule.
- Which account groups mark a group company (Finance).
- Some suppliers and customers have a trading partner and no other sign: are they group companies
  (Finance; default to be confirmed).
- Tolerance for "Agrees" (Finance; default 0.1% or 100 in document currency).
- The nature of each account, and where interest belongs (Finance, tax).
- Are the migration entries still valid items, and has the partner booked them (Finance).
- Should migration entries also leave Invoiced, Fiscal Periods, Incomplete Origin and Payables Ageing
  (Finance, then the owner; default they stay there, and only this report shows them apart).
- Account to local file category (tax; default "To be set by tax").
- Should dividends and loans booked as supplier invoices also leave Invoiced, Paid and the supplier
  classes (Group Finance, then the owner; default they stay and are shown apart).
- Residual items posted by payment or clearing documents with keys 21 to 32 count in Bought. Check
  them on real data.
- May a person who holds one company see the partner's side (owner; default no).
- "Largest flows" is not shown yet: pairs are in document currency and cannot be ranked across currencies. EUR
  for each pair would be added up from the EUR amounts stored on each line, so it needs no new stored column.
