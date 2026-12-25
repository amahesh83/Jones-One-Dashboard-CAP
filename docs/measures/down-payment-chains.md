# Down payment chains — FY2025 activity

Status: **synthetic implementation; source mapping unverified; not reconciled to SAP.**

## Meaning

This report is **FY2025 DPC activity**, the window 1 January to 31 December 2025. Its measures are activity during that window, not balances at 31 December 2025. A closing “Balance at 31 December 2025” report is separate, out of scope here, and unproven: it needs a verified SAP opening balance (and closing evidence) before it can be published. Do not switch this report's meaning to a closing balance.

## Definition

FY2025 DPC activity (1 January to 31 December 2025), not a balance at 31 December 2025 (which would need a verified opening balance): seven DPC measures are derived per subcontract chain, company and document currency: Certified, Awaiting release, Released, Payable, Retention held, Paid and Still to pay. Certified is also reported as a separate running total from the supplied fiscal-window start through the selected period end. The running total is never added to any of the seven measures. A broken Certified = Awaiting release + Released identity carries an `identity_break` flag and is excluded from aggregate measures; per reference serving behavior its chain row has zero measure values and a diagnostic reason.

## Tooltip

The card explanation is exported as `DPC_CARD_TEXT` and parity-tested byte for byte. It states plainly that the report is FY2025 activity (1 January to 31 December 2025), not a balance at 31 December 2025 (which would need a verified opening balance), and that the FI activity control uses posting keys 39 and 29 signed. The two A52 labels are “Certified this period” and “Certified so far”; the latter retains its fiscal-year-awareness caveat until the reference data gap is closed.

## Source fields

| Field | Source | Use |
|---|---|---|
| `BUKRS`, `DPCNR`, `DPCTP`, `KOART`, `EBELN`, `EBELP`, `LIFNR`, `WAERS` | `/SAPPCE/TDPC01` | Chain scope, identity, PO, vendor and chain currency |
| `DCPNR`, `DPNRB`, `DPCDT`, `DOC_STAT`, `PSTNG_DATE`, `OBJ_KEY` | `/SAPPCE/TDPC20` | Document key, counting status, date and payment-document checks |
| `DPNRS`, `DPCPT`, `SHKZG`, `SP_GL_IND`, `CURRENCY`, `AMT_DOCCUR_NET` | `/SAPPCE/TDPC21` | Segment key, measure type, sign, currency and exact **net** amount for all seven dashboard measures and chain rows |
| `AMT_DOCCUR_GROSS` | `/SAPPCE/TDPC21` | **Gross** amount for the separate K/J gross reconciliation bridge only (awaiting release G/K, retention held F/J); never a dashboard measure and never substituted for net |
| `BUKRS`, `CURRENCY`, `POSTING_KEY`, `SP_GL_IND`, `SHKZG`, `AMT_DOCCUR_NET` | FI activity control rows; QAS aggregate evidence on in-scope vendor chains (IE01, FY2025 documents), per-item mapping unverified | Sum signed posting keys 39 and 29, K/J separate, by company and currency. The control's amount is **gross** (signed `BSIK`/`BSAK.WRBTR`), carried in the control relation's existing `AMT_DOCCUR_NET` column |

## Rules

| # | Rule | Reference file and lines |
|---|---|---|
| 1 | Scope is vendor (`KOART=K`) subcontract (`DPCTP=SUBC`) chains; 8-series POs count, blank POs remain and are flagged. | `backend/dpc_rules.py:1-15, 310-338` |
| 2 | Statuses 1, 3 and 4 count with their own posting sign and posting date; status 2 is excluded; reversal pair postings cancel. | `backend/dpc_rules.py:1-15, 380-406`; `tests/test_dpc_rules.py:148-180` |
| 3 | Certified is DPCPT 1; Awaiting release is G/K; Payable is B; Retention held is F/J; Released is Payable + Retention; Paid is D on PA excluding 0100 housekeeping; Still to pay is Payable − Paid. | `backend/dpc_rules.py:1-15, 413-461` |
| 4 | Check Certified = Awaiting release + Released per chain. Preserve an identity break as a flag and no amount. | `backend/dpc_rules.py:267-275, 463-489`; `datastore/dpc_serving.py:629-730` |
| 5 | Compare the signed FI activity total for posting keys 39 and 29 (K to Awaiting release, J to Retention held, separate at the same company and currency) to the ledger. Posting key 29 is the opposite half of the same posting, not a documented reversal. Report exact `ledger − control`; an absent control is unavailable, never zero; mismatches do not change ledger amounts. | `backend/dpc_recon.py:1-35, 252-304`; `tests/test_dpc_recon.py:42-118`; owner decision 2026-12-21 (QAS IE01 FY2025 aggregate evidence) |

## Two bases: net dashboard, gross bridge

The two bases are separate and are never substituted for each other:

- **Dashboard measures and chain rows** come from `AMT_DOCCUR_NET` (**net of VAT**). Certified, Awaiting release, Released, Payable, Retention held, Paid and Still to pay stay net in this release; the dashboard does not switch to gross.
- **FI activity control** comes from signed `BSIK`/`BSAK.WRBTR` (**gross**) for posting keys 39 and 29, kept separate as K (awaiting release) and J (retention held), by company and currency. The control is independent of the DPC segments and is never derived from them.
- The **real-load publication gate certifies the gross bridge only**: the K/J gross ledger from `AMT_DOCCUR_GROSS` is reconciled to the FI gross control, with the same listed-segment adjustment applied once on the gross basis. A gross difference refuses publication.
- The persisted `reconciliation` fields remain the **net** ledger against the gross FI control and are kept as they are: a net difference there is a **basis difference**, not a gross verdict. When net is not reconciled but the gross bridge is, the run records an explicit named `uncertified` diagnostic (company and currency only, no amounts) and continues; it is not silently passed.
- **Independent net certification is unproven**: there is no independent FI-side net/tax source in this slice, so the net dashboard measures are not independently certified.

## Sign and currency basis

Dashboard measure amounts are exact decimal strings from `AMT_DOCCUR_NET`, VAT excluded. Credits (`SHKZG=H`) add and debits (`SHKZG=S`) subtract, except Paid is debit minus credit. FI activity control rows use the same credit-positive sign, and differences are exact ledger amount minus control amount; their amount is gross (`BSIK`/`BSAK.WRBTR`), as named above. Posting keys 39 and 29 are signed and summed as two halves of the same posting. Groups are document currency, keyed by basis, company and currency; currencies are never added together. Local currency, reporting conversion and real SAP reconciliation are not implemented in this step.

## FI activity control basis (39 + 29)

The FI activity control is the signed total of posting keys **39 and 29** from signed `BSIK`/`BSAK.WRBTR` (**gross**), at the existing company and currency grouping, with K and J kept separate (`K` -> awaiting_release, `J` -> retention_held). On SAP QAS evidence for in-scope vendor chains (IE01, FY2025 documents), the signed 39+29 segment totals equal the signed FI totals for **8 of 8** company/currency/K-or-J groups exactly, while 39 alone leaves differences. Posting key 29 is the opposite half of the same posting, not a documented reversal; there is **no per-item reversal link** asserted or stored. The closing balance at 31 December 2025 is separate and unproven: it needs a verified SAP opening balance, which is not available in this slice, so the report stays FY2025 activity.

## Parity cases

`parity/down-payment-chains/input/` contains only made-up chain, document, segment and open FI control values. `expected.json` was derived from the reference rule and reconciliation modules. The expected groups include basis, company, currency, exact decimal amounts, FI ledger/control/difference/verdict fields and contributing segment row keys; chain rows retain flags, including identity breaks. Certified running total is separate from period Certified and all other measures.

## Evidence storage

Contributing segment row keys are stored in full in child tables (`DpcGroupKeys` and `DpcChainKeys` in CORE, published as `DpcGroupKeys` and `DpcChainKeys`), one row per key tied to its load and group or chain, with no 5,000-byte cap. The single `contributing_row_keys` string field is kept for small lists only; when a list is larger it is null rather than truncated, and the complete list is available from the child rows through the service.

## Reconciliation test

Certified = Awaiting release + Released is checked per chain. A failed identity is flagged and excluded from aggregate measures. Status 3 and 4 reversal postings net on their own dates. Signed posting keys 39 and 29 (K and J separate) are summed per company/currency; 39 H plus 29 S that sums to the ledger total reconciles, 39 only or 29 only mismatches, an explicit zero control passes, and an absent control stays unavailable, never zero. The test covers positive and negative exact differences and preservation of the underlying ledger totals. A group with no selected-period posting is absent, while earlier certifications remain in the running total for groups with selected-period activity. No group can span company or currency.

## Control views (contract, not applied)

The two outside checks the run requires (`dpc_counts`, `dpc_fi`; `load/controls.ts:50-51`, refused when absent in `load/run-now.ts:217-223`) have a documented contract in `docs/test-evidence/sql/dpc-control-views.sql`: `CTL_DPC_COUNTS` (per company: chain, document and segment rows of exactly the loader population — TDPC20 posted in the load year plus the TDPC21/TDPC01 rows of those chains, `load/plan.ts:190-193`) and `CTL_DPC_FI` (FI activity control totals for posting keys 39 and 29, K/J separate per company, currency, posting key, indicator and sign). The SQL is contract text that has **not been applied** by this repository change and was not run by an agent to write it; physical pilot names must be re-verified in Q1 before it is used. On 2026-12-21 the owner read the deployed `JOD_TESTREF.CTL_DPC_FI` over `JOD_PILOT` (client 300, FY2025); `docs/test-evidence/dpc-fi-recon-analysis.md` compares that definition with the ledger and records the corrected contract now in the file: chain scope and `DOC_STAT` 1/3/4, non-housekeeping `0100` documents, the `TDPC20.OBJ_KEY = BKPF.AWKEY` / `AWTYP = TDPC20.OBJ_TYPE` posting link, the year bound, item-key dedupe of BSIK and BSAK, trimmed currency (blank `XXX`), and an explicit zero row for both K and J accounts per company and currency of the counts population (plus T001 zero companies) where no FI grain exists for that account. A zero control row is a control, never a tolerance: an absent K or J grain is refused and named (`load/run-now.ts:230-239`; `srv/measures/downPaymentChains.ts:340-356`), while a verified zero reconciles. The FI source mapping is recorded evidence, not a certified SAP mapping: QAS aggregate evidence covers 39+29 for in-scope IE01 FY2025 vendor chains, but per-item mapping is unverified. The `0100` housekeeping exclusion in the control is also explicitly **unverified** pending Q1 confirmation (the measure itself excludes `0100` only for Paid); if it is wrong it must be removed or narrowed so the control is not understated. A **gross (adjusted) mismatch** between a chain group and the FI totals blocks publication on a non-synthetic load; net-versus-gross basis differences are reported as uncertified diagnostics and do not block. A synthetic load only shows it.

## Open points

- The source fields and fixed meanings for DPC statuses, K/J indicators, PA and housekeeping references remain unverified against SAP. The FI activity source mapping has aggregate QAS evidence for 39+29 (8/8 groups equal), but no per-item mapping or reversal link is verified.
- Fiscal-year start is supplied as a window; the reference running total is not yet fiscal-year aware for non-January fiscal years.
- The closing balance at 31 December 2025 is separate and unproven until a verified SAP opening balance exists.
- SAP amounts have not been reconciled; the card remains unverified. Missing synthetic controls return `not_available`, not zero.

## Group currency EUR

Rule sheet: `group-currency.md` (decisions 37 and 38). Only document currency is stored, so it is the source for every company, also one whose books are in EUR. Every figure is converted at the rate of the period end. Awaiting release, payable, retention held, paid and the running total are converted, chain by chain; released (payable + retention held), certified in the period (awaiting release + released) and still to pay (payable - paid) are then added up in EUR, so the columns add up to the cent. A company figure is the sum of its chains. Certified in the period and the running total can therefore differ by a cent for the same window. A chain without a rate has no EUR figure; it is counted, never zero. `GroupsEur` (one row for each company, over its document currencies), `ChainsEur` (with the rate used) and `totalsEur` give the administrator's rate type. A version built from a load without rates has no EUR figure (`EurNotAvailable`).
