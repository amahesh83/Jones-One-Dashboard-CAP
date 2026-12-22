# Developer guide: Company First (Option 2 architecture)

Builder: OpenCode (`opencode-go/deepseek-v4.1-flash`). Sources checked on `main` at `e72479a` (22 Dec
2026). This guide covers the **merged** Company First building blocks and how to integrate them. It
does not decide business rules or change any measure. Where a component prop is not listed here, the
full contract is in `app/dashboard/company-first/README.md` and the source files it names.

**Option 2 in one line:** keep the React app and existing data paths; use a pure exact formatter,
scoped display preferences, an isolated prop-driven component library, a typed renderer allowlist and
route-bound report tabs/slices. No second data cache, no `eval`, no dynamic service URLs, no prototype
scripts or sample data in production.

## What is on `main` and what is not yet wired

| Area | Source | State at `e72479a` |
|---|---|---|
| Exact formatter | `app/dashboard/number-format.js` | Merged and tested (`test/number-format.test.js`) |
| Scoped Numbers & Currency preferences | `app/dashboard/preferences.js`, `settings.jsx` card | Merged; storage/validation/preview tested (`test/preferences-numbers.test.js`); **not wired in `main.jsx` yet** |
| Company First component library | `app/dashboard/company-first/` (`styles.js`, `model.js`, `primitives.jsx`, `charts.jsx`, `company-table.jsx`, `renderers.jsx`, `example-fixture.js`, `index.js`) | Merged; render tests in `test/company-first-components.test.js` |
| Report shell and slice helpers | `report-frame.jsx`, `report-slice.js`, `report-values.js/.jsx`, `router.js`, `main.jsx` | Merged (PR #404 added typed report values, `numberPreferences`/`tabs` props and tab/slice binding helpers); route binding in `main.jsx`; remaining report pages still use local tab/slice state in places |
| Home, Compare, Areas and report pages consuming the library | `home.jsx`, `compare-*.jsx`, `area-page.jsx`, pages | **Not wired on `main`**: no `.jo-cf` / `data-company-first` outside `company-first/`; `e2e/company-first-acceptance.spec.js` gates that selector |

Do not treat an open draft integration PR as merged; check the branch you build on.

## 1. Exact number formatting (`app/dashboard/number-format.js`)

Pure module: no React, DOM or browser globals. Money enters as **signed canonical decimal strings**
with an explicit role/ISO; it is parsed with BigInt/string helpers and **never `Number`, `parseFloat`
or binary rounding**. Rounding is decimal half away from zero, display only. Null/blank/invalid
return `{ ok: false, status: 'null' | 'blank' | 'invalid', text: null, reason }` and are never shown
as zero. A valid zero is `status: 'zero'`.

Exports:

- `formatNumber(value, options)`; typed helpers `formatAmount`, `formatCount`, `formatRatio`,
  `formatPercentage`, `formatPercentagePoints`, `formatIdentifier`.
- `parseExactDecimal`, `roundDecimalString`, `compareExactDecimal`, `compareExactValues`,
  `sortByExact`, `currencyDecimals`.
- `numberFormatPreview(preferences)` for the Settings preview (synthetic samples only).
- Constants: `NUMBER_ROLES`, `TEXT_ROLES`, `GROUPING_STYLES`, `DECIMAL_PLACE_OPTIONS` (`0,1,2,3,4,6`),
  `PERCENT_DIGIT_OPTIONS` (`0..3`), `DISPLAY_MODES` (`exact|compact|automatic`),
  `CURRENCY_DISPLAYS` (`iso-before|iso-after|symbol`), `NEGATIVE_STYLES` (`accounting|minus`),
  `SIGN_DISPLAYS`, `NUMBER_FORMAT_DEFAULTS`, `CURRENCY_DECIMALS`, `CURRENCY_SYMBOLS`.

Options: `role` (`amount`, `quantity`, `rate`, `ratio`, `percentage`, `percentagePoints`, `count`,
`identifier`, `fiscalYear`, `companyKey`), `iso`, `decimalPlaces`/`precision` (`0/1/2/3/4/6`,
`'original'`, `'currency'`), `grouping` (`comma|point|space|indian|none`), `display` (`exact`,
`compact`, `automatic`; automatic compacts at 1,000,000 whole units), `currencyDisplay`,
`negativeStyle`, `signDisplay`, `percentDigits`, `compactDigits`; metadata `basis` and `company` are
echoed only.

Result on success: `{ ok: true, status, role, text, accessibleText, fullText, exactText, sourceValue,
unrounded, precision, displayPrecision, grouping, displayMode, compactApplied, compactSuffix,
negative, sourceNegative, isZero, roundedToZero, residualNonZero, iso, basis, company, sourceScale,
reason: null }`. `text` is the displayed value; **`fullText` and `exactText` keep the exact unrounded
source value at its original scale**; `accessibleText` adds ` (exact <value>)` when rounding or
compacting changed it. Use these for tooltips, accessible names, detail rows and exports; keep the
source string unchanged for API arguments/CSV contracts.

Acceptance examples (defaults, verified on `e72479a`):

| Call | `text` | `fullText` / `exactText` |
|---|---|---|
| `formatAmount('4307094.84', { iso: 'EUR' })` | `EUR 4,307,094.84` | same |
| `formatAmount('-155245.800000', { iso: 'EUR' })` | `EUR (155,245.80)` | `EUR (155,245.800000)` |
| `formatAmount('0.004', { iso: 'EUR' })` | `EUR 0.00` (accessible adds `exact EUR 0.004`) | `EUR 0.004` |
| `formatAmount('999.999', { iso: 'EUR' })` | `EUR 1,000.00` | `EUR 999.999` |
| `formatCount('100100100')` | `100,100,100` | same |
| `formatRatio('0.1715')` | `17.15%` | same |
| `formatPercentagePoints('-2')` | `-2.00 pp` | `-2 pp` |
| `formatIdentifier('00010')` | `00010` (never grouped) | same |

Mixed currency: pass `mixed: true`, `context: 'mixed'` or `metadata: { role: 'mixed' }`. ISO stays
visible; `symbol` and plain requests fall back to `iso-before`; ISO is never guessed from a value.
Measure definitions, signs and eligibility are owned by the measure sheets and services — this module
only formats what it is given.

## 2. Scoped Numbers & Currency preferences (`app/dashboard/preferences.js`)

Six validated fields (version 1): `grouping`, `decimalPlaces`, `display`, `currencyDisplay`,
`negativeStyle`, `percentDigits`. Defaults are comma grouping, 2 decimals, exact display, ISO before,
accounting negatives, 2 percent digits (`NUMBER_PREFERENCES_DEFAULTS`).

Storage key: `jod-number-format:v1:<encoded workspace>:<encoded user>`. **Both user and workspace
tokens are required**; they are trimmed, lower-cased and length-bounded. There is **no hostname or
window-location fallback**. Without both tokens reads return defaults and writes persist nothing
(scope status `unscoped`). Each field is validated independently; corrupt or blocked storage falls
back safely; `inspectNumberPreferences` reports `stored`, `migrated`, `defaults`, `corrupt`, `blocked`
or `unscoped`. A legacy `jod-amount-mode` (`compact`/`exact`) seeds `display` once; theme, menu,
header, amount mode, chart mode, density and overrides keep their existing keys.

API: `normalizeNumberScope`, `resolveNumberPreferenceScope`, `numberPreferencesStorageKey`,
`inspectNumberPreferences`, `readNumberPreferences`, `writeNumberPreferences`,
`saveNumberPreferences`, `clearNumberPreferences`, `normalizeNumberPreferences`,
`serializeNumberPreferences`, `migrateNumberPreferences`, `numberPreferencesFromStorageEvent`,
`subscribeNumberPreferences`, `notifyNumberPreferencesChanged`, `shouldCancelNumberDraftOnEscape`.

`SettingsPage` (`settings.jsx`) renders the Numbers & Currency card under Appearance. Props:
`numberPreferences` (applied, controlled), `numberPreferencesScope` (`{ user, workspace }`) or
`userKey` + `workspaceKey`, `onNumberPreferencesChange(next)`. Draft preview changes immediately;
Save validates, writes (when scoped) and notifies mounted subscribers; Cancel/Escape restores the
applied state (Escape inside a native select closes only its list); Reset shows defaults pending
Save. Storage events update other tabs for the matching scoped key.

## 3. Company First component library (`app/dashboard/company-first/`)

Import from `app/dashboard/company-first/index.js`. Public exports: `styles`; `CompanyFirstStyles`,
`CompanyFirstSurface`, `FilterBar`, `FinancialTable`, `KpiWidget`, `StatePanel`,
`useSettledAnnouncement`; `AgeingChart`, `ChartDataTable`, `ComparisonChart`, `CompositionChart`,
`TrendChart`, `disposeChart`, `useChartWidth`; `CompanyHierarchy`, `CompanyTable`; and the renderer
API below. Pure helpers live in `model.js` (exact decimal geometry, states, search/sort, expansion
IDs, aria labels, composition/comparison guards, scope labels).

Rules the library enforces:

- **Display-only**: it never fetches, stores, calculates a measure, sums rows, converts currencies or
  talks to SAP. All text renders as React text (no `dangerouslySetInnerHTML`).
- Money and counts arrive as exact decimal strings; formatting is injected. `formatValue(decimal,
  meta)` returns display text or `{ text, isoIncluded }`; `formatExact` supplies exact
  accessible/table/tooltip text. The default is the verbatim source string. ISO is added at most once
  through `formatterIso`/`formattedWithIso` (works for `EUR 1.00`, `1.00 EUR`, and mixed text such
  as `USD 1.00` without duplicating `EUR`).
- Ten states in `model.js` / `StatePanel`: `loading`, `empty`, `unpublished`, `error`, `denied`,
  `unsupported`, `ready`, `partial`, `stale`, `truncated`. A ready zero is formatted zero; empty/
  unpublished/denied/unsupported/error/loading/truncated never become zero.
- Names: only an explicitly supplied `permittedName` is shown/searchable (`permittedCompanyName`
  never falls back to an unvetted `name`). Flags render only from trusted `row.flagClass` accepted by
  `authorisedFlagClass`; ISO/country/company code never infer a flag.
- `CompanyHierarchy` (alias `CompanyTable`): default finance or procurement columns, or
  `columns: [{ key, label, monetary, measureId }]`; stable default order by permitted name/code;
  monetary sort refuses mixed ISOs; expand/collapse are real buttons with `aria-expanded`,
  `aria-controls` and stable IDs from `expansionIds(code, prefix)`; Expand all acts on visible
  matching rows with a count; search filters code/permitted name/ISO locally and does not move
  expansions or global KPIs; no footer totals; expanded detail renders supplied effective periods,
  status, breakdown, KPIs, limitation/note and real `Focus chart` / `View report` buttons, plus
  optional `trendRenderer`/`detailRenderer`.
- Charts (`TrendChart`, `CompositionChart`, `AgeingChart`, `ComparisonChart`) take the model shapes
  described in `app/dashboard/company-first/README.md`: supplied values only, gaps never
  interpolated, zero is a point, negatives visible, denominator caption shown, unresolved/excluded
  parts kept visible, accessible table included, `useChartWidth` cleans up on unmount. Charts are
  React/SVG; ECharts/TanStack are not installed.

## 4. Renderer map, panel schema and `panel.data` validation

`app/dashboard/company-first/renderers.jsx`:

- `PANEL_SCHEMA = 1`.
- `PANEL_RENDERERS` is a frozen allowlist: `table → CompanyHierarchy`, `trend → TrendChart`,
  `composition → CompositionChart`, `ageing → AgeingChart`, `comparison → ComparisonChart`,
  `kpi → KpiWidget`.
- `panelGate(panel)` rejects a missing/non-object/array panel or wrong `schema` (`unsupported`),
  `access === false` or `denied === true` (`denied`), unknown `kind` (`unsupported`),
  `compatible === false` or `sliceSupported === false`, and `supported === false` (both `unsupported`
  with the caller's `reason` or a plain default). `resolvePanelRenderer(panel)` returns the component
  or `null`.
- `readPanelData(panel)` accepts only a plain object with `Object.prototype`/`null` prototype and no
  `__proto__`/`constructor`/`prototype` keys; arrays, class instances and primitives return `null`.
  Missing/null `data` becomes `{}`. `PanelRenderer` renders an `unsupported` state for invalid data.
- `PanelRenderer({ panel, ...props })` renders `{...data}` then explicit `props` (explicit props win).
  `panel.data` is presentation props already fetched by the caller, **never eval'd, fetched, executed
  or treated as a URL**. Panel config supplies no authority: resolve route ids, scope, version and
  supported slices on the server first.

Example configuration lives in `app/dashboard/company-first/example-fixture.js`: `EXAMPLE_META`,
`EXAMPLE_FILTER_APPLIED`, `EXAMPLE_FILTER_DRAFT`, `EXAMPLE_COMPANY_ROWS`, `EXAMPLE_TREND_MODEL`,
`EXAMPLE_COMPOSITION_MODEL`, `EXAMPLE_AGEING_MODEL`, `EXAMPLE_COMPARISON_MODEL`, `EXAMPLE_KPI_PROPS`
and `EXAMPLE_PANELS` (one panel per kind, each `{ schema: 1, id, kind, sourceId, data }`). These are
**synthetic test/demo fixtures only — never import this file from production code**.

## 5. Report shell, deep links and slice interface

- `ReportFrame` (`report-frame.jsx`) renders slots only and fetches nothing. Existing props:
  `ariaLabel`, `eyebrow`, `title`, `definition`, `backLabel`, `backHref`, `onBack`, `scopeBar`,
  `headline`, `tab`, `onTabChange`, `defaultTab` (`'overview'`), `slice`, `onSliceChange`,
  `sliceLabel`, `filterBar`, `overview`, `rows`, `exports`, `drawer`, `onCloseDrawer`, `drawerLabel`
  (default `'Row details'`), `calculation`, `footNote`. `drawer` opens a modal `role="dialog"`
  (`aria-modal="true"`, labelled by `drawerLabel`) only when it is neither `null` nor `undefined`,
  and is hidden while a supported `fullPageDetail` is open; clicking the backdrop or pressing Escape
  calls `onCloseDrawer`, focus moves into the dialog on open, Tab stays inside and focus returns to
  the opener on close. Target/additions listed at the top of the file: `reportTitle`,
  `pinned`/`onTogglePin`, `definitionDetails`/`availableFilters`,
  `dateSemantics`/`asOf`/`from`/`to`/`fiscalYear`,
  `serviceState`/`serviceMessage`/`dataVersion`/`lastGoodVersion`/`lastGoodAt`,
  `companySelector`/`companyLabel`/`onOpenCompanyPicker`, `periodControl`/`periodLabel`,
  `basis`/`onBasisChange`/`currencyModes`, `question`/`explanation`/`coverage`/`reporting`,
  `chips`/`sliceChips`/`search`/`onClearFilters`, `chart`/`figure`/`resultCount`/`exportAction`,
  `explore`, `drawerFooter`/`onOpenFullPage`/`drawerFullPageLabel`, `fullPageDetail`,
  `numberPreferences` (optional typed preferences from `number-format.js`, defaults
  `NUMBER_FORMAT_DEFAULTS`, provided through `ReportNumberProvider` to `ReportRows` and
  `ReportNumber`) and `tabs` (optional allowlisted subset of `REPORT_TABS` as `[id, label]`,
  `{ id, label }` or id strings; unsupported ids are ignored, an included tab with no supplied panel
  renders an honest `ReportStatePanel` state `unsupported`, and a tab left out is not shown). Tabs
  default to `overview`, `rows`, `exports` (`REPORT_TABS`); export helpers are `REPORT_TABS`,
  `ReportSegmented` and `ReportChart`. When mounted under the shell, reports omit `title` because the
  shell owns the single `<h1>`.
- `report-slice.js` is pure. `SLICE_KEYS` is the allowlist: `month`, `company`, `basis`, `currency`,
  `origin`, `bucket`, `ageGroup`, each with a strict validator. API: `parseSlice(text)` (`k=v;k=v`,
  invalid/unknown keys dropped, last valid wins), `serializeSlice`, `clearSliceKey`, `mergeSlice`,
  `carrySlice(source, supportedKeys)` (returns `{ slice, dropped }` so an incompatible scope change
  can be disclosed), `describeSlice`, `sliceSummary`, `sliceMonthRange`, `sliceMonthLabel`,
  `sliceValueLabel`, `routeTabFromValue` (`'overview' | 'rows' | 'exports'`), `routeTabToHashPart`
  (`null | 'rows' | 'exports'`), `safeReportHref` (accepts only `#/...` or single-slash `/...`;
  returns `null` for protocol-relative, backslash, absolute/off-origin, `javascript:`, `data:` or
  values with whitespace/control characters; `ReportFrame` explore items with no safe href and no
  handler render as non-interactive text), `sliceDifferenceNotice` (returns
  `{ slice, dropped, notice }`), `isValidDetailKey` (opaque `[A-Za-z0-9_-]{1,512}` key),
  `captureDetailReturn` and `planDetailRestore`. Only identifiers/codes go in the hash — never
  names, amounts or raw rows.
- Router (`router.js`): `#/report/<id>` with optional `/rows` or `/exports` and optional
  `?slice=<encoded>`; `parseHash` returns `{ name: 'report', id, tab, slice }`; `buildHash` rebuilds
  it. The company scope is shell state and is never in the hash.
- `main.jsx` already passes `routeTab`, `routeSlice` and `onRouteState` to every report page
  (`updateReportRoute` accepts tab `rows|exports` or null and a string slice or null; a no-op never
  writes the hash). At `e72479a`, 11 pages consume `routeTab` (`down-payment-summary`,
  `dpc-chain-list`, `fiscal-trend`, `invoiced-by-company`, `invoiced`, `paid`, `payables-ageing`,
  `po-overview`, `supplier-classes`, `supplier-po-counts`, `timing`) and 3 consume `routeSlice`
  (`invoiced`, `po-overview`, `timing`). `committed`, `commitment-ageing`, `open-commitment`,
  `received`, `po-counts`, `people` and `allocation` still keep local tab state; slice pages beyond
  the three still keep local slice state. Bind them by initialising state from the route props,
  syncing on prop change, passing controlled `tab` from `routeTabFromValue(routeTab)`, and calling
  `onRouteState({ tab: routeTabToHashPart(nextTab), slice: serializeSlice(nextSlice) || null })` on
  user change (existing pattern in `pages/invoiced/index.jsx:810-890`). Report Back must restore
  scope, page, focus, search, expansion, sort, selected point and scroll anchor; refuse
  stale/revoked context and never create inert slice links (use `sliceDifferenceNotice` to disclose
  a wider destination slice first).

## 6. Integrating Home, Compare, Areas and reports

At `e72479a` these pages do not yet import the library. When wiring them:

1. **Keep data where it is.** Reuse each page's existing bounded service reads and version pinning
   (`api.js`, `request-guard.js`, `service-state.js`, `report-rows.js`, `scope-storage.js`). Pass
   fetched exact strings and metadata as props to the component library. Do not add a second cache,
   a global store, per-cell fetches or per-render fetches, and do not fetch from `panel.data`.
2. **No eval, no dynamic service URLs.** Panel/renderer config carries no endpoint, relation or
   script; components receive plain props. Service names stay in the page's own known fetchers.
   Request any missing server summary (for example a full-population ranked supplier summary) as a
   separately reviewed server function, not as a client-side workaround. Never inject server text as
   HTML.
3. **One shell, one title.** Use `CompanyFirstSurface` inside the existing page content; keep the
   host sidebar, header, breadcrumb, `h1`, theme tokens and existing controls. Do not add a second
   router, page title or demo masthead. `FilterBar` is presentational: the shell/scope owner keeps
   draft vs applied state, focus trap, Escape/cancel and validation.
4. **Inject the formatter.** Build `formatValue`/`formatExact` from `number-format.js` and the
   applied scoped preferences (`readNumberPreferences`/`subscribeNumberPreferences`), passing exact
   decimal strings. Do not use `Number` on amounts or sum in the browser. Until `main.jsx` wiring
   exists, components default to verbatim source text (safe, not pretty).
5. **Preserve state and limits.** Do not lose Home custom sections/order or Compare isolation by
   ISO/basis/period; no monetary ranking across ISOs; no cross-currency or cross-company totals;
   unavailable, partial, unpublished and zero stay distinct; missing values never become zero.
6. **Proof.** Keep route/component tests with synthetic fixtures; a change visible at the DOM adds or
   updates an e2e spec. `e2e/company-first-acceptance.spec.js` currently guards the 23-entry
   inventory and shell behaviour and gates future `.jo-cf`/`data-company-first` checks.

## 7. Pending platform requests (main.jsx / user & workspace keys)

These are not yet in source at `e72479a`; the contracts above were written for them:

1. **Supply scoped identity to the client.** `companies/myAccess()` currently returns `{ roles }`
   only and `main.jsx` comments that a profile/name payload is future. The host/platform must provide
   a stable signed-in **user key** and **workspace key** (for example from the approuter current-user
   contract or a server field). Do not use hostname, origin or location as a fallback. `settings.jsx`
   accepts either `numberPreferencesScope: { user, workspace }` or `userKey` + `workspaceKey`.
2. **Wire `main.jsx` to Numbers & Currency preferences.** Read `readNumberPreferences(storage,
   scope)`, pass `numberPreferences` + `onNumberPreferencesChange` to `SettingsPage`, subscribe with
   `subscribeNumberPreferences`, and handle cross-tab `storage` events with
   `numberPreferencesFromStorageEvent` for the scoped key. Pass applied preferences to report/Home
   consumers so Save applies across the mounted app without a refetch. `preferences.js` currently
   documents this as an integration follow-up; no `main.jsx` code reads it yet.
3. **Route props are already passed.** No `main.jsx` change is needed for tab/slice deep links;
   remaining report pages must consume `routeTab`/`routeSlice`/`onRouteState` (section 5). Do not
   move company scope into the hash.
4. **Home/Compare/Area shell integration.** The shell keeps one `h1` and the existing sidebar;
   those pages import from `app/dashboard/company-first/index.js` and inject formatting. Any new
   server summary or contract change goes through its owning service/unit first.

## 8. Tests and synthetic fixtures

There is no build step for documentation, and the library is ESM/JSX built by `app/dashboard/build.js`.

```sh
node --test test/number-format.test.js test/preferences-numbers.test.js \
  test/company-first-components.test.js test/company-first-inventory.test.js
npm run lint
npm run typecheck
npm run build:app
npm test                # full unit suite (CI is Ubuntu; on Windows the test:hana-case script uses POSIX env syntax)
npm run e2e             # builds the app, then runs Playwright (needs a free JOD_E2E_PORT per worktree)
npx playwright test e2e/company-first-acceptance.spec.js
```

- `test/number-format.test.js`: exact formatter acceptance, roles, formats, residuals, mixed ISO,
  identifiers and sort comparison.
- `test/preferences-numbers.test.js`: field validation, scoped keys and isolation, legacy migration,
  blocked/corrupt storage, live notifications, no hostname fallback, Escape rule.
- `test/company-first-components.test.js`: helper and rendered-component tests (primitives, charts,
  company hierarchy, renderer accept/reject), using `example-fixture.js`.
- `test/company-first-inventory.test.js`: frozen 23-entry route/registry inventory.
- `app/dashboard/company-first/example-fixture.js`: synthetic component/demo/panel fixtures (never
  production data). `e2e/v3-fixtures.js` and the acceptance specs use synthetic route-mocked data;
  no SAP evidence, real credential or business row belongs in any fixture.
- `e2e/settings-numbers.spec.js` (added by PR #406) covers the Settings Numbers & Currency card on
  the mounted app with synthetic mocks; while `main.jsx` wiring is pending it records the unscoped
  in-tab behaviour, and `test/settings-numbers-ui.test.js` covers scoped rendering, payload,
  isolation and corrupt fallback. `test/report-shell-company-first.test.js` and
  `e2e/report-shell-company-first.spec.js` cover the PR #404 report shell and typed values.
