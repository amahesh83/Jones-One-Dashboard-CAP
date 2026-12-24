# Jones One Dashboard (CAP)

Started 2026-12-11. Agreed by the owner, Claude, Opus and Codex. What the previous project
taught us, including its mistakes: `docs/lessons.md` (read it once before your first PR; file
paths in it refer to the reference repository). Working rules for all agents: `AGENTS.md`.
First steps: `setup/README.md`.

## What this is

A procurement and spend dashboard for Jones that reads SAP ECC data and shows numbers that
reconcile to SAP and drill down to the documents behind them. It runs on SAP BTP with HANA
Cloud, beside Jones Vendor Onboarding, and follows that app's platform pattern.

The previous React/FastAPI/PostgreSQL application (`amahesh83/Jones-Procurement-Dashboard`)
is the **reference**: on the same synthetic input, this app must give the same totals and rows.
Reference commit: `0446c82` (main at the start of this project).

## Architecture

```mermaid
flowchart LR
  subgraph SAP[Jones network]
    ECC[(ECC: TST, QAS, PRD)] --> DPA[DP Agent, ABAP adapter]
  end
  subgraph BTP[BTP subaccount: test or production]
    DPA --> RAW[RAW: allow-listed tables, kept]
    RAW --> CORE[CORE: canonical ledgers per dataset version]
    CORE --> MART[MART: summaries]
    MART --> SRV[CAP Node.js + TypeScript, OData V4]
    SRV --> DASH[Overview: React + TypeScript]
    SRV --> FE[Worklists and admin: Fiori elements]
    AR[App Router + XSUAA / IAS / Entra ID] --> DASH & FE
  end
```

| Layer | Choice |
|---|---|
| Service | CAP Node.js 10, TypeScript, versions pinned to Vendor Onboarding's |
| Database | HANA Cloud, one HDI container per source system; SQLite only for fast local tests |
| Overview and money drill-through | React + TypeScript (Fiori elements only once it gives identical rows and exports) |
| Worklists, document lists, admin | Fiori elements on scoped OData V4 |
| Sign-in | XSUAA trusting IAS trusting Entra ID; role collections `JOD_Viewer`, `JOD_Analyst`, `JOD_Technical`, `JOD_Admin` (scopes inside stay `DASH_*`) |
| Load | DP Agent ABAP adapter, batch only, no triggers on ECC; synthetic loader first |
| Deployment | One MTA archive, promoted unchanged; one extension file per subaccount |

Application display name: **Jones One Dashboard**. Cloud Foundry spaces and HANA containers use
`jod-<environment>`; CLI-visible package, module, service, and destination names use the `jod-` prefix.

The base MTA provisions the app HDI resource as `jod-db`. The source-specific HANA container names
below (`jod-tst`, `jod-qas`, `jod-prd`) are reserved targets for future source integration, not
resources provisioned by the current MTA.

### Environments

| Subaccount | Space | HANA Cloud | Sources |
|---|---|---|---|
| Test | `jod-dev` | Test instance: containers `jod-tst`, `jod-qas` | TST and QAS client 300, read-only users |
| Production | `jod-prd` | Production instance: container `jod-prd` | PRD, owner-only |

Each HANA Cloud instance has its own DP Agent and Cloud Connector location (confirm with Basis).

## Non-negotiable rules

1. **Nothing writes to SAP.** Read-only SAP users; no code path creates objects in SAP schemas.
2. **Dashboards never query SAP.** Load, check, publish.
3. **Publish atomically.** Build a candidate version, reconcile counts and totals by company code,
   period and currency, then move one active-version pointer. A mismatch publishes nothing.
4. **Money is decimal everywhere:** `Decimal(p,s)` in CDS, exact arithmetic with explicit
   rounding, decimal strings over OData, the browser only formats.
5. **Company-code scope is checked on every read**, including drill-through, paging, `$count`,
   `$apply` and export. Names are hidden server side. Two exceptions: the named admins read the whole audit
   trail (decision 26), and the super admins listed in `jod.super_admins` hold every company in the live data
   (decision 29).
6. **Unknown is never shown as zero.**
7. **No total across currencies** in the document and company currency views. In the group currency
   EUR view, once built and its checks pass, every amount is EUR, so totals are allowed there
   (decisions 37 and 38, `docs/measures/group-currency.md`).
8. **No SAP field enters code without evidence** in `docs/field-evidence.md`.
9. **No business data in the repository**, including fixtures, logs, screenshots and PR text.

## Repository layout

```text
db/              CDS model; src/ for HANA artefacts (views, procedures)
srv/             CDS services and TypeScript handlers
app/dashboard/   React Overview
app/admin/       Fiori elements apps
approuter/       App Router
load/            synthetic loader now; SDI objects and load jobs later
parity/          reference commit, synthetic inputs, exact expected results, runner
test/            unit, service and HANA-gate tests
docs/            measures/, field-evidence.md, decisions.md, sap-access.md
docs/critical/    critical project documents (QAS to HANA Cloud connection guide); do not delete
scripts/         owner double-click scripts
mta.yaml  xs-security.json  package.json  package-lock.json
AGENTS.md  CLAUDE.md
```

## First milestone

**Invoiced on synthetic data, end to end**: card total, the rows behind it and the export all
match the reference app at the same dataset version, with company-code access enforced and a
failed load leaving the last good version visible. See `docs/measures/invoiced.md`.

Then, separately: a bounded QAS extract of the Invoiced tables through the DP Agent, reconciled
to SAP totals.

## Owner decisions still open

1. Production HANA Cloud size and budget.
2. Who assigns company codes to users.
3. Both apps in one Work Zone site.
4. DP Agent per HANA Cloud instance, confirmed with Basis.

## Setting up

See `setup/README.md`. The CAP project files are created by the first build PR.
