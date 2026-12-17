# V3 acceptance matrix

Read-only planning document for the V3 screen revamp. Written on 2026-12-17 from
`origin/main` at `01e6fe5`. It changes no code, test, config or data. No business data,
credentials or invented pass results appear here: anything not proven by a named test,
spec or capture is marked unproven.

Sources: section 7 of the V3 build brief, `docs/screens/ui-revamp-v2.md`, the V3 route
and contract inventory (`docs/screens/v3-route-contract-map.md` on branch
`opencode/v3-inventory`, not yet on `main`), and the existing `e2e/*.spec.js` and
`test/*.test.js` names and assertions on `main`.

Status words:

- **covered now by** — an existing spec/unit test on `main` asserts this behaviour today;
  the slice work must keep that assertion passing and must not weaken it.
- **partial** — some behaviour is tested now, but a listed pass criterion is missing or
  unproven (the gap is named).
- **not started** — no test or screen behaviour on `main` asserts this yet.

Planned evidence is named as a Playwright spec, a screenshot pair (fabricated fixture,
desktop 1440×900 plus phone 390×844), a unit test or a manual check. Planned spec names
are proposals; none of the `e2e/v3-*.spec.js` files exist yet.

Slice ids come from the V3 slice list: S1 tokens, S2 rail/tree, H1 reorder, H2 filter
bar, H3 KPIs, H4 trend, H5 supplier/company, H6 needs/areas, H7 responsive, R1 registry,
T1 route state, T2 rows, T3 drawer, T4 full detail, T5 export, T6 journey, M1 Invoiced,
M2-M12 migrations, V1-V6 acceptance. Total cases: **45** (current status: **9 covered now, 26 partial, 10 not started**).

## 1. Acceptance cases

### 1.1 Visual (9 cases)

| ID | Behaviour under test | Pass criteria (visibly true) | Planned evidence | Slice | Current status |
|---|---|---|---|---|---|
| V-01 | Default Home matches the preview layout and hierarchy | Four KPIs, trend wider than supplier breakdown and business areas in compact line-of-sight from headline to charts; no page scroll at 1440×900 | Playwright `e2e/v3-visual.spec.js` + screenshot pair | S1, H3, H7 | partial — `e2e/home.spec.js` checks 1440×900 fit, 1024/390 grids and axe; no V3 layout/hierarchy capture comparison |
| V-02 | Independently moved Home renders in the saved section order | Reordered sections keep preview styling, full-width surfaces and readable spacing at both widths | Playwright `e2e/v3-home-order.spec.js` + screenshot pair | H1 | not started — only the order model is unit-tested; no dialog or DOM order yet |
| V-03 | Card hover and keyboard focus states are visible | Whole card is one link, native focus ring visible, hover lift/border 160–240 ms, no tiny hotspot | Playwright `e2e/v3-visual.spec.js` + axe | S1, H3 | partial — `e2e/home.spec.js` asserts card links and axe; hover/focus visuals not asserted |
| V-04 | Theme switch light ↔ dark updates tokens and stays accessible | Theme toggles, persists, both themes pass axe and keep text contrast | Playwright `e2e/v3-visual.spec.js` (extends `shell.spec.js`, `home.spec.js`) + screenshot pair | S1 | partial — existing `e2e/shell.spec.js` and `e2e/home.spec.js` cover theme toggle and axe in both themes; gap: V3 tokens not applied or captured |
| V-05 | Reduced-motion preference turns off motion and transitions | With `prefers-reduced-motion: reduce`, no hover lift/transition animation and content unchanged | Playwright `e2e/v3-visual.spec.js` | S1, H7 | not started — no reduced-motion assertion anywhere |
| V-06 | Active report's tree group auto-expands and is marked active | Five groups in order; active parent expanded; chevron only toggles; long names still accessible; one mobile disclosure | Playwright `e2e/v3-visual.spec.js` + screenshot pair | S2 | partial — existing `e2e/shell.spec.js` and `e2e/report-keyboard-navigation.spec.js` cover toggle, order, keyboard and Back; gap: auto-expand active parent and long-name truncation proof missing |
| V-07 | Inline loading/empty/held/error states and the row drawer match the preview | Every state uses text plus status colour, never fake zero; drawer is right/full width on mobile and passes axe | Playwright `e2e/v3-visual.spec.js` + screenshot pair | S1, T3 | partial — existing `e2e/invoiced.spec.js` and page state specs cover drawer focus/Esc/axe and inline states; gap: V3 styling and remaining reports not done |
| V-08 | Layout holds at 1440, 390 px and 200% zoom without horizontal page overflow | No page-level horizontal scroll; tables scroll inside a labelled region; no clipped labels at 200% zoom | Playwright `e2e/v3-visual.spec.js` | H7 | partial — existing `e2e/home.spec.js` and `e2e/shell.spec.js` cover 1440/1024/390 and 680/320 axe; gap: no 200% zoom or 390×844 long-label proof |
| V-09 | Edge rendering matches the approved preview on stable synthetic state | Desktop and phone screenshot pair for Home, moved Home, reorder modal, expanded tree, Invoiced drawer, Group EUR unavailable and dark mode | Manual check in Edge + approved screenshot pairs | V1-V6 | not started — no baseline captures yet; every capture must use fabricated fixtures |

### 1.2 Reorder (5 cases)

| ID | Behaviour under test | Pass criteria (visibly true) | Planned evidence | Slice | Current status |
|---|---|---|---|---|---|
| R-01 | Move Business areas bottom→top with the keyboard | Dialog rows numbered, Move up/down buttons, edge moves disabled, focus retained on moved row with status announcement, actual reading order and all four ids changed | Playwright `e2e/v3-home-order.spec.js` | H1 | partial — existing `test/home-layout.test.js` covers the order model (`moveSection`/`normalizeOrder`); gap: no dialog/keyboard UI test |
| R-02 | Save persists order across reload and Back; Cancel/Escape discard | Save changes DOM order, survives reload and navigation back; Cancel and Escape leave prior saved order and return focus to Customize Home | Playwright `e2e/v3-home-order.spec.js` | H1 | partial — `test/home-layout.test.js` pins versioned save/load; UI Save/Cancel/Escape unbuilt |
| R-03 | Reset changes only the draft until Save | Reset + Cancel leaves current order unchanged; Reset + Save restores default order | Playwright `e2e/v3-home-order.spec.js` | H1 | partial — `test/home-layout.test.js` pins default/clear; UI reset flow unbuilt |
| R-04 | Corrupt, missing, duplicate or unknown stored ids and storage failure recover | Unknown/duplicate ids ignored, missing known sections appended in default order, blocked/corrupt storage falls back without crash | Unit `test/home-layout.test.js` + Playwright `e2e/v3-home-order.spec.js` | H1 | partial — existing `test/home-layout.test.js` covers model normalization, wrong version/shape and throwing storage; gap: browser/UI recovery path unproven |
| R-05 | Moving/dragging sections neither refetches measures nor resets filters | No measure request fires and applied scope/filter stays identical across move, Cancel and Save | Playwright `e2e/v3-home-order.spec.js` with request counting | H1 | not started — no reorder UI or fetch-count test |

### 1.3 Currency/scope (13 cases)

| ID | Behaviour under test | Pass criteria (visibly true) | Planned evidence | Slice | Current status |
|---|---|---|---|---|---|
| C-01 | Inventory of applied filter/scope cases by report | Each report lists supported filters/date/as-of/currency modes and their applied-case evidence or precise dependency | Manual inventory table + Playwright `e2e/v3-currency-scope.spec.js` | R1 | partial — route inventory maps services and filters (branch `v3-inventory`); no applied-case matrix by report on `main` |
| C-02 | Fixture: IE01 January vs AE01 January yields different correct rows | Both companies return their own January rows and totals from one fixture, with no cross-company leakage | Unit service test + Playwright `e2e/v3-currency-scope.spec.js` + fixture evidence | M1 | not started — current synthetic e2e uses S001/S002; no IE01/AE01 January proof |
| C-03 | Authorized All works; a forbidden company never returns data | Explicit All shows only permitted companies; choosing/quoting a forbidden company is refused server-side on read, count, paging and export, with no record identity leaked | Unit `test/access.test.js`, `test/scoped-reads.test.js` + Playwright `e2e/v3-currency-scope.spec.js` | H2, R1 | partial — existing `test/access.test.js` and `test/scoped-reads.test.js` cover server refusal and `e2e/invoiced.spec.js` covers All; gap: no browser test of a forbidden company |
| C-04 | Rate-missing state is explicit and never filled | Missing rate shows unavailable/missing-contract reason, no EUR identity assumed and no converted total | Unit test + Playwright `e2e/v3-currency-scope.spec.js` | H2 | not started — no rate/FX contract exists (Group EUR off by decision 10); no missing-rate treatment |
| C-05 | Genuine zero is distinct from unknown and empty | A returned zero is shown as zero; no rows/unknown shows dash or explanation, never zero | Playwright `e2e/v3-currency-scope.spec.js` (reuses page specs) | M1, H3 | covered now by `e2e/commitment-ageing.spec.js`, `e2e/committed-rows.spec.js`, `e2e/paid.spec.js`, `e2e/home.spec.js` |
| C-06 | Held refresh shows last-good with exact label | Screen says "Latest refresh held — showing [version/date]" when last-good exists; otherwise no amount; no mixed versions or fake totals | Playwright `e2e/v3-currency-scope.spec.js` | T2, V1-V6 | partial — backend holds in `test/publish.test.js`, `test/multi-company-publish.test.js`; screen label not implemented or tested |
| C-07 | Failed API is honest and recoverable | Alert or inline error with retry; other panels keep successful values; loading/empty/error distinct | Playwright `e2e/v3-currency-scope.spec.js` (reuses page specs) | T2 | covered now by `e2e/home.spec.js`, `e2e/invoiced-by-company.spec.js`, `e2e/po-overview.spec.js`, `e2e/supplier-classes.spec.js`, `e2e/area-pages.spec.js` |
| C-08 | Unsupported filter is marked not applied | Unsupported date/as-of filter shows "not applied" (never "January" on unfiltered FY data); edit draft stays separate from applied scope until Apply | Playwright `e2e/v3-currency-scope.spec.js` | H2 | not started — filter/date bar is the V2 scope popover; no not-applied marker yet |
| C-09 | As-of period and special fiscal periods stay distinct | Missing numbered periods show unknown; special periods 13–16 carry no invented dates; posting/event/PO/open dates stay labelled per measure | Playwright `e2e/v3-currency-scope.spec.js` + unit `test/fiscal-periods.test.js` | H4 | covered now by `e2e/fiscal-trend.spec.js`, `e2e/home.spec.js` and `test/fiscal-periods.test.js` |
| C-10 | Partial coverage is named, never silently treated as complete | Selected and published intervals shown; `not_published` companies listed; no combined total across unequal coverage | Playwright `e2e/v3-currency-scope.spec.js` | T2 | covered now by `e2e/home.spec.js`, `e2e/invoiced-by-company.spec.js`, `e2e/needs.spec.js`, `e2e/area-pages.spec.js` |
| C-11 | Document buckets never combine currencies or origins | One subtotal per company/basis/currency/origin; buckets stay separate and no cross-currency total or browser sum | Playwright `e2e/v3-currency-scope.spec.js` + unit `test/currency-totals.test.js` | H5 | covered now by `e2e/home.spec.js`, `e2e/supplier-classes.spec.js`, `e2e/invoiced-company-bars.spec.js`, `e2e/supplier-class-bars.spec.js` |
| C-12 | UTC/date/fiscal boundaries, currency precision and signed reversals have explicit fixture evidence | Same fixture proves UTC date edge, fiscal boundary, decimal scale, negative/reversal signs and rounding without browser coercion | Unit tests + Playwright `e2e/v3-currency-scope.spec.js` + fixture evidence | M1, M2-M12 | partial — existing `test/fiscal-periods.test.js`, `test/decimals.test.js` and `e2e/committed-rows.spec.js` cover parts; gap: no single V3 fixture carries all proof |
| C-13 | Export and View agree | Export uses applied scope/filter/sort and same version as visible view; exact values/signs; 409 withholds stale export; unsupported vs zero distinct | Playwright `e2e/v3-currency-scope.spec.js` + unit `test/journey.test.js` | T5 | partial — existing `test/journey.test.js`, `e2e/invoiced.spec.js`, `e2e/paid.spec.js`, `e2e/committed-rows.spec.js` and `e2e/po-overview.spec.js` cover scope/version agreement; gap: export vs sort agreement unasserted and sort unbuilt (J-05) |

### 1.4 Journey (12 cases)

| ID | Behaviour under test | Pass criteria (visibly true) | Planned evidence | Slice | Current status |
|---|---|---|---|---|---|
| J-01 | Card whitespace → area overview | Clicking anywhere on an area card opens the matching area overview; Back returns Home | Playwright `e2e/v3-journey.spec.js` (reuses `e2e/home.spec.js`) | H6 | covered now by `e2e/home.spec.js` (KPI and area card navigation, Back) |
| J-02 | Tree chevron vs label vs child link behave distinctly | Chevron only expands/collapses; area label opens area overview; child opens exact report; keyboard order clean | Playwright `e2e/v3-journey.spec.js` (reuses `e2e/shell.spec.js`) | S2 | covered now by `e2e/shell.spec.js` and `e2e/report-keyboard-navigation.spec.js` |
| J-03 | Legacy bookmarked report route still works | An old bookmarked URL opens the intended report (or a precise permitted explanation); no crash or silent Home redirect | Unit `test/router.test.js` + Playwright `e2e/v3-journey.spec.js` | R1 | partial — no legacy hash aliases exist; `e2e/shell.spec.js` asserts retired routes are not-found and Back works; alias policy owner decision pending |
| J-04 | Clicking January on Home shows January on Invoiced Rows with same company/basis | Rows opens with January, same scope/basis, visible Clear month chip that does not reset company/global period; absent period never drills to invented rows; exact table has equivalent keyboard link | Playwright `e2e/v3-journey.spec.js` | T6 | not started — Home trend currently opens Fiscal Trend; `test/report-slice.test.js`/`test/router.test.js` only cover slice/route models |
| J-05 | Rows supports scoped filter, search and server sort | Explicit Apply/Clear, sortable headers with `aria-sort`, server-side stable order, accurate page vs result count, loading/empty/error per request, no full-data browser fetch | Playwright `e2e/v3-journey.spec.js` | T2 | partial — `e2e/invoiced.spec.js` tabs/bar slice; `e2e/invoiced-scope.spec.js` dates/company; generic sort/search not built |
| J-06 | Open full page shows identical detail and Back restores the exact list | Full page has same identity/scope/facts as drawer; Back restores filters, sort, page and focus/scroll; direct detail link enforces same check | Playwright `e2e/v3-journey.spec.js` | T4 | not started — drawers exist for some reports but no "Open full page" target or detail route |
| J-07 | Drawer close and Back keep list context | Escape/Close returns focus to the row trigger; Back returns to the same filtered list and scope | Playwright `e2e/v3-journey.spec.js` | T3 | partial — `e2e/invoiced.spec.js` covers drawer focus trap, Esc and focus return; filter/sort/page restoration on Back not tested |
| J-08 | Invalid month cannot drill or invent rows | Invalid slice/month is rejected or cleared coherently; no invented rows and scope untouched | Unit `test/report-slice.test.js` + Playwright `e2e/v3-journey.spec.js` | T1 | partial — `test/report-slice.test.js` rejects invalid months (unit); UI drill route not wired |
| J-09 | Changing company with an in-flight fetch cannot overwrite the new scope | Late old-scope responses/exports are aborted or discarded; new scope shows only new data; chips/drawer incompatible state cleared | Playwright `e2e/v3-journey.spec.js` (reuses scope specs) | T1 | partial — existing `e2e/invoiced-scope.spec.js`, `e2e/committed-rows.spec.js`, `e2e/po-overview.spec.js`, `e2e/commitment-ageing.spec.js` and `e2e/down-payment-summary.spec.js` cover aborting/discarding stale scope responses and exports; gap: clearing incompatible drawer state on scope change is unasserted |
| J-10 | Forbidden or stale cross-scope row fails safely | Invalid/foreign/stale detail key is refused without identifying the record; permission and publication rechecked | Unit `test/scoped-reads.test.js`, `test/access.test.js`, `test/navigation.test.js` + Playwright `e2e/v3-journey.spec.js` | T4 | partial — existing server refusal unit tests cover refusal; gap: no detail-key route or browser test |
| J-11 | Unavailable detail and data-no-match are distinct honest states | Detail unavailable says why without fake milestones; data-no-match is separate from zero and error | Playwright `e2e/v3-journey.spec.js` | T4 | partial — `e2e/needs.spec.js`, `e2e/upcoming-states.spec.js`, `e2e/area-pages.spec.js` cover unpublished/empty states; row detail unavailable state unbuilt |
| J-12 | Keyboard and mobile user can complete every journey action | Full card → area → report → rows → drawer → full detail → back path works on keyboard only and at phone width, focus visible throughout | Playwright `e2e/v3-journey.spec.js` | H7, T6 | partial — existing `e2e/shell.spec.js`, `e2e/report-keyboard-navigation.spec.js` and `e2e/invoiced.spec.js` cover shell/drawer keyboard; gap: no complete mobile journey proof |

### 1.5 Operational (6 cases)

| ID | Behaviour under test | Pass criteria (visibly true) | Planned evidence | Slice | Current status |
|---|---|---|---|---|---|
| O-01 | No regressions in auth, CSRF, packaging, existing CI/checks | Existing auth/CSRF/packaging tests and required `verify` stay green on the exact head; no check weakened or skipped | CI verify run + unit `test/access.test.js`, `test/packaging.test.js` + e2e `approuter-entry`, admin specs | V1-V6 | partial — existing `test/access.test.js`, `test/packaging.test.js`, `e2e/approuter-entry.spec.js`, `e2e/admin-settings.spec.js` and `e2e/users-access.spec.js` cover auth/CSRF/packaging; gap: exact-head required `verify` green run on the V3 head is unproven until V6 |
| O-02 | Data held/last-good UI stays honest | Held refresh shows last-good label; rollback/held actions stay unavailable; loaded is not published | Playwright `e2e/v3-operational.spec.js` | V1-V6 | partial — backend last-good holds tested in `test/publish.test.js`, `test/run-now.test.js`; held screen label and state not verified |
| O-03 | No live mutation from screens or tests | Screens only issue reads except audited CSRF admin actions; no SAP write path; fixtures only; audit rows recorded for reads/exports | Unit `test/audit.test.js`, `test/run-now.test.js` + Playwright `e2e/v3-operational.spec.js` | V1-V6 | partial — existing `test/audit.test.js` and admin CSRF specs (`admin-settings`, `users-access`, `run-panel`) cover audit and CSRF refusal; gap: no consolidated no-write/read-only browser assertion |
| O-04 | Version mismatch is surfaced, not glossed over | Publish mid-paging or mid-export returns 409 and withholds stale rows/actions until Refresh; new version shown after refresh | Playwright `e2e/v3-operational.spec.js` + `e2e/one-version.spec.js` + unit `test/journey.test.js` | T1 | covered now by `e2e/one-version.spec.js`, `test/journey.test.js`, `test/one-version.test.js`, `e2e/paid.spec.js`, `e2e/committed-rows.spec.js`, `e2e/po-overview.spec.js` |
| O-05 | Stale run logs and long-silent runs are not shown as fresh | Silent run shows progress unavailable not stale percentage; queued/running/partial/finished/per-measure states accurate; polling slows; run log CSV honest | Playwright `e2e/v3-operational.spec.js` (extends `run-panel.spec.js`, `data-feeds.spec.js`) | V1-V6 | covered now by `e2e/run-panel.spec.js`, `e2e/data-feeds.spec.js`, `test/run-problems.test.js`, `test/admin-feeds.test.js` |
| O-06 | Evidence, not an implementation-derived score, decides acceptance | Every row has a named spec/unit/manual capture on the exact head SHA; unproven rows stay open; reviewer and owner sign-off recorded | Manual acceptance pack (commands, screenshots, SHA) | V1-V6 | not started — acceptance pack not assembled; no score substitutes for evidence |

## 2. Existing specs that must never be weakened

These files on `main` already assert V3-relevant behaviour. When markup moves, update
selectors and keep every assertion, including the axe checks.

| Spec file | Assertion theme that must stay |
|---|---|
| `e2e/home.spec.js` | Exact compact KPI figures, no browser maths, unknown vs zero, unpublished cards, partial/wrong-period coverage, Group EUR unavailable and never pooled, theme axe, 1440/1024/390 layout, card navigation |
| `e2e/shell.spec.js` | Explicit scope choice and focus return, theme switch, hash routes + Back, five-area tree toggle, library one-entry-per-report, retired route not-found, admin gate, axe both themes, 680/320 fit |
| `e2e/report-keyboard-navigation.spec.js` | Mobile rail/palette focus trap, Tab/Shift+Tab order, palette close returns focus |
| `e2e/invoiced.spec.js` | Card/rows/export, tab panels, bar slice `$filter` on server, slice clear, drawer focus trap/Esc/focus return, axe both themes, table scroll at 680/320 |
| `e2e/invoiced-scope.spec.js` | Posting-date range alignment across summary/rows/supplier/export, no-date coverage, stale response/export abort on scope change, company search/apply |
| `e2e/invoiced-company-bars.spec.js` | One bar set per basis/currency, old scope discarded, signed exact scaling without combining, theme axe |
| `e2e/supplier-class-bars.spec.js` | Supplier chart uses applied scope, reloads on reapply, unavailable response not zero, theme axe |
| `e2e/supplier-classes.spec.js` | Version pinning to summary, isolated groups, TooManyRows explanation, 424 not published, unknown vs zero, mixed-version withhold |
| `e2e/invoiced-by-company.spec.js` | One bar set per currency/basis, currency chips isolate, partial/not_published, readiness states, retry |
| `e2e/needs.spec.js` | Unpublished 424 no zero/badge, mixed-version withhold, unknown vs checked-empty, verbatim counts/totals |
| `e2e/area-pages.spec.js` | Area headline/KPIs/charts/links, honest dash with reason, choose-scope empty state |
| `e2e/business-areas.spec.js` | Library lists each area/report once, collapsed coming-later lists, keyboard actions, small-screen fit |
| `e2e/upcoming-states.spec.js` | Upcoming distinguished from empty/zero, searchable, never in tree, Back to library |
| `e2e/one-version.spec.js` | Newer version prompts refresh; Refresh shows new version |
| `e2e/paid.spec.js`, `e2e/committed-rows.spec.js`, `e2e/open-commitment.spec.js`, `e2e/received.spec.js` | Signed exact rows, month/PO-date/date-free semantics, paging and export pinning, 409 withhold, stale scope abort, zero vs unknown |
| `e2e/fiscal-trend.spec.js` | Fiscal grain/basis filters, missing periods unknown, paging version, narrow-viewport keyboard table |
| `e2e/invoice-timing.spec.js`, `e2e/commitment-ageing.spec.js`, `e2e/down-payment-summary.spec.js`, `e2e/dpc-chain-list.spec.js`, `e2e/po-overview.spec.js`, `e2e/po-counts.spec.js` | Exact coverage/measures, separate datasets, server slices, version pinning, 409/stale handling, honest empty/zero, scoped exports |
| `e2e/people.spec.js`, `e2e/supplier-po-counts.spec.js` | Unpublished/empty honesty, exact text, separate currencies, name visibility rule, pinned pages/export |
| `e2e/settings.spec.js` | Roles read-only, 403 denied without retry loop, company codes open scope without applying, notifications Coming later, narrow axe both themes |
| `e2e/run-panel.spec.js`, `e2e/data-feeds.spec.js` | Progress/ETA/heartbeat/queued/partial/finished states, stale silence handling, confirm before start, CSRF, metadata-only catalogue |
| `e2e/admin-settings.spec.js`, `e2e/users-access.spec.js` | CSRF token required before action, failed validation keeps draft, bounded grant pages, conflict/delayed-refresh honesty, no optimistic writes |
| `e2e/snapshots-history.spec.js` | Overview/history loading, empty and error separation, no stale rows on refresh |
| `e2e/approuter-entry.spec.js` | Packaged App Router entry loads every tree report; Upcoming navigation keeps history distinct |
| `test/home-layout.test.js` | Frozen section ids/order, normalized duplicates/unknowns, edge moves no-op, versioned save/load, corrupt/blocked storage fallback, clear |
| `test/report-slice.test.js` | Fixed slice allow-list, invalid values/months ignored, prototype pollution rejected, January/month range edges |
| `test/router.test.js`, `test/pages.test.js` | Every route hash parses/builds, not-found shapes, scope never in URL, every page has area/kind and unique id, five areas in order |
| `test/journey.test.js`, `test/one-version.test.js` | Card → rows → export agree on one version, publish mid-paging gives 409, refresh agrees, audit trail recorded |
| `test/access.test.js`, `test/scoped-reads.test.js`, `test/navigation.test.js` | Server-side company scope, name withholding/refusal, unpublished/refused reads, navigation refused before read |
| `test/currency-totals.test.js`, `test/decimals.test.js`, `test/fiscal-periods.test.js` | No total across currency, exact decimal bounds/refusal, fiscal boundaries and special periods |
| `test/packaging.test.js`, `test/export.test.js`, `test/export-generic.test.js` | Packaged srv imports resolve, export scope/version/format safety, CSV formula escaping and row limits |

## 3. Cases that cannot be automated yet

Owner column is `owner assignment pending` until the owner assigns a person or decision.

| Case(s) | Gap | Why it cannot be automated yet | Owner |
|---|---|---|---|
| C-04, H5/Group EUR comparison | Group EUR, rate-missing and company EUR ranking | No server rate/posting-date/unit/factor contract exists; README rule 7 and decision 10 keep Group EUR off until rate rules are verified | owner assignment pending |
| C-02, C-12 | IE01 January vs AE01 January fixture and full boundary/precision/reversal proof | V3 synthetic fixture inventory and approved fixture evidence do not exist yet; current e2e fixtures cover one/two simple companies | owner assignment pending |
| C-01 | Applied-case inventory by report | No machine-readable per-report contract for supported filters/date/as-of/currency modes exists; R1 registry must publish it first | owner assignment pending |
| J-03 | Legacy bookmarked report URLs | Before hash routing the app kept pages in component state, so no legacy aliases exist; whether retired ids need aliases is an owner decision | owner assignment pending |
| J-04 | Home January → Invoiced Rows with month slice and Clear month chip | Needs the server-verified month slice filter contract/report slice wiring; Home trend currently opens Fiscal Trend and pages keep slice in local state | owner assignment pending |
| J-06, J-10, J-11 | Full-page detail, stable opaque detail key, forbidden/stale/unavailable detail | No detail route/service contract or stable key exists; drawers are local row views only | owner assignment pending |
| C-06, O-02 | Exact "Latest refresh held — showing [version/date]" screen state | Report read contract does not expose held last-good identity to the screen; only backend publish holds are tested | owner assignment pending |
| C-08 | Unsupported filter marked "not applied" | Depends on V3 fixed Company/Period/Currency bar and its per-report supported-filter metadata (H2/R1) | owner assignment pending |
| V-09 | Edge visual comparison from stable synthetic screenshots | No approved baseline screenshot pairs or capture harness exist; manual Edge captures on fabricated fixtures required | owner assignment pending |
| V-08, V-05 | 200% zoom, 390×844 long-label and reduced-motion proof | Automated harness/browser setup for zoom and reduced-motion is not established yet; current specs cover 1440/1024/390, 680/320 and axe only | owner assignment pending |
