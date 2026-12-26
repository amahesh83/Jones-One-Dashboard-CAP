# Incomplete invoice origin

Status: **built from a load's checked Invoiced lines by the load run, with group currency EUR; read through
`IncompleteOriginService` by the Action centre and the area page; not yet published or reconciled on real data; no
dedicated report route and no export.** The required origins are a working rule, to be confirmed by Finance.

## Definition

For each observed DOCUMENT/LOCAL basis, company and currency group, report it only when a required origin is absent. Which origins are required is a working rule, to be confirmed by Finance: every company is expected to have invoices both with and without a purchase order. An absent origin and the combined total are `null`; an observed zero remains zero. No global or cross-currency total is produced.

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

## Working rule for the required origins (to be confirmed)

Every company is expected to have invoices both with and without a purchase order. Finance has not confirmed this; it
is set in one place, `WORKING_ORIGIN_RULE` in `srv/measures/incomplete-origin.ts`, and every publication carries the
origins it was worked out with (`expected_origins`).

## Build from a load

`buildIncompleteOriginFromLoad` (`srv/core-incomplete-origin.ts`), job `incomplete-origin` in `load/run-now.ts`:

- The input is the stored Invoiced lines of the load, so every sign, tax and exclusion rule is that of Invoiced, and
  migration entries (document type ZZ) stay in as they do there.
- It needs the checked Invoiced figure of the same load, and is rebuilt whenever Invoiced is rebuilt.
- The companies are those with Invoiced lines. A company with no invoice at all is not listed: there is no currency to
  list it under.
- Stage checks: what is stored is what the lines give, and the line count and total of every company, basis and
  currency equal those of the checked Invoiced figure, which was matched to the source's own totals. A difference fails
  the version.
- A later version may add a company and may not drop one, as for every measure.

## Group currency EUR

`GroupsEur` (decisions 37 and 38, `docs/measures/group-currency.md`): the EUR of each Invoiced line, added up. In EUR
amounts of all currencies are added, so a company is one group: one row for each company that lacks a required origin,
and rate type, with `po_total`, `non_po_total`, the number of lines and of lines without a rate. A missing origin has no
amount. There is no combined total and nothing across companies, as in the other views.

A company can lack an origin in one document currency (a `Groups` row on the DOCUMENT basis) and still have it in
another; it then has no `GroupsEur` row. Before publication the sums are compared with the lines, and the companies, missing
origins and line counts with the report's own groups in company currency (check E3, with E1, E2, E4 and E5 on the lines
themselves); a failed check holds EUR back and company and document currency are still published. A listed company
whose amounts add up to zero shows 0.00.

## Sign and currency basis

Amounts are inherited as exact decimal strings from the canonical Invoiced calculation. DOCUMENT and LOCAL bases remain separate and their currencies are never combined. The calculation does not revalue rows or apply exchange rates; only `GroupsEur` shows converted amounts, the ones Invoiced stored.

## Parity cases

`parity/incomplete-origin/` uses the reference canonical ledger and expected group contract. Its expected values are compared directly with the pinned reference behavior documented in `tests/test_overview_api.py::test_golden_currency_basis_origin_groups_exact_text_and_missing_origin` at commit `0446c8235969bc92adc828580976dcfe87aaba07`. The fixture includes a present zero and opposite missing-origin cases across two currencies for one company and across two companies for one currency. It checks exact amounts, nulls and contributing keys so merging either company or currency groups changes parity.

## Reconciliation test

No SAP reconciliation is claimed. A real load is checked against its own checked Invoiced figure, as above. The
synthetic publisher (`buildIncompleteOrigin`, used by the parity fixtures) records the explicit company scope, preserves
present origin amounts as exact decimal text and source row keys, checks source counts and signed amounts, and makes only
a checked full snapshot publishable; its successors keep the same company scope.

## Open points

- Finance to confirm the working rule for the required origins.
- Not yet run on real data.
- There is no export function and no separate unresolved-origin report route; the Action centre
  (`app/dashboard/needs.jsx`) and the Finance & Payables area page (`app/dashboard/area-page.jsx`) are the read
  destinations, and both read `GroupsEur` when Group EUR is selected. The Action centre and the area's
  unresolved-origin panel switch to EUR with the rate type and translation date label; other panels on the area
  page stay in their own currencies until built in EUR.
