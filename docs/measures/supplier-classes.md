# Supplier classes

Status: **synthetic implementation; supplier-key mapping not certified; amounts not reconciled to SAP.**

## Definition

Invoiced grouped into six exclusive supplier classes for each basis (`DOCUMENT` or `LOCAL`), company
and currency. Each input row contributes once, with its signed amount, and the six class totals add
back exactly to Invoiced for that same group. Credits and reversals remain signed. Intercompany is an
exclusive headline class. The reference app currently identifies it by an `IC` supplier-key prefix;
the A53 vendor-characteristic enhancement remains pending verification and is not used by the
reference spend classifier.

## Tooltip

"Invoiced by supplier class. Credits and reversals are included; document and local currencies are
shown separately. Intercompany is exclusive. Unknown suppliers remain unclassified."

## Source fields

| Field | Source | Use |
|---|---|---|
| `supplier_key` | Synthetic canonical invoice row; reference source `app.fact_history.invoice_supplier_key` | Classifies the row; NULL is Unclassified |
| `amount` | Signed Invoiced amount for one invoice row | Added without currency conversion |
| `basis` | Invoiced basis | Keeps document and local amounts separate |
| `company_code` | Invoiced row | Keeps companies separate |
| `currency` | Currency for the selected basis | Keeps currencies separate |
| `row_key` | Synthetic invoice row key | Retains contributing rows for parity and drill-through |

## Rules

| # | Rule | Reference file and lines |
|---|---|---|
| 1 | After trim, uppercase and leading-zero normalization: `IC` prefix is Intercompany; four digits are Internal employee; prefixes 1, 8, and 5/6 are Creditor, Subcontractor, and Provisional other. Other keys are Unclassified. | `backend/vendor_classification.py:64-91`; `tests/test_vendor_classification.py` |
| 2 | A missing supplier key is Unclassified. A53 characteristic states are not spend classifications while mapping verification is pending; the hook returns no intercompany keys. | `backend/vendor_characteristic.py:15-19,280-287`; `tests/test_vendor_characteristic.py:test_the_characteristic_never_moves_the_spend_bucket` |
| 3 | Intercompany is exclusive; every row belongs to exactly one of the six buckets. | `backend/vendor_classification.py:41-49,93-135`; `tests/test_supplier_spend.py:417-478` |
| 4 | The six buckets add exactly to the signed Invoiced parent for each basis/company/currency. A mismatch refuses the result. | `backend/supplier_spend.py:275-334`; `tests/test_supplier_spend.py:417-538,552-568` |
| 5 | No total crosses basis, company or currency; no rows means no groups. | `backend/supplier_spend.py:275-334`; `tests/test_supplier_spend.py:413-416,532-537` |

## Sign and currency basis

Amounts are exact signed decimal text. The calculation adds at the precision present in each group;
it does not convert or round currencies. `DOCUMENT` and `LOCAL` are independent group keys, as are
company code and currency. Negative amounts from credits or reversals reduce only their own class.

## Group currency EUR

With `currency_view` `EUR`, `supplierSpend` groups the stored EUR amounts of the Invoiced lines (decisions 37 and 38,
`group-currency.md`) by the same six classes, at the administrator's rate type. A class with no lines is zero; a
class whose lines have no rate has no amount, and a company with any such line is `incomplete` or `none`, never a
total. Company and document currency figures are unchanged.

## Parity cases

`parity/supplier-classes/input/spend.csv` translates the reference `FOLD_FIXTURE` in
`tests/test_supplier_spend.py`. `expected.json` was calculated from the reference `groups()` fold and
`classify_supplier()` rules. It includes each class, an unmatched supplier, a NULL supplier key,
signed credit, a second basis, a second currency, and contributing row keys. The test names are
listed in the parity README.

## Reconciliation test

For every group, sum all six exact bucket amounts and compare with that group's Invoiced total.
Tests compare all bucket amounts and row keys to the reference expected result. Empty buckets remain
visible as exact zero with no row keys; absent groups are omitted. Unknown keys and NULL keys are kept
in Unclassified, including a net-zero class whose contributing rows remain available.

## Open points

- A53 vendor-characteristic field mapping is pending verification in the reference app. Until that
  evidence and rule change land, the spend classifier uses only the `IC` prefix for intercompany;
  the synthetic characteristic reader is deliberately not guessed into this measure.
- Supplier-key source mapping and amounts require field evidence and SAP reconciliation before
  certification.
