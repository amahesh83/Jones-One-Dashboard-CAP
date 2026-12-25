# Committed

Status: **synthetic implementation; source mapping is partially owner-confirmed; not reconciled to SAP.**

## Definition

Committed is the signed value of selected purchase order and scheduling agreement lines, grouped by document or company local currency, company code, currency, and category. The period uses the PO document date and includes both boundary dates. Returns reduce the total. Deleted lines use only the consumed value recorded before deletion. A deleted line with no consumption contributes zero.

## Tooltip

"Committed value for the selected PO document dates. Returns are deducted; deleted lines show only value already consumed. Document and company local currencies are separate."

## Source fields

| Field | Source | Use |
|---|---|---|
| `company_code`, `document_key`, `line_key` | Canonical PO ledger | Scope and contributing row identity |
| `document_date` | PO document header date (`EKKO-BEDAT`) | Inclusive period filter |
| `document_category`, `item_state` | PO ledger category and line state (`EKKO-BSTYP`, `EKPO-LOEKZ`, release/hold controls) | Settings select PO or scheduling agreements and active, blocked, or unreleased lines; contracts, RFQs, and held lines stay out |
| `return_item` | PO line return flag (`EKPO-RETPO`) | `Y` negates both currency values |
| `net_document`, `currency_document`, `net_local`, `currency_local` | PO line value and its document/local currency | Values when not deleted; kept separately |
| `consumed_document`, `consumed_local` | PO history-derived consumed value | Required only for deleted lines; replaces the full net value |

## Rules

| # | Rule | Reference |
|---|---|---|
| C1 | The period filters on PO document date, inclusively. | `datastore/committed.py:296-329`; `tests/test_committed.py:63-70` |
| C2 | Returns are signed negative; stored amounts remain unsigned. | `datastore/committed.py:296-329`; `tests/test_committed.py:63-65` |
| C3 | A deleted line contributes consumed history only, including a zero when no history exists. | `datastore/committed.py:333-346`; `tests/test_committed.py:67-72` |
| C4 | Default category and state inclusion come from reference Settings: PO and ACTIVE. Scheduling agreements, BLOCKED, and UNRELEASED are selectable; contracts, RFQs, HELD, and DELETED are not selectable. | `config/committed-settings.json`; `datastore/committed.py:135-151`; `tests/test_committed.py:51-62,73-82` |
| C5 | Validate the complete ledger and its count/value controls before applying company, category, date, or state filters. Do not truncate totals. | `datastore/committed.py:230-231,296-329`; `tests/test_committed.py:131-143` |
| C6 | Unknown `LOEKZ` values stop source publication; never map an unknown value to a zero or a known state. | `backend/po_line_publish.py`; `tests/test_po_line_publish.py:161-164` |
| C7 | Input values must already match declared currency precision. The upstream PO publisher uses half-up for calculated values; Committed sums its validated document and local amounts without currency conversion or cross-currency totals. | `datastore/imports.py:external_amount`; `backend/po_line_publish.py:112-128`; `datastore/committed.py:275-293` |

## Sign and currency basis

Amounts are unsigned in the source ledger. `return_item=Y` negates each basis after selecting the line value. DOCUMENT and LOCAL groups remain separate and carry their own currency. These two views convert nothing and add no total across currencies; group currency EUR is below. Values are exact decimal text and are not rounded again by this measure; upstream calculated PO values use half-up at their declared currency precision.

## Group currency EUR

- Each line is converted at the rate of its order date (`EKKO-BEDAT`), for each rate type, when the line is built. A
  company with books in EUR keeps its books amount; for the others the document currency amount is converted.
- The month and date filters keep the order date, so EUR moves no line.
- `summary` with `currency_view` `EUR` gives one figure for each company and one over the chosen companies, with what
  was not converted. `LinesEur` and its export hold the lines at the administrator's rate type.
- A line without a rate has no EUR amount and is counted. A failed EUR check holds back EUR for that rate type only.
- A load without rates gives no EUR figure.

## By month

`monthly` splits the card by the calendar month of the order date and adds each month over the chosen companies, one
sum for each currency. It counts the same rows as the card, so the months of a company add up to it.

`summary` carries `currency_totals`: one sum for each basis and currency over the chosen companies, so the months of
`month_totals` add up to it. Currencies and bases are never added together. In EUR it holds the one EUR figure.

## Parity cases

`parity/committed/input/ledger.csv` and `controls.json` use the reference canonical PO-line v1 synthetic ledger and controls. `expected.json` uses the reference committed golden totals with contributing `[document_key, line_key]` pairs. It covers returns, deleted values with and without history, settings exclusions, a second company and currency pair, and separate DOCUMENT/LOCAL groups. Unknown `LOEKZ` refusal is also asserted against the reference `test_po_line_publish` rule.

## Reconciliation test

Validate line count and unsigned stored net value by DOCUMENT/LOCAL, company, and currency across the complete source ledger before calculating measure totals. Refuse a mismatch, duplicate line, undeclared currency, invalid classification, or unknown deletion indicator. No SAP reconciliation has been run.

## Open points

- Finance must confirm committed category and included-state defaults before business certification.
- Verify field mappings and reconcile against an owner-run bounded SAP result before enabling real data; the source publisher's LOEKZ mapping includes owner-confirmed meanings, and unexpected values remain a hard refusal.
