# Company First component library (lane C / work package 1B)

Reusable, prop-driven presentation components for the Phase 2 Company First
screens. Everything lives in this folder so the shared shell, router, Home
and report owners can integrate it without this lane editing their files.
Nothing here fetches data, calculates a financial measure, formats money with
`Number`, stores business data or talks to SAP.

## Files

| File | Purpose |
|---|---|
| `styles.js` | Scoped `.jo-cf` stylesheet, token mapping, container queries, focus/motion/forced-colors rules |
| `model.js` | Pure Node-testable helpers: exact decimal/BigInt geometry, states, search/sort, expansion IDs, aria labels, composition/comparison guards, filter labels |
| `primitives.jsx` | `CompanyFirstSurface`, `StatePanel`, `KpiWidget`, `FinancialTable`, `FilterBar`, `useSettledAnnouncement` |
| `charts.jsx` | `TrendChart`, `CompositionChart`, `AgeingChart`, `ComparisonChart`, `ChartDataTable`, `useChartWidth`, `disposeChart` |
| `company-table.jsx` | `CompanyHierarchy` (alias `CompanyTable`) with expandable rows and responsive cards |
| `renderers.jsx` | Allowlisted `PANEL_RENDERERS` map and `PanelRenderer` / `resolvePanelRenderer` |
| `example-fixture.js` | Clearly synthetic test/integration fixtures only — never import into production |
| `index.js` | Public re-exports |

Tests: `test/company-first-components.test.js` (Node `node:test`; pure
helpers plus esbuild/ReactDOMServer render checks for primitives, charts,
CompanyHierarchy and PanelRenderer).

## Integration shape

```jsx
import {
  CompanyFirstSurface, FilterBar, TrendChart, CompositionChart, CompanyHierarchy,
} from './company-first/index.js';

<CompanyFirstSurface title={pageTitle} ariaLabel="Company overview">
  <FilterBar applied={applied} draft={draft} onApply={applyScope} onCancel={cancelDraft}
    onCurrencyChange={changeCurrency} onReviewCoverage={openCoverage} />
  <div className="cf-panels">
    <TrendChart model={trend} selectedKey={selectedPeriod} onSelect={selectPeriod}
      onModeChange={setMode} onDrill={drill} formatValue={formatValue} formatExact={formatExact} />
    <CompositionChart model={composition} onSelect={drillOrigin} formatValue={formatValue} formatExact={formatExact} />
  </div>
  <CompanyHierarchy rows={companies} expanded={expanded} onToggle={toggleCompany}
    onToggleAll={toggleVisible} onFocus={focusCompany} onDrill={openReport}
    query={query} onQueryChange={setQuery} sort={sort} onSortChange={setSort}
    formatValue={formatValue} formatExact={formatExact} />
</CompanyFirstSurface>
```

The component returns the scoped `.jo-cf` section and loads the stylesheet once.
The host keeps its sidebar, header, one `h1` and breadcrumbs; do not add a
second page title. Where the host page already supplies the title, omit
`title` on `CompanyFirstSurface` and pass `ariaLabel`.

### Display-only contract

Display props never grant access. The integration owner resolves route IDs,
scope, publication version, source metadata and compatible time/units on the
server first. `PanelRenderer` rejects `schema !== 1`, `access === false` /
`denied === true`, unknown `kind` and `supported === false` with visible state
primitives. Never pass unvalidated server HTML; all text is rendered as React
text (no `dangerouslySetInnerHTML`).

### Flags and unvetted names

The `.cf-flag-*` swatch rules in `styles.js` are additive presentation only.
A flag is rendered only when the caller supplies explicit, trusted metadata in
`row.flagClass` and `authorisedFlagClass(row)` accepts it; ISO currency,
country text and company code never infer a flag. `permittedCompanyName(row)`
returns only an explicitly supplied `permittedName` and never falls back to an
unvetted `row.name`; `nameWithheld: true` or `permittedName: null` yields an
empty name. Tests in `test/company-first-components.test.js` prove no name or
flag appears without that authorised metadata.

### Money and formatting

Money and counts arrive as exact decimal strings (`"4307094.84"`, `"0.00"`,
`"727"`). The library never parses money with `Number`, never sums rows, never
converts currencies and never creates a multi-currency total. Formatting is
injected:

- `formatValue(decimal, meta)` — visible display text (wire the lane 1A shared
  formatter here). `meta` includes `{ kind, iso, state, measure }`.
- `formatExact(decimal, meta)` — exact accessible/table/tooltip text; defaults
  to `formatValue`, which defaults to the verbatim source string.
- A formatter may return display text or a structured result
  `{ text, isoIncluded }`. When detail/table/chart code adds an ISO code it
  uses `formatterIso` / `formattedWithIso` (or an explicit `isoIncluded` prop):
  the helper checks for an existing ISO token, so `"EUR 1.00"` or
  `"1.00 EUR"` is never shown as `"EUR 1.00 EUR"`, while `"1.00"` becomes
  `"1.00 EUR"`. Mixed-context text such as `"EURO 1.00"` or `"USD 1.00"` is
  not mistaken for an already shown EUR code. Tests cover ISO on/off and mixed
  context at both helper and rendered-component level.

For screen reader names and expandable breakdowns the components use the raw
exact decimal string plus ISO, effective dates and state. A `0` / `"0.00"`
cell in `ready` state is formatted by the injected formatter and is never
turned into a dash; `empty`, `unpublished`, `denied`, `unsupported`, `error`,
`loading` and `truncated` never become zero.

### Cell, company and state shapes

```js
// Cell (contracts.js Cell shape and a simpler string value are both accepted)
{ state: 'ready' | 'partial' | 'stale' | 'empty' | 'unpublished' | 'error' |
         'denied' | 'unsupported' | 'loading' | 'truncated',
  value: '4307094.84',           // or { kind, decimal, iso }
  iso: 'EUR', kind: 'money',
  reason: '...', hint: '...', source: { id, version, dateBasis, coverage, asOf } }

// Company row
{ code: 'SY01', permittedName: 'Synthetic Alpha Ltd', iso: 'EUR',
  country: 'IE', flagClass: 'cf-flag-ie', // optional; authorised metadata only, never inferred
  coverage: { label: 'Reported', tone: 'good' }, // or row.cells.coverage
  cells: { invoiced, paid, committed, openCommitment, poCount, coverage },
  detail: { periodLabel, effectivePeriods, status, breakdown: [{ label, value, iso }],
            kpis: [{ label, value, iso, kind }], trend: { label, value, iso },
            trendModel: TrendChartModel, limitation, note, message },
  drill: { /* identifiers only; never raw business values or names in URLs */ } }
```

Only an explicitly supplied `permittedName` is displayed or searchable;
`permittedCompanyName(row)` never falls back to an unvetted `name`.
`nameWithheld: true`, `permittedName: null` or a missing `permittedName` hides
the name; only code and ISO remain searchable. Search matches code, permitted
name and ISO only, filtering locally without changing global KPIs or
expansions. Expansion state is never mutated by search, so clearing search
restores prior expansions.

## Components

### `CompanyHierarchy` / `CompanyTable`

- Columns: Company (disclosure button with chevron, optional supplied flag,
  code and permitted name), Currency (ISO), finance measures Invoiced, Paid,
  Committed, Open commitment, or procurement measures PO count, Committed,
  Open commitment, and Coverage. Override measure columns with
  `columns: [{ key, label, monetary, measureId }]`; map service fields to those
  keys in the row's `cells`.
- Stable default order by permitted name/code. Monetary column sorting refuses
  mixed ISO currencies (renders plain headers, no ranking). Counts sort across
  currencies. Missing values always sort last. Ties stay stable.
- Disclosure is a real `<button>` with `aria-expanded`, `aria-controls` (when
  open, matching `ui.jsx` NavPair convention), stable IDs from
  `expansionIds(code, idPrefix)` (`cf-row-CODE`, `cf-detail-CODE`). Enter/Space
  work natively. No row click handler, no nested buttons or swallowed links.
- Expand all / Collapse all acts only on visible matching rows, shows the
  visible count (for example `Expand all (3)`), and announces the count in its
  aria-label. Clearing search never clears expansions.
- Every selected company stays represented; missing/unpublished rows render
  state text and expand to a message with no invented amount.
- Expanded detail shows effective periods, status, approved breakdown, KPI /
  trend cards, limitation/note and real buttons `Focus chart` (`onFocus(code,
  row)`) and `View report` (`onDrill({ ...row.drill, company: code })`).
  Supply `detailRenderer(row, helpers)` to replace the default detail. Rows
  with no detail show the supplied message or "No publication for CODE. No
  amount has been assumed" when unpublished.
- For an approved company trend inside the detail, supply the owner's
  `TrendChart` model as `row.detail.trendModel` and a `trendRenderer(model,
  context)` prop (for example a compact wrapper around `TrendChart`). The
  default detail renders it in a labelled `cf-detail-trend` region; `context`
  carries `{ row, code, name, periodLabel, formatValue, formatExact }`, and
  `detailRenderer` helpers include `trendRenderer` too. Without
  `trendRenderer`, the default stays the supplied `trend` KPI summary: this
  library never fabricates a monthly series or trend from annual totals, and
  an unvalidated client-generated trend would be dishonest. Both `trendRenderer`
  and `detailRenderer` are covered by render tests.
- No footer totals of any kind. `footnote` and `onCurrencyNotes` are optional
  text/action from the caller.
- Controlled/uncontrolled: `expanded` + `onToggle`/`onToggleAll`, `query` +
  `onQueryChange`, `sort` + `onSortChange`. Uncontrolled works with internal
  state. Whole-table `state` supports loading/empty/error/denied/unsupported/
  truncated/partial/stale; cell-level states support all ten.

### `TrendChart`

`model`: `{ state, title?, subtitle?, meta: { metric, unit, population, period, coverage },
rows: [{ key, label, value, iso?, status?, country?, company? }], kind: 'money'|'count'|'rate',
iso, company, summary?: { value, label?, unit?, iso?, kind?, change? }, mode?, note }`

- Line/Bars toggle (`mode` + `onModeChange`, or internal) without touching any
  filter props or selection. `selectedKey` + `onSelect` (or internal); points
  use a roving tabindex (one point is a tab stop, arrows/Home/End move focus
  and selection among points; Enter/Space select; pointer works too). `onReset`
  runs on Reset, otherwise `onSelect(null)` clears the selection.
- Single period renders a dot plus the exact value line (ISO added at most
  once through `formatterIso`). Null/invalid values are gaps: the line breaks,
  no interpolation, no bar; genuine zero is a point at the baseline; negatives
  render signed and visually distinct (shape/colour + sign in labels/table).
  Exact value/ISO/status/company/country are in the tooltip, selected-point
  detail, aria labels and accessible table.
- `summary` is displayed only as supplied (never computed client-side).
- `useChartWidth` observes content width with `ResizeObserver` cleanup; label
  density follows the reference (`showXLabel`). `disposeChart(instance)` is
  available for a future instance-based chart (ECharts/TanStack are not
  installed, so this library uses React/SVG primitives with the same thin
  interface).

### `CompositionChart`

`model`: `{ state, title?, subtitle?, meta, variant?: 'origin'|'order-status',
originSupported?, orderStatusSupported?, supported?, reason?, denominator,
denominatorLabel?, centerKey?, centerLabel?, parts: [{ key, label, value,
kind?: 'supported'|'unresolved'|'excluded' }], iso?, kind?, note }`

- Part-to-whole ring (142px desktop; 112px <=1120, 100px <=590) with legend and
  centre share. `compositionGuard` rejects: unsupported slices, origin without
  `originSupported: true`, order status without `orderStatusSupported: true`,
  missing/invalid/negative/zero denominator, negative part, missing part value,
  and parts that do not add to the stated denominator. Labels (including
  neutral direct-invoice wording) are displayed verbatim from props; the
  component never invents "No PO" or order-status labels.
- `unresolved` and `excluded` parts are listed outside the ring and excluded
  from the share. The denominator label is always shown. Shares use BigInt
  ratios; no money arithmetic. Accessible table lists category, exact value,
  share and treatment. Legend items are buttons only when `onSelect` is given.

### `AgeingChart` / `ComparisonChart`

`Ageing`: `model = { state, title?, meta, kind?, iso?, buckets: [{ key, label,
value, iso?, status?, stateLabel?, detail? }], note }` — ordered exactly as
supplied, never re-sorted or aggregated. Signed bars include visible negative
values; missing buckets stay visible with their label.

`Comparison`: `model = { state, title?, meta, kind: 'money'|'count'|'rate',
iso?, rows: [{ key, label, value, iso?, detail?, status? }], note }` — named
horizontal bars in caller order with optional caller-supplied `detail` text
(for example numerator/denominator). Monetary comparisons are rejected if
rows disagree on ISO or omit ISO. `onSelect` makes bars real buttons. Both
include coverage caption, exact accessible table and empty/unsupported states.

### `StatePanel`, `KpiWidget`, `FinancialTable`

All ten states: `loading`, `empty`, `unpublished`, `error`, `denied`,
`unsupported`, `ready`, `partial`, `stale`, `truncated`. `loading` shows a
skeleton reserving space; error/truncated accept `onRetry` (truncated label
"Next step" by default); denied shows no values; unsupported shows reason;
partial/stale keep children plus limitation, source coverage/version/as-of
dates. Published zero is formatted by the injected formatter. State changes
are announced once through a polite live region. `FinancialTable` is a small
state-aware generic table with no client totals.

### `FilterBar`

Presentational only; scope dialog mechanics (copy applied to draft, focus
trap, Escape return, validation of dates) belong to lane 1C/integration.

- Applied summary shows once, from `applied` only: Companies, Period, Company
  currency, Reporting. Empty selection is "No companies selected", never "All".
  `currencySummaryLabel` produces "Company currencies · N currencies kept
  separate" when multiple currencies are in scope.
- Partial data shows one concise warning with a `Review coverage` button.
- Currency selector includes a disabled EUR option and one short explanation
  (`DEFAULT_EUR_EXPLANATION` or `currencyExplanation`).
- When `draft` is non-null, it renders separately (never replacing applied);
  Apply is disabled unless `draftValid(draft)` (empty array/string is invalid;
  `'all'` is valid). Escape calls `onCancel`; Cancel calls `onCancel`; Apply
  calls `onApply(draft)` only when valid. Report an error via `draft.error` text
  only if the caller needs a server-side validation message.

### `PanelRenderer` / `PANEL_RENDERERS`

`table → CompanyHierarchy`, `trend → TrendChart`, `composition →
CompositionChart`, `ageing → AgeingChart`, `comparison → ComparisonChart`,
`kpi → KpiWidget`. The panel config uses `schema: 1`. The shared `panelGate`
(used by both `resolvePanelRenderer` and `PanelRenderer`) rejects unknown
schema, denied access, unknown kind, incompatible/slice-unsupported and
`supported: false` identically; `resolvePanelRenderer` returns `null` and
`PanelRenderer` renders the matching visible state. `panel.data` is the plain
presentation-props object (for example `{ model }` for charts, `{ rows, mode,
periodLabel }` for tables) already fetched by the owner; it is validated as a
plain object, never eval'd and never treated as a URL. Explicit component
props override `panel.data`. Invalid data renders an unsupported state. See
`EXAMPLE_PANELS` in `example-fixture.js` (synthetic test/demo config) and the
PanelRenderer success/rejection render tests.

## Reference fidelity and deliberate differences

Matches `Design/Reference-exact.css` and the approved HTML content: panel
radius 17px, padding 21px 24px, `cf-panels` grid `minmax(0,1.95fr)
minmax(315px,1fr)` with 18px gap, behaviour at container widths 1120/850/590
(plus safe wrapping at 320px), table paddings and muted company name, unit
tags, selected row tint, expanded inner panel with 3px accent border and
padding 17px 24px 20px 55px, mini-card grid, notice tile, ring geometry
(SVG viewBox 120, r 50, stroke 14), legend/bar layouts, 31px/18px headings,
32px metric, reduced motion and focus-visible ring. Host tokens in
`styles.css` map to `--cf-*` (`--ink`, `--sub`, `--blue`, `--line`, `--paper`,
`--bg`, `--mist`, `--shade`, `--focus`) with the reference light values as
fallbacks; dark theme uses the host `:root[data-theme='dark']` selector.

Deliberate content/contract differences from the standalone preview:

- No demo masthead, header, profile menu or two-tab navigation; the host shell
  keeps the approved sidebar/header. `CompanyFirstSurface` adds no second page
  title unless asked.
- No invented preview data, simulated month series, rate arithmetic or
  `localStorage` sample format. Values, shares, deltas and breakdowns are
  supplied by approved server measures; the format dialog belongs to lane 1A.
- Company table adds an explicit Coverage column (state/badge from supplied
  data, never inferred as "Complete") and uses the Company cell as the
  disclosure control instead of a clickable table row, so child buttons and
  links are never swallowed. Rows become labelled cards below 850px via
  container queries.
- Sortable headers are keyboard buttons with `aria-sort`; monetary sorting is
  suppressed when multiple ISOs are present. Default order is stable by
  permitted name/code rather than preview array order.
- Composition and order-status slices render only when props confirm they are
  supported; unresolved/excluded buckets stay visible and denominator is
  labelled.
- Flag gradients render only when trusted metadata supplies an authorised
  `flagClass` accepted by `authorisedFlagClass`; no flag is inferred from ISO,
  country or company code. Only `permittedName` is displayed; unvetted `name`
  is never used.
- Charts use React/SVG with real buttons, tooltips and accessible tables;
  ECharts/TanStack dependencies were not added.
- Focus trap/Escape return for dialogs, URL/back/reload restoration and
  request cancellation belong to the scope and integration owners; this
  library exposes props and callbacks for them.

## Verification

Run from the worktree root:

```sh
node --test test/company-first-components.test.js
npm run lint
npm run typecheck
npm run build:app
```

No SAP evidence, real data, credentials or owner-only changes are part of
this library.
