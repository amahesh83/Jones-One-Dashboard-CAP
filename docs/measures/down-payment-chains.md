# Down payment chains

Status: **synthetic implementation; source mapping unverified; not reconciled to SAP.**

## Definition

Seven DPC measures are derived per subcontract chain, company and document currency: Certified, Awaiting release, Released, Payable, Retention held, Paid and Still to pay. Certified is also reported as a separate running total from the supplied fiscal-window start through the selected period end. The running total is never added to any of the seven measures. A broken Certified = Awaiting release + Released identity carries an `identity_break` flag and is excluded from aggregate measures; per reference serving behavior its chain row has zero measure values and a diagnostic reason.

## Tooltip

The card explanation is the owner-supplied text copied verbatim from `docs/a44-dpc-design.md`, “Card text”. It is exported as `DPC_CARD_TEXT` and parity-tested byte for byte. The two A52 labels are “Certified this period” and “Certified so far”; the latter retains its fiscal-year-awareness caveat until the reference data gap is closed.

## Source fields

| Field | Source | Use |
|---|---|---|
| `BUKRS`, `DPCNR`, `DPCTP`, `KOART`, `EBELN`, `EBELP`, `LIFNR`, `WAERS` | `/SAPPCE/TDPC01` | Chain scope, identity, PO, vendor and chain currency |
| `DCPNR`, `DPNRB`, `DPCDT`, `DOC_STAT`, `PSTNG_DATE`, `OBJ_KEY` | `/SAPPCE/TDPC20` | Document key, counting status, date and payment-document checks |
| `DPNRS`, `DPCPT`, `SHKZG`, `SP_GL_IND`, `CURRENCY`, `AMT_DOCCUR_NET` | `/SAPPCE/TDPC21` | Segment key, measure type, sign, currency and exact amount |
| `BUKRS`, `CURRENCY`, `POSTING_KEY`, `SP_GL_IND`, `SHKZG`, `AMT_DOCCUR_NET` | Synthetic open FI control rows; SAP mapping unverified | Sum open 39 K/J controls by company and currency |

## Rules

| # | Rule | Reference file and lines |
|---|---|---|
| 1 | Scope is vendor (`KOART=K`) subcontract (`DPCTP=SUBC`) chains; 8-series POs count, blank POs remain and are flagged. | `backend/dpc_rules.py:1-15, 310-338` |
| 2 | Statuses 1, 3 and 4 count with their own posting sign and posting date; status 2 is excluded; reversal pair postings cancel. | `backend/dpc_rules.py:1-15, 380-406`; `tests/test_dpc_rules.py:148-180` |
| 3 | Certified is DPCPT 1; Awaiting release is G/K; Payable is B; Retention held is F/J; Released is Payable + Retention; Paid is D on PA excluding 0100 housekeeping; Still to pay is Payable − Paid. | `backend/dpc_rules.py:1-15, 413-461` |
| 4 | Check Certified = Awaiting release + Released per chain. Preserve an identity break as a flag and no amount. | `backend/dpc_rules.py:267-275, 463-489`; `datastore/dpc_serving.py:629-730` |
| 5 | Compare open FI posting key 39/K to Awaiting release and 39/J to Retention held. Report exact `ledger − control`; an absent control is unavailable, never zero; mismatches do not change ledger amounts. | `backend/dpc_recon.py:1-35, 252-304`; `tests/test_dpc_recon.py:42-118` |

## Sign and currency basis

Amounts are exact decimal strings from `AMT_DOCCUR_NET`, VAT excluded. Credits (`SHKZG=H`) add and debits (`SHKZG=S`) subtract, except Paid is debit minus credit. FI control rows use the same credit-positive sign, and differences are exact ledger amount minus control amount. Groups are document currency, keyed by basis, company and currency; currencies are never added together. Local currency, reporting conversion and real SAP reconciliation are not implemented in this step.

## Parity cases

`parity/down-payment-chains/input/` contains only made-up chain, document, segment and open FI control values. `expected.json` was derived from the reference rule and reconciliation modules. The expected groups include basis, company, currency, exact decimal amounts, FI ledger/control/difference/verdict fields and contributing segment row keys; chain rows retain flags, including identity breaks. Certified running total is separate from period Certified and all other measures.

## Reconciliation test

Certified = Awaiting release + Released is checked per chain. A failed identity is flagged and excluded from aggregate measures. Status 3 and 4 reversal postings net on their own dates. Open 39 K/J rows are signed and summed separately per company/currency; the test covers positive and negative exact differences, absent controls, and preservation of the underlying ledger totals. A group with no selected-period posting is absent, while earlier certifications remain in the running total for groups with selected-period activity. No group can span company or currency.

## Control views (contract, not applied)

The two outside checks the run requires (`dpc_counts`, `dpc_fi`; `load/controls.ts:50-51`, refused when absent in `load/run-now.ts:208-218`) have a documented contract in `docs/test-evidence/sql/dpc-control-views.sql`: `CTL_DPC_COUNTS` (per company: chain, document and segment rows of exactly the loader population — TDPC20 posted in the load year plus the TDPC21/TDPC01 rows of those chains, `load/plan.ts:182-185`) and `CTL_DPC_FI` (open posting-key 39, special G/L K/J totals per company, currency, posting key, indicator and sign). The SQL is contract text that has **not been applied** to any HANA schema and was not run to write it; physical pilot names must be verified in Q1 before it is used. A company with no population rows gets an explicit zero counts row from the client's T001 company universe in `CTL_DPC_COUNTS`, and every counts company likewise needs an explicit FI row (zero row for verified nothing open) — absent is refused and named, never read as zero. The FI source mapping is **unverified and open**: the confirmed open-item table, its open-item filter and its year bound are TODO placeholders in that file and are not invented here. A mismatch between a chain group and the FI totals blocks publication on a non-synthetic load; a synthetic load only shows it.

## Open points

- The source fields and fixed meanings for DPC statuses, K/J indicators, PA and housekeeping references remain unverified against SAP. The FI open-item source mapping and sign/scope match also need owner-run evidence.
- Fiscal-year start is supplied as a window; the reference running total is not yet fiscal-year aware for non-January fiscal years.
- SAP amounts have not been reconciled; the card remains unverified. Missing synthetic controls return `not_available`, not zero.
