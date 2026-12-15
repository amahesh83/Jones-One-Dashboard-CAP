# Screen revamp to the finalized V2 design: gap analysis, specs and task plan

Written by Claude (`claude-opus-5-5`) on 15 Dec 2026, from `main` at `d298a57`, for **OpenCode**,
which owns all screen wiring. Planning only: this document changes no code.

**The design** is the owner's file `Jones-One-Premium-Analytics-V2.html` ("Premium Analytics V2")
plus two screenshots, sent in the project chat on 15 Dec. Ask the owner for the file; it is **not**
committed here, because it holds real FY2025 figures, PO numbers and vendor keys (README rule 9).
**Never copy a number, PO number, vendor key or company name from the design** into code, tests,
fixtures, screenshots or PR text. Take the layout, the navigation, the components and the
behaviour from it; take every value from the services.

## 1. What is wrong today (the owner's three complaints, confirmed)

| Complaint | What the code does on `main` | Where |
|---|---|---|
| "Reports by area" has no areas and no drill-down | The rail groups pages by `page.area`. Only 3 pages set an area (`Finance`, `Administration` twice); the other 15 fall into one group called `Reports`. A report link opens the page directly: there is no area page, no back-to-area, no row drawer pattern shared across reports. | `main.jsx` `pageGroups`; each `pages/*/index.jsx` default export |
| The reports section is repeated | The same reports appear four times: the rail tree, the **Reports** page (flat cards), the **Business areas** page (its own hard-coded area list matched by report *title*), and the palette. Upcoming entries appear again on Reports, Business areas, Admin Settings and Data Feeds. | `main.jsx` `selected === 'reports'`; `pages/areas/index.jsx` `AREAS`; `upcoming.jsx` |
| Data Feeds and admin pages sit among the reports | Data Feeds and Snapshots have no area, so they sit in the `Reports` group between business reports. Admin Settings and Users & Access sit in an `Administration` group in the same report tree. There is no Admin section, and admin links show to every user (the server refuses them with 403). | `pages/data-feeds`, `pages/snapshots`, `pages/admin-settings`, `pages/users-access` |

Other gaps against the design:

| Area | Design | Today |
|---|---|---|
| Primary nav | Home, Needs you, Reports, Information, Settings | Adds **Business areas** (a duplicate of the report tree) |
| Report tree | 5 collapsible areas with a count, each opening an **area overview**, reports beneath | One flat list |
| Home | "Financial overview": 4 KPI cards, invoice trend, spend by supplier class, invoiced by company, Needs you, Business areas cards, Customise | A welcome banner; the real summary lives in a separate **Today** report |
| Area page | Headline band, KPI grid, up to 3 charts, side panels "Needs you" and "Detailed reports" | Does not exist |
| Report page | Scope bar, back to area, headline band, tabs Overview / Rows / Exports, filter chips, search, table, row drawer | Each page has its own layout |
| Scope | Compact company selector in the top bar | A large "Choose your scope" panel in the page body |
| Pinned & recent | Under the tree | None |
| Breadcrumbs | Jones One / Area / Report | Jones One Dashboard / Page |
| URL | Not needed in a mock, but drill-down needs Back to work | No routing; browser Back leaves the app |
| Admin | Not in the design; the owner asks for an **Admin section** | Admin pages in the report tree |

## 2. Rules the revamp must keep (they win over the design)

The design is a static mock with sample values. Where it conflicts with `README.md`, the README wins:

1. **The browser only formats** (README rule 4). No sums, netting or currency maths in the screen.
   A headline the design shows (for example Paid or Committed for a company) needs a server
   `summary()` function; until it exists, the card shows `—` and "Not published yet".
2. **No total across currencies** (rule 7). The design's group EUR figure and "Group finance"
   totals are illustrative. Show one figure per currency; a bar chart compares bars of one
   currency only. The EUR group view stays **Coming later**.
3. **Unknown is never zero** (rule 6). Missing values are `—`, never `0`.
4. **Scope on every read** is the server's job; the screen still sends the chosen companies on
   every call and never filters out rows the server returned as a way of scoping.
5. **One version per view.** Keep `expected_version` pinning and the "data changed, refresh"
   handling every page already has. A page that combines two services pins each.
6. **Never weaken a test.** Update selectors in `e2e/*.spec.js` when markup moves; keep every
   behaviour assertion, including the axe checks (21 specs use axe).
7. **No new runtime dependencies.** Routing is a small hash router written here; charts are inline
   SVG like the design. React stays the only UI library.
8. **One explicit scope choice.** "All companies" stays an explicit opt-in; nothing is
   pre-selected (the shell e2e test asserts this). The design's preselected company is mock behaviour.

## 3. Target information architecture

### 3.1 Rail (left navigation)

```text
Jones One · Dashboard
  Home                      #/home
  Needs you        [n]      #/needs        (badge only when a published check returns a count)
  Reports                   #/reports      (library, grouped by area)
  Information               #/information
  Settings                  #/settings
  Admin                     #/admin        (shown only to admin or technical users)
REPORTS BY AREA     [count]
  ▸ Procurement             #/area/procurement   -> its reports
  ▸ Payables                #/area/payables
  ▸ Projects & subcontracts #/area/projects
  ▸ Suppliers               #/area/suppliers
  ▸ Group finance           #/area/group-finance
PINNED & RECENT             (localStorage, report ids only, max 4 recent)
Footer: environment, sign-in mode, data note
```

- Clicking an area **name** opens its overview; the **▸** toggle expands its reports. The area of
  the open report is expanded and highlighted.
- The tree lists **published reports only**. Upcoming entries never appear in the tree.
- Admin pages never appear in the tree.
- The **Business areas** nav item and the `areas` page are removed: the tree, the Reports
  library and the Home "Business areas" panel replace them.

### 3.2 Report-to-area map (registered pages on `main`)

| Area | Reports (page id) | Notes |
|---|---|---|
| Procurement | PO Overview (`po-overview`), PO counts (`po-counts`), Received (`received`), Open Commitment (`open-commitment`), Committed (`committed`), Commitment Ageing (`commitment-ageing`) | People (W14) joins here once its service is published (decision D2) |
| Payables | Invoiced (`invoiced`), Paid (`paid`), Invoice Timing (`invoice-timing`) | Supplier invoice ageing (W15) and Incomplete invoice origin (W16) join when published |
| Projects & subcontracts | Down Payment Chains (`down-payment-summary`), Down Payment Chain List (`dpc-chain-list`) | WBS and cost centre stay Coming later (no service) |
| Suppliers | **New:** Spend by supplier class (from `invoiced/supplierSpend`), **New:** Suppliers by PO count (from `po-counts/Vendors`) | Both services exist; names stay hidden server side for non-admins |
| Group finance | Fiscal Trend (`fiscal-trend`), **New:** Invoiced by company (from `invoiced/summary`, one bar set per currency) | EUR group view stays Coming later (rule 7) |
| *(reference)* | Information (`information`) | Main nav, not the tree |
| *(retired)* | Today (`today`) | Its content becomes Home (decision D1) |
| *(retired)* | Business areas (`areas`) | Replaced by the tree, Reports library and area pages |
| *Admin* | Data Feeds (`data-feeds`), Snapshots (`snapshots`), Admin Settings (`admin-settings`), Users & Access (`users-access`) | Admin section, section 3.5 |

### 3.3 Routes (hash routing, browser Back works)

| Route | Screen |
|---|---|
| `#/home` (default) | Financial overview |
| `#/needs` | Needs you |
| `#/reports` | Reports library |
| `#/area/<areaId>` | Area overview |
| `#/report/<pageId>` | Report, Overview tab |
| `#/report/<pageId>/rows` and `/exports` | Report, Rows or Exports tab |
| `#/report/<pageId>?slice=<value>` | Report filtered to one chart value (drill-down) |
| `#/information` | Information |
| `#/settings/<section>` | Settings: `appearance`, `access`, `companies`, `notifications` |
| `#/admin/<pageId>` | Admin hub, one page open; `#/admin` opens the first page the user may use |
| `#/upcoming/<id>` | A Coming later destination |
| anything else | "Page not found" panel with a link Home |

The scope (companies, dates) is **not** in the URL: it stays in shell state, as today, so a shared
link never carries a company list.

### 3.4 Drill-down chain

```text
Home KPI card / Business areas card
  -> Area overview (#/area/x): headline, KPIs, charts, Needs you, Detailed reports
     -> Report Overview tab (#/report/y): chart + table
        -> click a chart bar or chip -> Rows tab filtered (?slice=...), server-side $filter
           -> click a row -> Row drawer (line facts, status timeline, "Open full page")
```

Every step has a way back: breadcrumbs `Jones One / Area / Report`, the "← Area" button on the
report header, and browser Back.

### 3.5 Admin section

Layout follows the design's Settings pattern: a left list of sections beside one card.

| Admin page | Who sees it | Services | Content |
|---|---|---|---|
| Data Feeds | Technical and Admin | `run/runs()`, `run/runNow` (Admin), `feeds/feeds()` (Technical) | Two tabs: **Run & publish** (the existing `run-panel.jsx`, moved here unchanged in behaviour) and **Data catalogue** (the feeds table) |
| Snapshots | Admin | `snapshots/overview()`, `snapshots/versions(measure)` | Live version per measure and history. Rollback UI stays in PR #131 (blocked; see section 7) |
| Admin Settings | Admin | `settings/list()`, `settings/set`, `settings/reset` (CSRF via `actionWithCsrf`) | Settings registry |
| Users & Access | Admin | `access-admin/Users`, `access-admin/Companies`, `setUser`, `setCompanies`, `companies/myCompanies()` | Roles, enable/disable, company access |
| Coming later | Admin | none | Alerts and runbook, Name and look, Release records, Data Quality, Data pulls, Technical query access (from `upcoming.jsx`, grouped here only) |

**Who sees Admin.** There is no "my roles" endpoint today. Phase 1: after sign-in, probe
`odata/v4/feeds/feeds()` (Technical) and `odata/v4/settings/list()` (Admin) once each; a 403 hides
that part, any other error shows the Admin entry with an error state. These are read-only
functions. The server stays the only real gate. Optional later: a `myAccess()` function (task B4)
replaces the probes.

### 3.6 Settings (personal) and Information

- **Settings** follows the design: Appearance (theme, menu position, header size, which exist
  today), Access (read-only: sign-in mode, the roles the probes found, the note that scope is
  enforced on cards, rows and exports), Company codes (the list from `myCompanies()`; choosing
  one opens the scope popover), Notifications (Coming later: no service).
- **Information** keeps its content (`information/measures()`, `examples()`,
  `currencyPolicy()`) restyled to the design's Information view.

## 4. Screen specs and acceptance criteria

Each screen lists the services it calls. All URLs are relative (`odata/v4/...`), as today.

### 4.1 Shell (rail, top bar, palette)

- Top bar: breadcrumbs left; right: environment badge (Development), a **scope button** showing
  the current scope ("No scope selected" / "IE.. , IE.." / "All accessible companies" and dates),
  Search (Ctrl K), theme toggle.
- The scope button opens a popover holding the existing `CompanyPicker` (company checkboxes, "All
  companies I can access", optional complete date range, Apply). The big in-page scope panel goes.
- Palette lists: Home, Needs you, Reports, Information, Settings sections, each area, each report
  (with its area), Admin pages the user may use, Coming later entries, theme toggle, "Choose scope".
- Services: `companies/myCompanies()`.

Acceptance: keyboard reaches every control in order; Esc closes popover and palette and returns
focus to the opener; the mobile menu keeps today's focus trap; axe has no violations in light and
dark; a scope-required page without a scope shows the "Choose a scope" empty state with a button
that opens the popover.

### 4.2 Home: Financial overview

| Panel | Service | Rule |
|---|---|---|
| Invoiced card | `invoiced/summary(companies,date_from,date_to)` | One figure per currency (`basis` DOCUMENT first). Compact figure, exact value in the tooltip. More than one currency: list each, no total |
| Paid card | `paid/summary(...)` **(B1, new)** | `—` "Not published yet" until B1 merges |
| Committed card | `committed/summary(...)` **(B2, new)** | as above |
| Open commitment card | `open-commitment/summary(...)` **(B3, new)** | as above |
| Invoice trend (Month / Quarter, Line / Bars) | `fiscal-periods/Periods` (invoiced by fiscal period, per currency) | One currency per chart; with several currencies, a currency switcher. Offer Quarter only once the server returns quarter totals; never sum months in the browser |
| Spend by supplier class (donut + legend) | `invoiced/supplierSpend(...)` | Buckets as returned; shares are only shown if the server returns them, else amounts only |
| Invoiced by company | `invoiced/summary(...)` totals per company | One bar set per currency |
| Needs you | section 4.5 | Hidden when no check is published |
| Business areas | the five areas with their mini KPIs | Each card opens `#/area/<id>` |
| Customise | localStorage list of hidden panels | Layout only |

Acceptance: no figure is computed in the browser (reviewer checks for `+`, `reduce`, `Number(`
on money strings); a company with no published data shows `—` and the `not_published` note;
every card and chart point opens the matching report; the Today page is gone and its e2e
assertions move to a Home spec.

### 4.3 Area overview (`#/area/<id>`)

Page head (eyebrow "Area", name, blurb), headline band, KPI grid (up to 5), up to 3 charts (one
featured, two compact), side column: **Needs you** (this area) and **Detailed reports** (this
area's published reports, then a collapsed "Coming later" list).

| Area | Headline | KPIs | Charts |
|---|---|---|---|
| Procurement | Committed (B2) | Committed (B2), Open commitment (B3), PO headers and PO lines (`po-counts/Companies`) | Committed vs open by currency; PO counts by company |
| Payables | Invoiced (`invoiced/summary`) | Invoiced, Paid (B1), invoice timing coverage (`invoice-timing/Coverage`) | Invoice trend (`fiscal-periods/Periods`); invoiced by origin PO / non-PO (`summary` totals by `origin`) |
| Projects & subcontracts | DPC chains (`down-payment-chains/Groups`) | values the DPC summary page already shows | DPC groups by status |
| Suppliers | Invoiced by supplier class (`supplierSpend`) | buckets | Class bars; top suppliers by PO count (`po-counts/Vendors`) |
| Group finance | Invoiced by company (`invoiced/summary`) | per-company figures, per currency | Company bars; fiscal period comparison (`fiscal-periods/compare`) |

Acceptance: every KPI and chart value has a tooltip with the exact figure and a link into a
report; areas whose sources are unpublished show `—` and say why; no area is empty of links.

### 4.4 Report frame (every report)

A shared `ReportFrame` component gives every report the same shape:

1. Scope bar: Company · Period · Currency basis · version and "as of" from the response.
2. Page head: eyebrow "<Area> / report", title, one-line definition, "← <Area>" button.
3. Headline band: the report's main figure from its service (or `—`).
4. Tabs: **Overview** (charts + the first page of rows), **Rows** (the full paged table), **Exports**
   (the page's existing CSV / XLSX export buttons, which call the `export*` functions).
5. Chip bar and filter bar: chips come from the dimensions the page already filters on; a chip or a
   chart click sets `?slice=` and re-queries the server with `$filter`. Search uses the server too.
6. Table: sortable headers (server `$orderby`), 50 rows a page with "Load more", as today.
7. Row drawer: line facts from the row, "Open full page" where a detail exists.
8. Foot note: source, version, "read only · subject to reconciliation".

Each existing page keeps its own data code (version pinning, paging, exports); the revamp wraps
it in `ReportFrame` rather than rewriting it.

Acceptance per migrated report: same service calls as before (diff the URLs in the e2e network
log); the page's existing e2e spec passes with only selector changes; keyboard and axe clean.

### 4.5 Needs you

Lists exception checks that a published service returns. **Today none is published**, so the page
says so plainly and the nav badge is hidden. When W16 (incomplete invoice origin) and later a
no-receipt service publish, each becomes a card here and in its area's Needs you panel. Never
show a count from the design.

### 4.6 Reports library (`#/reports`)

Area cards (icon, name, report count), each listing its published reports with a one-line
definition, then a collapsed "Coming later" list for that area. This page replaces the old
Reports page and the Business areas page; upcoming entries appear only here, on area pages and
in the palette.

### 4.7 Visual system

Port the design's tokens into `app/dashboard/styles.css`: the light and dark variable sets
(`--bg`, `--panel`, `--border`, `--text`, `--muted`, `--accent`, `--good`, `--warn`, `--bad`),
radii 8 / 12, the 4 px spacing scale, rail 224 px, top bar 60 px, tabular numbers, semantic dots
with words (never colour alone), feature chart 320 px and compact 180 px, at most three charts a
screen. Light theme stays the default. Each page's own `styles.js` keeps only what is unique to it.

## 5. Task plan for OpenCode (in order)

Builder `opencode-go/deepseek-v4.1-flash` `#high`; reviewer `opencode-go/glm-5.3` `#high`.
Branches `opencode/ui-<n>-<slug>`. One purpose per PR, about 400 lines or less. Run `npm run lint`,
`npm run typecheck`, `npm test`, `npm run build` (CI) **and `npm run e2e` locally** (e2e is not in
CI), and put the results in the PR. Claim each step with a draft PR and post it on #58.

| # | Task | Files | Depends on | Done when |
|---|---|---|---|---|
| **Phase A: shell** |||||
| UI-1 | Design tokens and base components (cards, badges, sem dots, KPI, tabs, chips, table, drawer) in CSS only | `app/dashboard/styles.css` | none | Both themes match the design screenshots; all e2e pass unchanged |
| UI-2 | Area registry and page metadata: new `app/dashboard/areas.js` (id, name, icon, blurb, order); every page export gains `area` (area id) and `kind` (`report`, `admin`, `reference`); unit test that every report has a known area and every admin page has `kind: 'admin'` | `areas.js`, each `pages/*/index.jsx` export line, `test/pages.test.js` | UI-1 | Test fails if a page has no area |
| UI-3 | Hash router and the new rail: nav (no Business areas), collapsible area tree, Pinned & recent, breadcrumbs, not-found; palette from the registry | `main.jsx`, new `router.js`, `e2e/shell.spec.js`, `e2e/report-keyboard-navigation.spec.js` | UI-2 | Routes in 3.3 work with Back; tree shows 5 areas; admin pages absent from tree |
| UI-4 | Top-bar scope popover replacing the in-page scope panel | `main.jsx` (CompanyPicker moves to `scope.jsx`), `e2e/shell.spec.js`, `e2e/invoiced-scope.spec.js` | UI-3 | Explicit-choice rule kept; focus returns to the scope button |
| UI-5 | Admin gate (probes) and Admin hub layout; move Data Feeds, Snapshots, Admin Settings, Users & Access under `#/admin/...`; admin Coming later list | `main.jsx`, new `admin.jsx`, the four pages' export lines, their e2e specs | UI-3 | Viewer sees no Admin; Technical sees Data Feeds only; Admin sees all four |
| **Phase B: areas and reports** |||||
| UI-6 | Reports library page; remove the old Reports page and the `areas` page; upcoming entries move out of the tree | `main.jsx`, new `library.jsx`, delete `pages/areas`, `e2e/business-areas.spec.js` (rewritten to the library, same assertions), `e2e/upcoming-states.spec.js` | UI-3 | No report listed twice on one screen |
| UI-7 | `ReportFrame` component (section 4.4) and its first user: Invoiced | new `report-frame.jsx`, `pages/invoiced/*`, `e2e/invoiced*.spec.js` | UI-3 | Invoiced has tabs, slice drill-down, drawer; same service URLs |
| UI-8 | Payables: Paid, Invoice Timing into `ReportFrame` | those pages, their specs | UI-7 | as UI-7 |
| UI-9 | Procurement 1: PO Overview, PO counts, Received | those pages, specs | UI-7 | as UI-7 |
| UI-10 | Procurement 2: Open Commitment, Committed, Commitment Ageing | those pages, specs | UI-7 | as UI-7 |
| UI-11 | Projects: Down Payment Chains and Chain List into `ReportFrame` | those pages, specs | UI-7 | as UI-7 |
| UI-12 | Suppliers: new reports "Spend by supplier class" and "Suppliers by PO count" | new `pages/supplier-classes`, `pages/supplier-po-counts`, new specs | UI-7 | Values only from `supplierSpend` and `po-counts/Vendors` |
| UI-13 | Group finance: Fiscal Trend into `ReportFrame`; new "Invoiced by company" | `pages/fiscal-trend`, new `pages/invoiced-by-company`, specs | UI-7 | One bar set per currency; EUR group view Coming later |
| UI-14 | Area overview pages (section 4.3) for all five areas | new `area-page.jsx`, `areas.js` (each area's sources), new `e2e/area-pages.spec.js` | UI-8 to UI-13 | Each area: headline, KPIs, charts, Needs you, Detailed reports, links |
| **Phase C: Home and Needs you** |||||
| UI-15 | Home Financial overview (section 4.2); retire `pages/today` | new `home.jsx`, delete `pages/today`, `e2e/today-overview.spec.js` becomes `e2e/home.spec.js` with the same assertions | UI-14, uses B1 to B3 when merged | No browser maths; unpublished cards show `—` |
| UI-16 | Needs you page and badge from published checks only | `main.jsx` or new `needs.jsx`, spec | UI-15 | Honest empty state today |
| **Phase D: admin and settings** |||||
| UI-17 | Data Feeds in the Admin hub: tabs Run & publish (`run-panel.jsx` relocated) and Data catalogue | `pages/data-feeds/*`, `e2e/data-feeds.spec.js`, `e2e/run-panel.spec.js` | UI-5 | Run panel behaviour unchanged: confirm, resume, canary, progress and ETA, heartbeat, Queued label |
| UI-18 | Snapshots, Admin Settings, Users & Access restyled to the admin layout | those pages, specs | UI-5 | Same service calls; CSRF flow unchanged |
| UI-19 | Settings (Appearance, Access, Company codes, Notifications) and Information restyle | `main.jsx` or new `settings.jsx`, `pages/information/*`, specs | UI-3 | Section 3.6 |
| **Phase E: finish** |||||
| UI-20 | Sweep: responsive (680 px), keyboard, axe in both themes, remove dead CSS and unused upcoming entries, compare against the design screenshots | shared files, specs | all | All e2e and CI green; owner walk-through |

**Server tasks the screens need** (OpenCode backend lane, its own builder and reviewer, separate
PRs, each built from the measure's rule sheet in `docs/measures/` with parity cases):

| # | Task | Files | Shape |
|---|---|---|---|
| B1 | `PaidService.summary(companies, date_from, date_to)` | `srv/paid-service.cds`, `srv/paid-service.ts`, test | Like `InvoicedService.summary`: `readiness`, `version`, `covered_from/to`, `not_published`, `totals` per company, basis, currency (decimal strings) |
| B2 | `CommittedService.summary(...)` | committed service files, test | as B1 |
| B3 | `OpenCommitmentService.summary(companies)` | open-commitment service files, test | as B1, totals across categories within one currency |
| B4 | Optional: `CompaniesService.myAccess()` returning the caller's dashboard roles | `srv/companies-service.*`, test | Replaces the admin probes in UI-5 |

UI-15 can merge before B1 to B3: the cards then show `—`. Wire each card in a one-line follow-up
when its service merges.

## 6. Decisions for the owner (work starts on the recommendation)

| # | Question | Recommendation |
|---|---|---|
| D1 | Retire the **Today** report into Home? | Yes: Home carries the same figures; nothing is lost |
| D2 | Where does **People** (W14) go? The design has no Operations area | Procurement, as "PO creators" |
| D3 | Scope control: the design shows one preselected company; the app has multi-company and dates with no default | Keep the app's rule in a compact top-bar popover |
| D4 | Group finance EUR total | Stays off until rate rules are verified (rule 7); per-currency company bars only |
| D5 | Two DPC reports (summary and chain list) | Keep both in Projects & subcontracts |

## 7. Ownership and boundaries

- **OpenCode** builds and reviews every task above (decision 31, which supersedes decision 25 for screens). Nothing is assigned to Codex.
- `pages/data-feeds/run-panel.jsx` was built by Claude; it **moves to OpenCode** for UI-17.
  Claude no longer edits it. Keep its behaviour and its e2e spec.
- PR #131 (`codex/snapshots-rollback`, rollback UI) stays blocked; OpenCode does not take it over
  unless the owner releases it. UI-18 must not conflict with it: restyle only.
- W14 / W15 / W16 backend work and their files stay as agreed on #58; screens for them come after
  their services merge, inside the area map above.
- Step 7.8 (Name and look) is the owner's; it stays a Coming later entry in Admin.
- No business data in the repository, including e2e fixtures and screenshots: e2e keeps using the
  synthetic server in `e2e/server.js`.
