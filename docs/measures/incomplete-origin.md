# Incomplete invoice origin

Status: **synthetic-only calculation, CORE/MART publication, read-only `IncompleteOriginService` and Action-centre/Area-page read path; not reconciled to SAP; no real-source build or run-now job; no dedicated report route or export.**

## Definition

For each observed DOCUMENT/LOCAL basis, company and currency group, report it only when an origin explicitly required by Finance is absent. The required-origin setting has no default until Finance records step 0.9. An absent origin and the combined total are `null`; an observed zero remains zero. No global or cross-currency total is produced.

## Source fields

| Input | Source | Use |
|---|---|---|
| `basis`, `company_code`, `currency`, `origin`, `total`, `row_keys` | Canonical grouped output from `srv/invoiced.ts` | Group identity, present origin amount and contributing rows; no SAP fields are read by this calculation |
| `companies`, `company_currencies` | Explicit caller assignment scope | Only syntactically valid company codes in the scope with a declared local currency are accepted |
| `expected_origins` | Required Finance setting, `incomplete-origin-v1` | Names the origins whose absence is reported; no default is inferred |

## Rules

| # | Rule | Reference file and lines |
|---|---|---|
| R1 | Require an explicit assigned company scope; accept only syntactically valid assigned company codes, DOCUMENT or LOCAL basis, a valid three-letter uppercase currency and PO/NON_PO origin; reject malformed or excessive provider output. | Reference `backend/overview.py:49-86`; assigned scope behavior is enforced by this calculation before returning any values or keys |
| R2 | Keep groups separate by basis, company and currency; keep PO and NON_PO amounts within their group. | Reference `backend/overview.py:64-87, 91-104`; `tests/test_overview_api.py:64-68` |
| R3 | If any origin required by the explicit Finance setting is absent, preserve present amounts and row keys, represent missing amounts and the combined total as null, and report missing origins. | Reference contract `backend/overview.py:91-104`; `docs/metric-definitions.md:214-220`; `tests/test_overview_api.py:69-73`. The required-origin list itself is a Finance setting, not a reference default. |
| R4 | Do not treat an observed zero as an absent origin, and do not sum across currencies, companies or bases. | Reference `backend/overview.py:91-104`; `docs/metric-definitions.md:214-220`; `tests/test_overview_api.py:66-73` |

## Sign and currency basis

Amounts are inherited as exact decimal strings from the canonical Invoiced calculation. DOCUMENT and LOCAL bases remain separate; currencies are never combined. This calculation does not revalue rows or apply exchange rates.

## Parity cases

`parity/incomplete-origin/` uses the reference canonical ledger and expected group contract. Its expected values are compared directly with the pinned reference behavior documented in `tests/test_overview_api.py::test_golden_currency_basis_origin_groups_exact_text_and_missing_origin` at commit `0446c8235969bc92adc828580976dcfe87aaba07`. The fixture includes a present zero and opposite missing-origin cases across two currencies for one company and across two companies for one currency. It checks exact amounts, nulls and contributing keys so merging either company or currency groups changes parity.

## Reconciliation test

No SAP reconciliation is claimed. The synthetic publisher records the explicit company scope, preserves present origin amounts as exact decimal text and source row keys, checks source counts and signed amounts, and makes only a checked full snapshot publishable. Every declared company needs source controls; zero-population company coverage is unsupported. Successors retain the same company scope at publish time; date-bounded snapshots are refused. Finance must set the required origins before it runs. A missing setting is an error, not an inferred business rule.

## Open points

- Finance must record step 0.9's required-origin rule. Until then, no runtime default is supplied.
- SAP mapping and a real-source build/run-now job are not implemented: the synthetic build and
  publisher refuse non-synthetic loads (`srv/core-incomplete-origin.ts`,
  `srv/incomplete-origin-publish.ts`), and `incomplete-origin` is not in `load/run-now.ts` `JOBS`.
- The read-only service and UI read path exist (`srv/incomplete-origin-service.cds/.ts` projections
  `Coverage` and `Groups`; Action centre `app/dashboard/needs.jsx`; area page reads in
  `app/dashboard/area-page.jsx`). There is no export function and no separate unresolved-origin
  report route; Action centre and the area page are the read destinations.
