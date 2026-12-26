# Administration Centre contract (Wave 0 / Wave 1)

Status: approved contract for Wave 0/Wave 1, grounded in the pack
`16 Business Rules` (`04-Experience.md`, `05-Platform-contract.md`, `06-Decision-register.md`,
`07-Delivery-and-verification.md`, `11-Catalogue-disposition.csv`,
`13-Revised-execution-plan-v2.md`, `15-Progress-register.md`) and on repository main at
`4fc386d` (after #427 and #428).

This document records the contract only. It changes no product source, calculation, permission,
route, or published data.

## Single logical destination

- Administration Centre is one logical destination inside the existing global shell, company
  filter, search, theme, Reports, compare, favourites, downloads, Information, Admin entitlements
  and all business-area routes. No prototype rail or second sidebar is copied into production.
- `#/admin` is the landing route (Admin home). Preserve the existing admin routes and their
  permissions:
  - `#/admin/data-feeds` — Data Feeds: `DASH_Technical` or `DASH_Admin` (server checks remain the
    real gate: feeds require `DASH_Technical`, run requires `DASH_Admin`, diagnostics require
    `DASH_Viewer` plus the runtime `diagnostics.record_detail_roles` setting).
  - `#/admin/snapshots` — Snapshots: `DASH_Admin`.
  - `#/admin/admin-settings` with legacy alias `#/admin/settings-admin` (canonicalised to
    `admin-settings`): `DASH_Admin`.
  - `#/admin/users-access` — Users & Access: `DASH_Admin` (canonical assignment screen; no new
    role system or role switch).
- Safe route rules:
  - An unknown admin id fails closed to `DASH_Admin` only and never grants Viewer or Technical
    access. A deep link never expands authority.
  - The new admin ids `rule-review`, `rule-history` and `coverage` are guarded. They are added
    only after registry, router and access tests and only behind feature gates; no fake queue,
    fake history or placeholder destination is exposed.
  - No proposed values, reason text, user IDs or secrets go in the URL. Section/selected rule
    state stays in validated view state or a supported query parameter.
  - Existing personal display preferences remain available to ordinary readers outside
    Administration; Admin does not override them.

## Six landing cards

The Admin home shows up to six cards (authorised cards only), each with one task and one clear
action, plus outstanding decisions, failed feeds and approvals below with links and timestamps.
Search covers only authorised descriptors and never leaks restricted names.

| Card | Destinations | Existing / proposed mapping |
|---|---|---|
| Report rules | Company defaults · Procurement · Finance & Payables · Projects & Margins · Suppliers · Group finance · Shared definitions | Existing Admin Settings (`#/admin/admin-settings`) and future approved rule definitions; read-only before Edit |
| Data & coverage | Company coverage · Data feeds · Run history · Validation issues · Publication controls | Existing Data Feeds (`#/admin/data-feeds`) plus future guarded `coverage` id; existing Run now stays separate and authorised |
| People & access | Users · Roles · Company access · Downloads · Personal information | Existing Users & Access (`#/admin/users-access`); existing access workflow only |
| Changes to review | My drafts · Awaiting me · Returned · Approved · Awaiting publication · Failed | Future guarded `rule-review` id; compare, return with reason or independently approve; no multi-select approval |
| History & recovery | Rule history · Snapshots · Publication logs · Restore plan · Retention and diagnostics | Existing Snapshots (`#/admin/snapshots`) plus future guarded `rule-history` id; restoring drafts a new change |
| Display & defaults | My numbers · Dates and language · Opening view · Accessibility · Workspace defaults | Existing personal Settings/Preferences and Admin Settings as applicable; workspace changes clearly marked and linked |

Existing Admin Settings controls stay accessible in these groups with one canonical editor per
key. Data Feeds retain the existing run panel, job detail, last good time, source health and
authorised logs. Notification settings describe internal queues only until approved.

## Seven-point Configuration-Consumer Verification (C2V)

No control may be editable unless all seven points are evidenced in code, tests and review:

1. **Typed definition and validation** — registered allow-list definition with canonical
   validation; unknown, wrong-type, duplicate, out-of-range and unsupported values fail closed.
2. **Identified effective consumer** — named effective consumer file, symbol and timing in the
   runtime path (not a test-only helper).
3. **Documented default and override hierarchy** — default value and scope/override precedence
   stated and tested.
4. **Demonstrable behavioural change** — an active test changes the value and exercises the real
   consumer, showing expected before/after and unchanged default behaviour.
5. **Automated before/after and negative/boundary tests** — positive, negative, missing,
   wrong-type, duplicate, unknown, role-denied and boundary cases; active, no `todo`/skip, and
   failing on the old behaviour where behaviour changes.
6. **Plain-English effective timing** — UI and metadata state next request, next sweep, next
   overview, or next build/publication of the affected measure/version; no instant-change
   implication when a republish is required.
7. **Audit and recovery** — actor, UTC timestamp, scope, canonical before/after, reason/request
   where supplied and definition/version recorded; failed validation stores nothing; reset/revert
   path; immutable history and rollback without deleting history.

Gating states: **Editable** (all seven proven), **Read-only: no active consumer** (definition
exists, no runtime consumer; no save/reset), **Preview only** (typed resolver/preview exists, no
permitted activation), **Gated / unavailable**, and **Feature off**. Every disabled action shows
an adjacent reason.

## E-1 / E-2 quarantine

Owner accepted E-1/E-2 quarantine for:

- `committed.categories` (default `["PO"]`)
- `committed.included_states` (default `["ACTIVE"]`)
- `timing.overdue_tolerance_days` (default `3`)

Contract:

- These three have **no runtime consumer**. They are not wired to reports or measures.
- In Administration Centre, the exact user wording is: **"This setting is not currently applied to reports."**
- Preserve stored values, registry definitions, defaults and current calculations. No silent
  wiring, no deletion of stored rows and no default change.
- UI controls for these three are read-only (no save/reset).
- Server-layer enforcement (refusing direct API set/reset for quarantined keys) is tracked in
  issue **#429**. After the platform change lands, direct API set/reset regression tests are
  required. This PR does not mutate these settings through the API.

## Current consumer truth

| Setting | Current effective consumer | Effective timing | C2V status |
|---|---|---|---|
| `people.show_creator` | `srv/core-people.ts` `creatorGroupsFor` at build/publication; `srv/people-service.ts` before/after READ Groups per request | Off hides on the next read; on only shows creator detail after a new People build/publication populates creator groups (D7/DPIA approval remains mandatory) | Wired (two timing points to explain) |
| `diagnostics.record_detail_roles` | `srv/admin-diagnostics.ts` per diagnostic request/handler | Next diagnostic request | Wired |
| `diagnostics.retention_days` | `srv/diagnostics-retention.ts` retention sweeper/clean-up | Next sweep (re-read each sweep) | Wired |
| `snapshots.rollback_steps` | `srv/admin-snapshots.ts` `snapshotOverview` / `rollbackChain` | Next snapshot overview/read; versions are never deleted; separate from policy rollback | Wired |
| `committed.categories` | None (hardcoded `["PO"]` in ledger builds) | Not applicable — not applied to reports | Quarantined (E-1) |
| `committed.included_states` | None (hardcoded `["ACTIVE"]` in ledger builds) | Not applicable — not applied to reports | Quarantined (E-1) |
| `timing.overdue_tolerance_days` | None (`isOverdue` is a pure helper with no runtime caller; never invoice lag or AP ageing) | Not applicable — not applied to reports | Quarantined (E-2) |
| `currency.eur_rate_type` | Every EUR view and EUR export reads it (decision 37) | From the next EUR request; no run | Editable through the service; the screen's editor comes with the EUR screens |
| `intercompany.migration_document_types` | `srv/intercompany-build.ts` at each build; the report keeps the version of the list it used | At the next build of the Intercompany report | Editable through the service; the screen's editor comes next |

## Preserved contracts

- All 18 report routes, report calculations, exact decimal/currency/basis semantics, coverage
  states, parity goldens, Company First layouts and tokens, permissions, export rules and
  existing settings behaviour are preserved.
- #427's uncapped publication contract is preserved: `lines_truncated` is always `false`, the
  complete sorted line list is published, and exports above 5,000 rows still return 422
  `TooManyRows`.
- #428's canonical Allocation row comparison is preserved.
- This contract adds no write path, no role change and no data/configuration change.

## Verification in this lane

- `test/admin-route-contract.test.js` — hash round-trips, alias canonicalisation, existing four
  admin registry entries/roles, `adminPageAllowed` role and fail-closed rules.
- `test/config-consumer-contract.test.js` — registry baseline for all eight settings and their
  validation rules; comments record the C2V contract and quarantine truth.
- Shared-file ownership remains with the shell lane (`admin.jsx`, `main.jsx`, `router.js`,
  `registry.js`); this lane adds tests/docs/fixtures only.
