// Home: Financial overview (UI revamp V2 plan section 4.2; decisions D1, D3, D4).
//
// Wired by the shell at #/home (UI-15 replaced the welcome panel).
//
// Wiring contract:
//   <HomePage view={view} onNavigate={onNavigate} areas={areas} needsYouCount={n} />
//   - view: null when no scope is chosen, else { companies, from, to } as the
//     shell already builds it ('all' or a comma-joined company list; from/to
//     are '' when no date range was chosen). With no view the component shows
//     only the "Choose a scope" panel: no figures, no zeros, and the shell
//     owns the scope UI (decision D3).
//   - onNavigate(target): ONE convention. `target` is either a registered
//     report page id ('invoiced', 'paid', 'committed', 'open-commitment',
//     'fiscal-trend'), the shell route target 'needs' (the Needs you
//     panel's "View Needs you" button; the shell maps it to its Needs you
//     route), or an area target 'area:<areaId>' (for example
//     'area:payables'), which the shell maps to the #/area/<areaId> route.
//     Hash strings such as '#/area/payables' are NOT passed.
//   - areas: optional [{ id, name (or title), blurb (or description) }]. When
//     the prop is absent or empty the five areas from plan section 3.1 are
//     used. No area card carries a figure.
//   - needsYouCount: optional published-check count. The Needs you panel is
//     rendered only when this prop is provided and greater than zero; when it
//     is absent or zero the panel is omitted entirely (plan section 4.5: an
//     unpublished check yields no count, never a design number).
//
// Rules kept (plan section 2): the browser only formats. Money is never
// coerced through Number, summed, netted or converted, and currencies are
// never combined. The four KPI cards show ONE compact primary figure (string
// rounding display-only); every exact returned string stays verbatim in the
// card's Details. Chart bar/arc lengths are presentation scaling only (the
// BigInt magnitude pattern already used by pages/invoiced and
// pages/fiscal-trend); they never change a displayed figure. Unknown is shown
// as an em dash, never as zero. When a service is unpublished (424
// SourceNotPublished) the card/panel shows the dash and "Not published yet".
import { useEffect, useRef, useState } from 'react';
import { dated, text } from './api.js';
import {
  DEFAULT_ORDER, clearOrder, loadOrder, moveSection, normalizeOrder, saveOrder,
} from './home-layout.js';
import { HomeChart } from './home-chart.jsx';
import { buildMonthDrill, fiscalPeriodMonth, monthLabel } from './home-drill.js';
import { serializeSlice, sliceMonthRange } from './report-slice.js';
import styles from './home-styles.js';

const INVOICED = 'odata/v4/invoiced/';
const PAID = 'odata/v4/paid/';
const COMMITTED = 'odata/v4/committed/';
const OPEN_COMMITMENT = 'odata/v4/open-commitment/';
const FISCAL = 'odata/v4/fiscal-periods/';
const FISCAL_COLUMNS = ['version', 'company_code', 'fiscal_year', 'fiscal_period', 'basis', 'currency', 'origin', 'total', 'lines'];
const FISCAL_ORDER = ['company_code', 'fiscal_year', 'fiscal_period', 'basis', 'currency', 'origin'];
const FISCAL_PAGE = 200;
// V3 "Customize Home" order: four fixed section slots, saved in this browser only.
// The key is namespaced by host so two deployments on one browser profile do
// not share a layout. The browser profile is the user preference identity; it
// stores layout order only, never emails or financial data.
function orderStorageKey() {
  try {
    const host = window.location?.hostname;
    return `jones-one:v3:home-order:${typeof host === 'string' && host ? host : 'local'}`;
  } catch {
    return 'jones-one:v3:home-order:local';
  }
}
const SECTION_LABELS = {
  figures: 'Key figures',
  insights: 'Trends and breakdowns',
  attention: 'Needs You',
  areas: 'Business areas',
};
const LAYOUT_NOTE = 'Changes apply only after Save layout.';
const DEFAULT_LAYOUT_NOTE = 'Default order restored in the draft.';

const DEFAULT_AREAS = [
  { id: 'procurement', name: 'Procurement', blurb: 'Purchase orders, commitments, receipts and ageing.' },
  { id: 'payables', name: 'Payables', blurb: 'Invoiced, paid and invoice timing.' },
  { id: 'projects', name: 'Projects & subcontracts', blurb: 'Down-payment chains and chain lines.' },
  { id: 'suppliers', name: 'Suppliers', blurb: 'Spend by supplier class and suppliers by PO count.' },
  { id: 'group-finance', name: 'Group finance', blurb: 'Fiscal trend and invoiced comparisons by company.' },
];

const SERIES_COLOURS = ['var(--accent)', 'var(--good)', '#4688c7', '#b7791f', '#8b67c9', '#c2517d'];
const BUCKET_LABELS = {
  CREDITOR: 'Creditor', SUBCONTRACTOR: 'Subcontractor', INTERNAL_EMPLOYEE: 'Internal employee',
  INTERCOMPANY: 'Intercompany', PROVISIONAL_OTHER: 'Provisional other', UNCLASSIFIED: 'Unclassified',
};

const basisLabel = (basis) => (basis === 'LOCAL' ? 'Local' : 'Document');
const originLabel = (origin) => (origin === 'NON_PO' ? 'No PO' : origin);
const basisRank = (basis) => (basis === 'DOCUMENT' ? 0 : basis === 'LOCAL' ? 1 : 2);
const periodKey = (row) => `${row.fiscal_year}|${row.fiscal_period}`;
const periodLabel = (row) => `${row.fiscal_year} / ${String(row.fiscal_period).padStart(2, '0')}`;
const isUnpublished = (error) => error?.code === 'SourceNotPublished' || error?.status === 424;

// Exact-decimal magnitude at a shared scale, for bar/arc lengths only. This is
// the pattern pages/invoiced/index.jsx (CompanyBars) already uses: comparing
// magnitudes to scale a bar, never adding money or producing a figure.
function exactSigned(amount, scale) {
  const match = /^(-?)(\d+)(?:\.(\d+))?$/.exec(String(amount));
  if (!match) return 0n;
  const magnitude = BigInt(`${match[2]}${(match[3] ?? '').padEnd(scale, '0')}`);
  return match[1] === '-' ? -magnitude : magnitude;
}

function scaleOf(amounts) {
  let scale = 0;
  for (const amount of amounts) {
    const places = String(amount).split('.')[1]?.length ?? 0;
    if (places > scale) scale = places;
  }
  return scale;
}

function maxMagnitude(amounts, scale) {
  let largest = 0n;
  for (const amount of amounts) {
    const magnitude = exactSigned(amount, scale);
    const absolute = magnitude < 0n ? -magnitude : magnitude;
    if (absolute > largest) largest = absolute;
  }
  return largest;
}

// Display-only compact amount from the exact decimal string: one half-up
// rounding to two decimals at the chosen k/m scale. The suffix comes from the
// unrounded magnitude, promoting to the next suffix when the rounded result
// reaches it (for example 999995 -> 1.00m, 999994.995 -> 999.99k). String and
// BigInt only; money never passes through Number(). The unrounded string stays
// in the title and Details.
function formatCompactAmount(amount) {
  const match = /^(-?)(\d+)(?:\.(\d+))?$/.exec(String(amount).trim());
  if (!match) return String(amount);
  const negative = match[1] === '-';
  const fraction = match[3] ?? '';
  const magnitude = BigInt(match[2] + fraction);
  if (magnitude === 0n) return '0.00';
  const scale = 10n ** BigInt(fraction.length);
  const roundHundredths = (divisor) => {
    const numerator = magnitude * 100n;
    const denominator = scale * divisor;
    const quotient = numerator / denominator;
    return numerator % denominator * 2n >= denominator ? quotient + 1n : quotient;
  };
  let suffix = '';
  let divisor = 1n;
  if (magnitude >= 1000000n * scale) { suffix = 'm'; divisor = 1000000n; }
  else if (magnitude >= 1000n * scale) { suffix = 'k'; divisor = 1000n; }
  let rounded = roundHundredths(divisor);
  while (rounded >= 100000n && suffix !== 'm') {
    suffix = suffix === '' ? 'k' : 'm';
    divisor *= 1000n;
    rounded = roundHundredths(divisor);
  }
  if (rounded === 0n) return '0.00';
  return `${negative ? '-' : ''}${rounded / 100n}.${String(rounded % 100n).padStart(2, '0')}${suffix}`;
}

// Hundredths of a percent as a plain string, without parsing money text.
function formatPct(hundredths) {
  return `${hundredths / 100n}.${String(hundredths % 100n).padStart(2, '0')}`;
}

function formatSignedPct(hundredths) {
  return hundredths < 0n ? `-${formatPct(-hundredths)}` : formatPct(hundredths);
}

// Bar length out of the half-track (0 to 50.00%) so negatives can grow left.
function barWidthPct(amount, largest, scale) {
  if (!largest) return '0.00';
  const magnitude = exactSigned(amount, scale);
  const absolute = magnitude < 0n ? -magnitude : magnitude;
  return formatPct(absolute * 5000n / largest);
}

async function read(url, signal) {
  const response = await fetch(url, { signal });
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    throw Object.assign(new Error(body.error?.message ?? `Request failed (${response.status})`), {
      status: response.status, code: body.error?.code,
    });
  }
  return response.json();
}

function scrollTable(event) {
  if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
  event.preventDefault();
  event.currentTarget.scrollLeft += (event.key === 'ArrowRight' ? 1 : -1) * Math.round(event.currentTarget.clientWidth * 0.8);
}

function sortedTotals(totals) {
  return [...(totals ?? [])].sort((left, right) => basisRank(left.basis) - basisRank(right.basis));
}

function readinessText(readiness) {
  if (readiness === 'partial') return 'Partial coverage';
  if (readiness === 'wrong-period') return 'No data for the selected dates';
  if (readiness === 'no-data') return 'No data returned for this selection';
  return '';
}

function coverageMeta(data, noDates, selectedLabel) {
  const version = data?.version ?? 'unknown';
  if (noDates) return `Version ${version} · No date range applies`;
  const coverage = data?.covered_from && data?.covered_to ? `${data.covered_from} to ${data.covered_to}` : 'unavailable';
  return `Version ${version} · Coverage ${coverage}${selectedLabel ? ` · Selected ${selectedLabel}` : ''}`;
}

// Short, honest date basis per card. A selected range is shown only where it
// applies (Open Commitment is date-free).
function dateBasisText(dateBasis, noDates, selectedLabel) {
  if (noDates) return 'no date range applies';
  return selectedLabel ? `${dateBasis} (${selectedLabel})` : dateBasis;
}

// Shared loading / unpublished / error block for a panel. Loading and 424 are
// role=status; other failures are an alert with a refresh.
function PanelStatus({ label, state, onRefresh }) {
  if (state.loading) return <p role="status" className="home-status">Loading {label.toLowerCase()}…</p>;
  if (isUnpublished(state.error)) {
    return <p role="status" className="home-status"><span aria-hidden="true">— </span>Not published yet</p>;
  }
  if (state.error) {
    return <p role="alert" className="home-error">
      {state.error.code === 'VersionChanged'
        ? `The ${label} data version changed. This section’s previous values are withheld. `
        : `${label} could not be loaded: ${state.error.message}. `}
      <button type="button" onClick={onRefresh}>Refresh report</button>
    </p>;
  }
  return null;
}

// Slice for the Invoiced Rows page that matches the returned rows behind a
// single-company figure. Company and basis always travel; currency travels
// when all matching rows share one currency, and origin only when one row
// matches, so the rows page is never narrowed to a subset it did not display.
function matchingRowsSlice(localRows, primary) {
  const source = localRows.length > 0 ? localRows : (primary ? [primary] : []);
  if (source.length === 0) return null;
  const companies = new Set(source.map((item) => item.company_code));
  const bases = new Set(source.map((item) => item.basis));
  const currencies = new Set(source.map((item) => item.currency));
  const origins = new Set(source.map((item) => item.origin));
  if (companies.size !== 1 || bases.size !== 1) return null;
  const [company] = companies;
  const [basis] = bases;
  if (!company || !basis) return null;
  const base = serializeSlice({ company, basis });
  if (!base || base !== `company=${company};basis=${basis}`) return null;
  const slice = { company, basis };
  if (currencies.size === 1) {
    const [currency] = currencies;
    const withCurrency = serializeSlice({ company, basis, currency });
    if (withCurrency === `${base};currency=${currency}`) {
      slice.currency = currency;
      const [origin] = origins;
      if (origins.size === 1 && (origin === 'PO' || origin === 'NON_PO')) {
        const withOrigin = serializeSlice({ company, basis, currency, origin });
        if (withOrigin === `${withCurrency};origin=${origin}`) slice.origin = origin;
      }
    }
  }
  return slice;
}

// One KPI card. The heading button stretches over the card (see
// home-styles.js .home-kpi-open::after), so the card opens the report; the
// Details block, the View matching rows action and the refresh button sit above
// that overlay.
//
// One headline only, never a stack. Single-company scope shows each returned
// LOCAL row as its own exact compact figure (EUR 32.50m · DKK 1.20m, or one
// origin-labelled figure per LOCAL row when one currency has several origins),
// never summed across currencies or origins. With no LOCAL row at all, the card
// plainly says only Document rows were returned and names the first returned
// row's basis and origin subtotal. Multi-company and All have no pooled
// headline: Group EUR has no server contract, so they say so and count the
// returned currencies. Every returned exact row stays verbatim in Details with
// version and coverage.
function KpiCard({
  label, reportId, state, dateBasis, noDates = false, selectedLabel = null, singleCompany,
  onOpen, onRefresh, onViewRows,
}) {
  const data = state.data;
  const returnedTotals = data?.totals ?? [];
  const totals = data ? sortedTotals(returnedTotals) : [];
  const localRows = returnedTotals.filter((item) => item.basis === 'LOCAL');
  const singleLocalRow = localRows.length === 1 ? localRows[0] : null;
  const fallbackRow = localRows.length === 0 ? returnedTotals[0] ?? null : null;
  const primary = singleCompany ? (singleLocalRow ?? fallbackRow) : null;
  const multiLocal = singleCompany && localRows.length > 1;
  const sameCurrencyOrigins = (row) => localRows.filter((item) => item.currency === row.currency).length > 1;
  const localFigures = localRows.map((row) => {
    const originPart = sameCurrencyOrigins(row) && row.origin ? ` (${originLabel(row.origin)})` : '';
    return `${row.currency} ${formatCompactAmount(row.total)}${originPart}`;
  });
  const compact = primary
    ? `${primary.currency} ${formatCompactAmount(primary.total)}`
    : localFigures.join(' · ');
  const valueTitle = primary
    ? `Exact amount as returned: ${primary.total} ${primary.currency}`
    : multiLocal
      ? `Exact amounts as returned: ${localRows.map((row) => `${row.total} ${row.currency}`
        + `${sameCurrencyOrigins(row) && row.origin ? ` (${originLabel(row.origin)})` : ''}`).join(' · ')}`
      : undefined;
  const basisText = dateBasisText(dateBasis, noDates, selectedLabel);
  const currencyCount = distinctInOrder(totals.map((item) => item.currency)).length;
  const currenciesText = `${currencyCount} ${currencyCount === 1 ? 'currency' : 'currencies'} returned`;
  const readiness = data ? readinessText(data.readiness) : '';
  const unpublished = isUnpublished(state.error);
  const onlyDocument = singleCompany && localRows.length === 0 && returnedTotals.length > 0
    && returnedTotals.every((item) => item.basis === 'DOCUMENT');
  const matchingSlice = singleCompany && reportId === 'invoiced'
    ? matchingRowsSlice(localRows, primary)
    : null;
  const openLabel = compact ? `Open ${label} report: ${compact}` : `Open ${label} report`;
  return (
    <article className="card hoverable kpi home-kpi" data-kpi={reportId}>
      <button type="button" className="home-kpi-open" onClick={() => onOpen(reportId)}
        aria-label={openLabel}>
        <span className="kpi-label home-kpi-label">{label}</span>
        <span className="home-kpi-arrow" aria-hidden="true">›</span>
      </button>
      {state.loading && <>
        <span className="home-kpi-value">…</span>
        <span role="status" className="home-kpi-sub">Loading {label.toLowerCase()}…</span>
      </>}
      {!state.loading && unpublished && <>
        <span className="home-kpi-value">—</span>
        <span className="home-kpi-sub">Not published yet</span>
      </>}
      {!state.loading && state.error && !unpublished && <>
        <span className="home-kpi-value">—</span>
        <p role="alert" className="home-error">
          {state.error.code === 'VersionChanged'
            ? 'Data version changed. Previous values are withheld. '
            : `Could not be loaded: ${state.error.message}. `}
          <button type="button" className="home-refresh" onClick={onRefresh}>Refresh report</button>
        </p>
      </>}
      {!state.loading && data && <>
        {singleCompany && compact && <>
          <span className="home-kpi-headline">
            <span className="home-kpi-value" title={valueTitle}>{compact}</span>
            {matchingSlice && (
              <button type="button" className="home-kpi-rows"
                title={`View Invoiced rows for ${matchingSlice.company} · ${basisLabel(matchingSlice.basis)}`
                  + `${matchingSlice.currency ? ` · ${matchingSlice.currency}` : ''}`
                  + `${matchingSlice.origin ? ` · ${originLabel(matchingSlice.origin)}` : ''}`}
                onClick={() => onViewRows?.(matchingSlice)}>View matching rows</button>
            )}
          </span>
          {multiLocal && (
            <span className="home-kpi-sub home-kpi-basis">
              Local basis · {distinctInOrder(localRows.map((item) => item.currency)).join(', ')} · {basisText}
            </span>
          )}
          {!multiLocal && singleLocalRow && (
            <span className="home-kpi-sub home-kpi-basis">
              Company currency · {primary.currency} · {basisText}
            </span>
          )}
          {!multiLocal && !singleLocalRow && (
            <span className="home-kpi-sub home-kpi-basis">
              {`${basisLabel(primary.basis)} subtotal${primary.origin ? ` (${originLabel(primary.origin)})` : ''} · ${primary.currency} · ${basisText}`}
            </span>
          )}
          {multiLocal && (
            <span className="home-kpi-status">
              Each returned LOCAL row is shown separately; currencies and origins are never summed.
            </span>
          )}
          {onlyDocument && (
            <span className="home-kpi-status">
              Only Document rows were returned; no LOCAL row exists for this selection.
            </span>
          )}
        </>}
        {singleCompany && !compact && <>
          <span className="home-kpi-value">—</span>
          <span className="home-kpi-sub home-kpi-basis">{basisText}</span>
        </>}
        {!singleCompany && <>
          <span className="home-kpi-reason">Group EUR not available for this selection</span>
          <span className="home-kpi-sub home-kpi-basis">{currenciesText} · {basisText}</span>
        </>}
        {readiness && <span className="home-kpi-status">{readiness}</span>}
        {data.not_published?.length > 0 && (
          <span className="home-kpi-status">Not published yet for: {data.not_published.join(', ')}</span>
        )}
        <details className="home-kpi-details">
          <summary aria-label={`${label} details`}>Details</summary>
          <div className="home-kpi-details-body">
            {totals.length === 0 && <p className="home-kpi-none">No exact rows returned for this selection.</p>}
            {totals.map((item) => (
              <span className="home-kpi-fig" key={`${item.company_code}|${item.basis}|${item.currency}|${item.origin ?? ''}`}>
                <span className="home-kpi-exact">{item.total} {item.currency}</span>
                <span className="home-kpi-sub">
                  {item.company_code} · {basisLabel(item.basis)}{item.origin ? ` · ${originLabel(item.origin)}` : ''} · {item.lines} lines
                </span>
              </span>
            ))}
            <span className="home-kpi-meta">{coverageMeta(data, noDates, selectedLabel)}</span>
          </div>
        </details>
      </>}
    </article>
  );
}

// Distinct values in first-returned order (selection only, never a total).
function distinctInOrder(values) {
  const seen = new Set();
  const result = [];
  for (const value of values) {
    if (!seen.has(value)) { seen.add(value); result.push(value); }
  }
  return result;
}

function CurrencyChips({ label, currencies, selected, onSelect }) {
  if (currencies.length < 2) return null;
  return (
    <div className="chips" role="group" aria-label={label}>
      {currencies.map((currency) => (
        <button type="button" key={currency} className={`chip${currency === selected ? ' active' : ''}`}
          aria-pressed={currency === selected} onClick={() => onSelect(currency)}>{currency}</button>
      ))}
    </div>
  );
}

function ExactTable({ label, caption, columns, rows, rowKey }) {
  return (
    <div className="home-table-wrap" role="region" aria-label={label} tabIndex="0" onKeyDown={scrollTable}>
      <table className="home-table">
        <caption className="visually-hidden">{caption}</caption>
        <thead><tr>{columns.map(([, heading]) => <th scope="col" key={heading}>{heading}</th>)}</tr></thead>
        <tbody>{rows.map((row) => (
          <tr key={rowKey(row)}>
            {columns.map(([key]) => <td key={key} className={key === 'total' || key === 'lines' ? 'amount' : ''}>{row[key]}</td>)}
          </tr>
        ))}</tbody>
      </table>
    </div>
  );
}

// --- Invoice trend (fiscal-periods/Periods) ---------------------------------
// Mirrors the fiscal-trend page's collection call: companies scope, version
// pinning on later pages, no dashboard posting-date range. Periods are
// monthly fiscal periods only: the service returns no quarter totals (no
// quarter field exists in the Periods entity or the compare function), so
// there is deliberately no Month/Quarter toggle and months are never added
// together here. Currency chips select which returned currency is plotted.
function fiscalUrl(companies, skip, version) {
  const expected = version === null ? '' : `&expected_version=${version}`;
  return `${FISCAL}Periods?companies=${encodeURIComponent(companies)}${expected}`
    + `&$select=${FISCAL_COLUMNS.join(',')}&$orderby=${FISCAL_ORDER.join(',')}&$top=${FISCAL_PAGE}&$skip=${skip}`;
}

async function readFiscalPage(companies, skip, version, signal) {
  const response = await fetch(fiscalUrl(companies, skip, version), { signal });
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    throw Object.assign(new Error(body.error?.message ?? `Request failed (${response.status})`), {
      status: response.status, code: body.error?.code,
    });
  }
  const { value = [] } = await response.json();
  const rowVersion = version ?? value[0]?.version ?? null;
  if (value.some((row) => row.version !== rowVersion)) {
    throw Object.assign(new Error('The service returned fiscal periods from different versions.'), { code: 'VersionChanged' });
  }
  return { rows: value, version: rowVersion, more: value.length === FISCAL_PAGE };
}

function seriesGroups(rows) {
  const groups = new Map();
  for (const row of rows) {
    const key = [row.company_code, row.basis, row.currency, row.origin].join('|');
    const group = groups.get(key) ?? {
      key, company_code: row.company_code, basis: row.basis, currency: row.currency, origin: row.origin, rows: [],
    };
    group.rows.push(row);
    groups.set(key, group);
  }
  const result = [...groups.values()];
  for (const group of result) {
    group.rows.sort((left, right) => left.fiscal_year.localeCompare(right.fiscal_year) || left.fiscal_period - right.fiscal_period);
    group.byPeriod = new Map(group.rows.map((row) => [periodKey(row), row]));
  }
  return result;
}

// Returned periods of one series, with the numbered gaps between them inside
// one fiscal year shown as unknown (the fiscal-trend page pattern).
function periodsWithGaps(sortedRows) {
  const result = [];
  for (let index = 0; index < sortedRows.length; index += 1) {
    const row = sortedRows[index];
    result.push({ row });
    const next = sortedRows[index + 1];
    if (!next || next.fiscal_year !== row.fiscal_year) continue;
    for (let period = row.fiscal_period + 1; period < next.fiscal_period; period += 1) {
      result.push({ unknown: true, fiscal_year: row.fiscal_year, fiscal_period: period });
    }
  }
  return result;
}

const seriesLabel = (group) => `${group.company_code} · ${basisLabel(group.basis)} · ${group.currency} · ${originLabel(group.origin)}`;

// One HomeChart series at a time: the selected series' returned periods, with
// numbered gaps inside a fiscal year kept as null months (never zero). Values
// stay the exact total strings returned by FiscalPeriodService.Periods.
function chartRowsOf(group) {
  return periodsWithGaps(group.rows).map((entry) => {
    if (entry.unknown) {
      return {
        key: periodKey(entry),
        label: periodLabel(entry),
        value: null,
        currency: group.currency,
      };
    }
    const { row } = entry;
    // Month and exact amount only: line counts belong to the Invoiced report's Rows.
    return {
      key: periodKey(row),
      label: periodLabel(row),
      value: row.total,
      currency: row.currency,
      fiscal_year: row.fiscal_year,
      fiscal_period: row.fiscal_period,
      company_code: row.company_code,
      basis: row.basis,
      origin: row.origin,
    };
  });
}

function TrendPanel({ state, view, singleCompany, onRefresh, onLoadMore }) {
  const [mode, setMode] = useState('bars');
  const [currencyChoice, setCurrencyChoice] = useState('');
  const [seriesChoice, setSeriesChoice] = useState('');
  const [drillNotice, setDrillNotice] = useState('');
  const rows = state.data?.rows ?? [];
  const currencies = distinctInOrder(rows.map((row) => row.currency));
  const allSeries = seriesGroups(rows);
  const localSeries = singleCompany ? allSeries.filter((group) => group.basis === 'LOCAL') : [];
  const noLocalSeries = singleCompany && rows.length > 0 && localSeries.length === 0;
  // For one selected company the first displayed series is the company/local
  // view when the service returned one; otherwise the first returned series
  // (Document) stays selected and the panel says why. The chips below remain
  // the explicit switch; one series is drawn at a time and never combined.
  const defaultCurrency = singleCompany && localSeries.length > 0
    ? localSeries[0].currency
    : currencies[0];
  const currency = currencies.includes(currencyChoice) ? currencyChoice : defaultCurrency;
  const selectedRows = currency ? rows.filter((row) => row.currency === currency) : [];
  const series = seriesGroups(selectedRows);
  const preferredSeries = singleCompany
    ? series.find((group) => group.basis === 'LOCAL') ?? series[0]
    : series[0];
  const activeSeries = series.find((group) => group.key === seriesChoice) ?? preferredSeries ?? null;
  const chartRows = activeSeries ? chartRowsOf(activeSeries) : [];

  function selectCurrency(next) {
    setCurrencyChoice(next);
    setDrillNotice('');
  }

  function selectSeries(next) {
    setSeriesChoice(next);
    setDrillNotice('');
  }

  // Every HomeChart point, bar and exact-table action uses this same drill:
  // calendar-month fiscal periods open Invoiced Rows filtered to that month
  // and the row's company, basis and currency. Special periods and months
  // outside the applied global posting-date range show a plain reason instead.
  function openMonth(chartRow) {
    if (!chartRow || chartRow.value === null || chartRow.value === undefined) return;
    const result = buildMonthDrill({
      fiscal_year: chartRow.fiscal_year,
      fiscal_period: chartRow.fiscal_period,
      company_code: chartRow.company_code,
      basis: chartRow.basis,
      currency: chartRow.currency,
    }, view ?? {});
    if (!result.ok) {
      setDrillNotice(result.reason);
      return;
    }
    setDrillNotice('');
    window.location.hash = result.hash;
  }

  return (
    <section className="card home-panel" aria-label="Invoice trend">
      <div className="home-panel-head">
        <div>
          <h2>Invoice trend</h2>
          <p className="home-meta">
            {state.data?.version !== null && state.data?.version !== undefined
              ? `Fiscal periods version ${state.data.version} · `
              : ''}
            Monthly fiscal periods as returned. Quarter totals are not returned by this service,
            so no Quarter view is offered and months are never added together here.
          </p>
        </div>
        <div className="chips" role="group" aria-label="Trend presentation" style={{ marginBottom: 0 }}>
          {['line', 'bars'].map((value) => (
            <button type="button" key={value} className={`chip${mode === value ? ' active' : ''}`}
              aria-pressed={mode === value} onClick={() => setMode(value)}>
              {value === 'line' ? 'Line' : 'Bars'}
            </button>
          ))}
        </div>
      </div>
      <PanelStatus label="Invoice trend" state={state} onRefresh={onRefresh} />
      {state.data && rows.length === 0 && (
        <p role="status" className="home-status">No fiscal-period rows were returned for this scope. Amounts are unknown, not zero.</p>
      )}
      {state.data && rows.length > 0 && <>
        <div className="home-trend-selectors">
          <CurrencyChips label="Invoice trend currency" currencies={currencies} selected={currency} onSelect={selectCurrency} />
          {series.length > 1 && (
            <div className="chips home-trend-series" role="group" aria-label="Invoice trend series">
              {series.map((group) => (
                <button type="button" key={group.key}
                  className={`chip${group.key === activeSeries?.key ? ' active' : ''}`}
                  aria-pressed={group.key === activeSeries?.key}
                  onClick={() => selectSeries(group.key)}>
                  {seriesLabel(group)}
                </button>
              ))}
            </div>
          )}
        </div>
        {noLocalSeries && (
          <p role="note" className="home-note home-trend-local-note">
            No LOCAL fiscal-period series was returned for this company, so the Document series is shown.
          </p>
        )}
        {activeSeries && <>
          <h3 className="home-trend-series-title">{seriesLabel(activeSeries)}</h3>
          <HomeChart
            rows={chartRows}
            mode={mode}
            currency={activeSeries.currency}
            onOpen={openMonth}
            emptyReason="No fiscal-period amounts in this series. Amounts are unknown, not zero."
          />
          {drillNotice && <p role="status" className="home-status home-trend-drill-note">{drillNotice}</p>}
        </>}
        {state.data.more && (
          <button type="button" className="home-more" disabled={state.loadingMore} onClick={onLoadMore}>
            {state.loadingMore ? 'Loading periods…' : 'Load more periods'}
          </button>
        )}
      </>}
    </section>
  );
}

// --- Spend by supplier class (invoiced/supplierSpend) ------------------------
function DonutPanel({
  pair, onOpen, onRefresh, narrow, narrowSuggestion, onNarrow, onClearNarrow,
}) {
  const [groupChoice, setGroupChoice] = useState('');
  const spend = pair.spend;
  const groups = spend ? [...spend.groups].sort((left, right) => basisRank(left.basis) - basisRank(right.basis)) : [];
  const groupKeyOf = (group) => `${group.company_code}|${group.basis}|${group.currency}`;
  const group = groups.find((item) => groupKeyOf(item) === groupChoice) ?? groups[0];

  // Donut arcs are presentation only: each segment is scaled against the
  // group total the service returned (group.invoiced), using exact decimal
  // magnitudes. No share is displayed anywhere; the legend shows amounts.
  // A negative bucket, or a non-positive group total, cannot be drawn as a
  // ring, so arcs are omitted and the amounts still appear in the legend.
  let arcs = null;
  if (group) {
    const scale = scaleOf([group.invoiced, ...group.buckets.map((bucket) => bucket.amount)]);
    const total = exactSigned(group.invoiced, scale);
    const magnitudes = group.buckets.map((bucket) => exactSigned(bucket.amount, scale));
    if (total > 0n && magnitudes.every((magnitude) => magnitude >= 0n)) {
      let cumulative = 0n;
      arcs = group.buckets.map((bucket, index) => {
        const segment = magnitudes[index] * 10000n / total;
        const arc = {
          key: bucket.bucket,
          colour: SERIES_COLOURS[index % SERIES_COLOURS.length],
          dasharray: `${formatPct(segment)} ${formatPct(10000n - segment)}`,
          dashoffset: formatSignedPct(-cumulative),
        };
        cumulative += segment;
        return arc;
      });
    }
  }

  return (
    <section className="card home-panel" aria-label="Spend by supplier class">
      <h2>Spend by supplier class</h2>
      <p className="home-note" role="note">
        Buckets exactly as returned by company, basis and currency; amounts only, no shares are
        calculated here. Supplier-key mapping is not certified or reconciled to SAP.
      </p>
      <PanelStatus label="Spend by supplier class" state={pair} onRefresh={onRefresh} />
      {narrow && (
        <p role="note" className="home-status">
          Supplier classes narrowed to {narrow.label} ({narrow.from} to {narrow.to}).{' '}
          <button type="button" className="home-more" onClick={onClearNarrow}>Show full selected range</button>
        </p>
      )}
      {!pair.loading && !pair.error && pair.spendError && (
        pair.spendError.code === 'TooManyRows'
          ? (
            <>
              <p role="note" className="home-status">
                The supplier-class breakdown exceeds the service row limit: {pair.spendError.message}.
                Narrow the supported Invoiced posting-date range and retry.
              </p>
              {narrowSuggestion && (!narrow || narrow.month !== narrowSuggestion.month) && (
                <button type="button" className="home-more"
                  onClick={() => onNarrow(narrowSuggestion)}>
                  Narrow supplier classes to {narrowSuggestion.label}
                </button>
              )}
            </>
          )
          : <p role="alert" className="home-error">Supplier-class breakdown could not be loaded: {pair.spendError.message}. The Invoiced summary remains available.</p>
      )}
      {spend && groups.length === 0 && <p role="status" className="home-status">No supplier class amounts in this scope.</p>}
      {spend?.not_published?.length > 0 && (
        <p role="note" className="home-status">Supplier classes not loaded yet for: {spend.not_published.join(', ')}.</p>
      )}
      {group && <>
        {groups.length > 1 && (
          <div className="chips" role="group" aria-label="Supplier class group">
            {groups.map((item) => (
              <button type="button" key={groupKeyOf(item)}
                className={`chip${groupKeyOf(item) === groupKeyOf(group) ? ' active' : ''}`}
                aria-pressed={groupKeyOf(item) === groupKeyOf(group)} onClick={() => setGroupChoice(groupKeyOf(item))}>
                {item.company_code} · {basisLabel(item.basis)} · {item.currency}
              </button>
            ))}
          </div>
        )}
        <div className="home-donut-wrap">
          {arcs
            ? (
              <svg className="home-donut" viewBox="0 0 42 42" role="img"
                aria-label={`Supplier class donut for ${group.company_code}, ${basisLabel(group.basis)} basis, ${group.currency}. Amounts are listed beside the chart.`}>
                <circle cx="21" cy="21" r="15.9155" fill="none" strokeWidth="6" style={{ stroke: 'var(--panel2)' }} />
                <g transform="rotate(-90 21 21)">
                  {arcs.map((arc) => (
                    <circle key={arc.key} cx="21" cy="21" r="15.9155" fill="none" strokeWidth="6" pathLength="100"
                      style={{ stroke: arc.colour }} strokeDasharray={arc.dasharray} strokeDashoffset={arc.dashoffset} />
                  ))}
                </g>
              </svg>
            )
            : (
              <p role="status" className="home-status">
                Donut not drawn for this group because a returned amount is negative or the group
                total is not positive. The returned amounts are listed beside this note.
              </p>
            )}
          <div>
            <ul className="home-legend">
              {group.buckets.map((bucket, index) => (
                <li key={bucket.bucket}>
                  <button type="button" title={`Exact amount as returned: ${bucket.amount} ${group.currency}`}
                    aria-label={`${BUCKET_LABELS[bucket.bucket] ?? bucket.bucket} ${bucket.amount} ${group.currency}. `
                      + `Open the Invoiced report: ${group.company_code} ${basisLabel(group.basis)} ${group.currency}.`}
                    onClick={() => onOpen('invoiced')}>
                    <span className="home-dot" aria-hidden="true"
                      style={{ background: SERIES_COLOURS[index % SERIES_COLOURS.length] }} />
                    <span>{BUCKET_LABELS[bucket.bucket] ?? bucket.bucket}</span>
                    <span className="home-legend-amount">{' '}{bucket.amount} {group.currency}</span>
                  </button>
                </li>
              ))}
            </ul>
            <p className="home-meta" style={{ marginTop: 8 }}>
              Invoiced in this group: {group.invoiced} {group.currency}
            </p>
          </div>
        </div>
      </>}
    </section>
  );
}

// --- Invoiced by company (invoiced/summary totals) ---------------------------
function CompanyPanel({ pair, onOpen, onRefresh }) {
  const [currencyChoice, setCurrencyChoice] = useState('');
  const totals = pair.data ? sortedTotals(pair.data.totals) : [];
  const currencies = distinctInOrder(totals.map((item) => item.currency));
  const currency = currencies.includes(currencyChoice) ? currencyChoice : currencies[0];
  const rows = currency ? totals.filter((item) => item.currency === currency) : [];
  const scale = scaleOf(rows.map((item) => item.total));
  const largest = maxMagnitude(rows.map((item) => item.total), scale);

  return (
    <section className="card home-panel" aria-label="Invoiced by company">
      <h2>Invoiced by company</h2>
      <p className="home-note">
        One bar set per currency: select a currency to plot its bars. Company, basis and source
        remain separate; nothing is added together here.
      </p>
      <PanelStatus label="Invoiced by company" state={pair} onRefresh={onRefresh} />
      {pair.data && totals.length === 0 && (
        <p role="status" className="home-status">No invoiced totals were returned for this selection. An empty response does not establish a zero total.</p>
      )}
      {pair.data && totals.length > 0 && <>
        <CurrencyChips label="Invoiced by company currency" currencies={currencies} selected={currency} onSelect={setCurrencyChoice} />
        <div className="home-bars">
          {rows.map((item) => {
            const negative = String(item.total).startsWith('-') && item.total !== '0';
            return (
              <button type="button" className="home-bar-row"
                key={`${item.company_code}|${item.basis}|${item.currency}|${item.origin}`}
                title={`Exact amount as returned: ${item.total} ${item.currency}`}
                aria-label={`${item.company_code} · ${basisLabel(item.basis)} · ${originLabel(item.origin)} `
                  + `${item.total} ${item.currency}. Open the Invoiced report.`}
                onClick={() => onOpen('invoiced')}>
                <span className="home-bar-label">{item.company_code} · {basisLabel(item.basis)} · {originLabel(item.origin)}</span>
                <span className="home-bar-track" aria-hidden="true">
                  <span className={`home-bar-fill${negative ? ' negative' : ''}`}
                    style={{ width: `${barWidthPct(item.total, largest, scale)}%` }} />
                </span>
                <span className="home-bar-value">{' '}{item.total} {item.currency}</span>
              </button>
            );
          })}
        </div>
        <p className="home-table-hint">Focus the table and use arrow keys to scroll on narrow screens.</p>
        <ExactTable label={`Exact invoiced totals (${currency})`}
          caption={`Exact Invoiced amounts by company, basis, currency and source for ${currency}, as returned by the Invoiced summary service`}
          columns={[['company_code', 'Company'], ['basis', 'Basis'], ['currency', 'Currency'],
            ['origin', 'Source'], ['total', 'Exact amount'], ['lines', 'Lines']]}
          rows={rows.map((item) => ({ ...item, basis: basisLabel(item.basis), origin: originLabel(item.origin) }))}
          rowKey={(item) => `${item.company_code}|${item.basis}|${item.currency}|${item.origin}`} />
      </>}
    </section>
  );
}

// Accessing window.localStorage itself can throw when storage is blocked; the
// home-layout helpers accept a missing or throwing store and fall back safely.
function browserStorage() {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

// A one-click supported narrowing for the supplier-class breakdown when the
// service reports TooManyRows: the latest returned calendar-month fiscal period
// that overlaps the applied posting-date range, intersected with that range so
// the request can never widen it. No month is offered unless a returned trend
// row carries it. Never reads all rows.
function supplierNarrowSuggestion(trend, view) {
  const rows = trend?.data?.rows ?? [];
  const from = typeof view?.from === 'string' ? view.from : '';
  const to = typeof view?.to === 'string' ? view.to : '';
  let latest = null;
  for (const row of rows) {
    const month = fiscalPeriodMonth(row?.fiscal_year, row?.fiscal_period);
    if (!month) continue;
    const range = sliceMonthRange(month);
    if (!range) continue;
    const start = from && from > range.from ? from : range.from;
    const end = to && to < range.to ? to : range.to;
    if (start > end) continue;
    if (from && to && start === from && end === to) continue;
    if (!latest || month > latest.month) latest = { month, from: start, to: end };
  }
  if (!latest) return null;
  return { month: latest.month, label: monthLabel(latest.month), from: latest.from, to: latest.to };
}

function areaList(areas) {
  if (Array.isArray(areas) && areas.length > 0) {
    return areas.map((area, index) => {
      if (typeof area === 'string') return { id: area, name: area, blurb: '' };
      const id = area.id ?? area.name ?? area.title ?? String(index);
      return {
        id: String(id),
        name: area.name ?? area.title ?? String(id),
        blurb: area.blurb ?? area.description ?? '',
      };
    });
  }
  return DEFAULT_AREAS;
}

const EMPTY_SUMMARY = { loading: true, data: null, error: null };

export function HomePage({ view, onNavigate, areas, needsYouCount, filterBar }) {
  const [reload, setReload] = useState(0);
  const [supplierRange, setSupplierRange] = useState(null);
  const [invoicedPair, setInvoicedPair] = useState({ loading: true, data: null, spend: null, spendError: null, error: null });
  const [paid, setPaid] = useState({ ...EMPTY_SUMMARY });
  const [committed, setCommitted] = useState({ ...EMPTY_SUMMARY });
  const [openCommitment, setOpenCommitment] = useState({ ...EMPTY_SUMMARY });
  const [trend, setTrend] = useState({ loading: true, loadingMore: false, data: null, error: null });
  const storageKey = orderStorageKey();
  const [order, setOrder] = useState(() => loadOrder(browserStorage(), storageKey).order);
  const [customizeOpen, setCustomizeOpen] = useState(false);
  const [draftOrder, setDraftOrder] = useState(order);
  const [layoutStatus, setLayoutStatus] = useState(LAYOUT_NOTE);
  const customizeTrigger = useRef(null);
  const customizeDialog = useRef(null);
  const pendingMoveFocus = useRef(null);
  const trendController = useRef(null);

  const companies = view?.companies ?? '';
  const hasScope = Boolean(companies);
  const companyCodes = companies === 'all' ? [] : companies.split(',').map((code) => code.trim()).filter(Boolean);
  const singleCompany = hasScope && companies !== 'all' && companyCodes.length === 1;
  const selectedLabel = view?.from && view?.to ? `${view.from} to ${view.to}` : null;
  const appliedCompanies = companies === 'all' ? 'All accessible companies' : companies.split(',').join(', ');
  const scopeKey = `${companies}|${view?.from ?? ''}|${view?.to ?? ''}`;
  const activeSupplierRange = supplierRange?.scope === scopeKey ? supplierRange : null;
  const supplierView = activeSupplierRange
    ? { ...view, from: activeSupplierRange.from, to: activeSupplierRange.to }
    : view;
  const refreshAll = () => setReload((value) => value + 1);
  const onOpen = (target) => { if (typeof onNavigate === 'function') onNavigate(target); };
  const onViewRows = (slice) => {
    const serialized = serializeSlice(slice);
    if (!serialized) return;
    window.location.hash = `#/report/invoiced/rows?slice=${encodeURIComponent(serialized)}`;
  };

  useEffect(() => {
    if (supplierRange && supplierRange.scope !== scopeKey) setSupplierRange(null);
  }, [scopeKey, supplierRange]);

  // Invoiced summary and its supplier-class breakdown, pinned to the summary
  // version. A breakdown version conflict withholds
  // the invoiced-derived panels; other breakdown failures keep the summary.
  // The summary always covers the shell scope; supplierSpend alone may be
  // narrowed to one supported month by the TooManyRows narrowing action.
  useEffect(() => {
    if (!hasScope) return undefined;
    const controller = new AbortController();
    setInvoicedPair({ loading: true, data: null, spend: null, spendError: null, error: null });
    (async () => {
      try {
        const summary = await read(`${INVOICED}summary(companies=${text(companies)}${dated(view)})`, controller.signal);
        let spend = null;
        let spendError = null;
        try {
          spend = await read(`${INVOICED}supplierSpend(companies=${text(companies)}${dated(supplierView)},expected_version=${summary.version})`, controller.signal);
        } catch (error) {
          if (error.code === 'VersionChanged' || error.status === 409) {
            throw Object.assign(error, { code: 'VersionChanged' });
          }
          spendError = error;
        }
        if (!spendError && spend.version !== summary.version) {
          throw Object.assign(new Error('The Invoiced and supplier-class versions differ.'), { code: 'VersionChanged' });
        }
        if (!controller.signal.aborted) setInvoicedPair({ loading: false, data: summary, spend, spendError, error: null });
      } catch (error) {
        if (!controller.signal.aborted) {
          setInvoicedPair({ loading: false, data: null, spend: null, spendError: null, error });
        }
      }
    })();
    return () => controller.abort();
  }, [hasScope, companies, view, reload, activeSupplierRange?.from, activeSupplierRange?.to]);

  // Paid, Committed and Open Commitment summaries are independent measures,
  // each on its own version. Open Commitment takes no dates (its summary
  // function accepts companies only); the other two take the scope dates.
  useEffect(() => {
    if (!hasScope) return undefined;
    const controller = new AbortController();
    const load = async (setter, url) => {
      setter({ loading: true, data: null, error: null });
      try {
        const data = await read(url, controller.signal);
        if (!controller.signal.aborted) setter({ loading: false, data, error: null });
      } catch (error) {
        if (!controller.signal.aborted) setter({ loading: false, data: null, error });
      }
    };
    load(setPaid, `${PAID}summary(companies=${text(companies)}${dated(view)})`);
    load(setCommitted, `${COMMITTED}summary(companies=${text(companies)}${dated(view)})`);
    load(setOpenCommitment, `${OPEN_COMMITMENT}summary(companies=${text(companies)})`);
    return () => controller.abort();
  }, [hasScope, companies, view, reload]);

  // Fiscal periods for the trend: companies scope only, no posting dates.
  useEffect(() => {
    if (!hasScope) return undefined;
    const controller = new AbortController();
    trendController.current = controller;
    setTrend({ loading: true, loadingMore: false, data: null, error: null });
    readFiscalPage(companies, 0, null, controller.signal)
      .then((first) => {
        if (!controller.signal.aborted) setTrend({ loading: false, loadingMore: false, data: first, error: null });
      })
      .catch((error) => {
        if (!controller.signal.aborted) setTrend({ loading: false, loadingMore: false, data: null, error });
      });
    return () => {
      controller.abort();
      if (trendController.current === controller) trendController.current = null;
    };
  }, [hasScope, companies, reload]);

  async function loadMoreTrend() {
    const controller = trendController.current;
    if (!trend.data?.more || trend.data.version === null || trend.loadingMore || !controller || controller.signal.aborted) return;
    setTrend((current) => ({ ...current, loadingMore: true, error: null }));
    try {
      const next = await readFiscalPage(companies, trend.data.rows.length, trend.data.version, controller.signal);
      if (!controller.signal.aborted) {
        setTrend((current) => (current.data && current.data.version === next.version
          ? { ...current, data: { ...current.data, rows: [...current.data.rows, ...next.rows], more: next.more }, loadingMore: false }
          : current));
      }
    } catch (error) {
      if (!controller.signal.aborted) {
        setTrend({
          loading: false, loadingMore: false, data: error.code === 'VersionChanged' ? null : trend.data, error,
        });
      }
    }
  }

  const needsYouVisible = needsYouCount > 0;

  // Customize Home dialog: draft order only; Save applies and persists it,
  // while Cancel, Close and Escape discard the draft. Reordering only moves
  // the existing sections (same React keys), so no measure is refetched and
  // the shell scope and in-panel filters are untouched.
  function openCustomize() {
    setDraftOrder([...order]);
    setLayoutStatus(LAYOUT_NOTE);
    setCustomizeOpen(true);
  }

  function closeCustomize() {
    setCustomizeOpen(false);
    if (customizeDialog.current?.open) customizeDialog.current.close();
    customizeTrigger.current?.focus();
  }

  function moveDraft(id, direction) {
    const from = draftOrder.indexOf(id);
    const to = from + direction;
    if (from === -1 || to < 0 || to >= draftOrder.length) return;
    const next = moveSection(draftOrder, id, direction);
    pendingMoveFocus.current = { id, direction };
    setDraftOrder(next);
    setLayoutStatus(`${SECTION_LABELS[id]} is now position ${to + 1} of ${next.length}`);
  }

  function resetDraft() {
    setDraftOrder([...DEFAULT_ORDER]);
    setLayoutStatus(DEFAULT_LAYOUT_NOTE);
  }

  function saveLayout() {
    const next = normalizeOrder(draftOrder);
    setOrder(next);
    const storage = browserStorage();
    if (next.every((id, index) => id === DEFAULT_ORDER[index])) clearOrder(storage, storageKey);
    else saveOrder(storage, storageKey, next);
    closeCustomize();
  }

  useEffect(() => {
    if (!customizeOpen) return;
    const dialog = customizeDialog.current;
    if (dialog && !dialog.open) dialog.showModal();
  }, [customizeOpen]);

  // After a move, keep focus on that row's enabled move button: the same
  // direction when still enabled, else the other enabled button at the edge.
  useEffect(() => {
    if (!customizeOpen || !pendingMoveFocus.current) return;
    const { id, direction } = pendingMoveFocus.current;
    pendingMoveFocus.current = null;
    const dialog = customizeDialog.current;
    if (!dialog) return;
    const buttons = [...dialog.querySelectorAll(`button[data-move="${id}"]`)];
    const target = buttons.find((button) => Number(button.dataset.direction) === direction && !button.disabled)
      ?? buttons.find((button) => !button.disabled);
    target?.focus();
  }, [customizeOpen, draftOrder]);

  if (!hasScope) {
    return (
      <>
        <style>{styles}</style>
        <section className="home" aria-label="Financial overview">
          <header className="page-head">
            <div>
              <p className="eyebrow">HOME</p>
              <h1>Financial overview</h1>
            </div>
          </header>
          {filterBar}
          <section className="card home-panel" aria-label="Choose a scope">
            <h2>Choose a scope to continue</h2>
            <p className="home-status">
              Select one or more company codes, or opt in to all companies, then return to Home.
              No figures are shown until a scope is chosen.
            </p>
          </section>
        </section>
      </>
    );
  }

  return (
    <>
      <style>{styles}</style>
      <section className="home" aria-label="Financial overview">
        <header className="page-head">
          <div>
            <p className="eyebrow">HOME</p>
            <h1>Financial overview</h1>
            <p className="home-scope-line">
              <strong>Applied companies:</strong> {appliedCompanies}. Selected date range: {selectedLabel ?? 'none'}.
            </p>
            <p className="home-scope-line" role="note"><strong>Synthetic data · not reconciled or certified to SAP.</strong></p>
          </div>
          <button type="button" className="btn home-customize-trigger" ref={customizeTrigger}
            onClick={openCustomize}>Customize Home</button>
        </header>
        {filterBar}

        {order.map((id) => {
          if (id === 'figures') {
            return (
              <section className="home-kpis" aria-label="Key figures" data-home-section="figures" key={id}>
                <h2 className="visually-hidden">Key figures</h2>
                <KpiCard label="Invoiced" reportId="invoiced" dateBasis="posting dates"
                  state={{ loading: invoicedPair.loading, data: invoicedPair.data, error: invoicedPair.error }}
                  selectedLabel={selectedLabel} singleCompany={singleCompany}
                  onOpen={onOpen} onRefresh={refreshAll} onViewRows={onViewRows} />
                <KpiCard label="Paid" reportId="paid" state={paid} dateBasis="event month"
                  selectedLabel={selectedLabel} singleCompany={singleCompany}
                  onOpen={onOpen} onRefresh={refreshAll} />
                <KpiCard label="Committed" reportId="committed" state={committed} dateBasis="PO document date"
                  selectedLabel={selectedLabel} singleCompany={singleCompany}
                  onOpen={onOpen} onRefresh={refreshAll} />
                <KpiCard label="Open Commitment" reportId="open-commitment" state={openCommitment}
                  dateBasis="no date range applies" noDates singleCompany={singleCompany}
                  onOpen={onOpen} onRefresh={refreshAll} />
              </section>
            );
          }
          if (id === 'insights') {
            return (
              <div data-home-section="insights" key={id}>
                <div className="home-chart-grid">
                  <TrendPanel state={trend} view={view} singleCompany={singleCompany}
                    onRefresh={refreshAll} onLoadMore={loadMoreTrend} />
                  <DonutPanel pair={invoicedPair} onOpen={onOpen} onRefresh={refreshAll}
                    narrow={activeSupplierRange}
                    narrowSuggestion={supplierNarrowSuggestion(trend, view)}
                    onNarrow={(target) => setSupplierRange({ ...target, scope: scopeKey })}
                    onClearNarrow={() => setSupplierRange(null)} />
                </div>
                <CompanyPanel pair={invoicedPair} onOpen={onOpen} onRefresh={refreshAll} />
              </div>
            );
          }
          if (id === 'attention') {
            // Needs you keeps its existing published-check count gate; the
            // section wrapper still participates in the order when its
            // content is gated off (no visible panel when no count).
            return (
              <div data-home-section="attention" key={id} hidden={!needsYouVisible}>
                {needsYouVisible && (
                  <section className="card home-panel" aria-label="Needs you">
                    <h2>Needs you</h2>
                    <p className="home-needs-count">{needsYouCount}</p>
                    <p className="home-note">
                      {needsYouCount === 1 ? 'published check needs attention.' : 'published checks need attention.'}
                    </p>
                    <button type="button" className="btn" onClick={() => onOpen('needs')}>View Needs you</button>
                  </section>
                )}
              </div>
            );
          }
          return (
            <section className="card home-panel" aria-label="Business areas" data-home-section="areas" key={id}>
              <h2>Business areas</h2>
              <div className="home-areas">
                {areaList(areas).map((area) => (
                  // No aria-label: the content names the button with its visible
                  // name, blurb and "Open area overview" action, so
                  // label-content-name-mismatch cannot object to the visible "›".
                  <button type="button" className="card hoverable home-area" key={area.id}
                    onClick={() => onOpen(`area:${area.id}`)}>
                    <span className="home-area-name">{area.name}</span>
                    {area.blurb && <span className="home-area-blurb"> {area.blurb}</span>}
                    <span className="home-area-open"> Open area <span aria-hidden="true">›</span><span className="visually-hidden"> overview</span></span>
                  </button>
                ))}
              </div>
            </section>
          );
        })}

        <details className="home-scope-details">
          <summary>How this page is scoped</summary>
          <p>
            Invoiced uses posting dates, Paid uses event month and Committed uses PO document date; Open
            Commitment and fiscal periods are date-free, and their coverage is shown in each panel. Each
            measure has its own version. There is no shared cross-service snapshot.
          </p>
        </details>

        {customizeOpen && (
          <dialog ref={customizeDialog} className="home-dialog" aria-labelledby="home-customize-title"
            onCancel={(event) => { event.preventDefault(); closeCustomize(); }}>
            <div className="home-dialog-head">
              <div>
                <h2 id="home-customize-title">Customize Home</h2>
                <p className="home-dialog-note">Move any section up or down. Your scope and filters stay as they are.</p>
              </div>
              <button type="button" className="home-dialog-close" onClick={closeCustomize}>Close</button>
            </div>
            <ol className="home-order-list">
              {draftOrder.map((id, index) => (
                <li className="home-order-row" key={id}>
                  <span className="home-order-name">
                    <span className="home-order-num" aria-hidden="true">{index + 1}</span>
                    {SECTION_LABELS[id]}
                  </span>
                  <span className="home-order-actions">
                    <button type="button" data-move={id} data-direction="-1"
                      aria-label={`Move ${SECTION_LABELS[id]} up`} disabled={index === 0}
                      onClick={() => moveDraft(id, -1)}>
                      <span aria-hidden="true">↑</span>
                    </button>
                    <button type="button" data-move={id} data-direction="1"
                      aria-label={`Move ${SECTION_LABELS[id]} down`} disabled={index === draftOrder.length - 1}
                      onClick={() => moveDraft(id, 1)}>
                      <span aria-hidden="true">↓</span>
                    </button>
                  </span>
                </li>
              ))}
            </ol>
            <p className="home-dialog-status" role="status" aria-live="polite">{layoutStatus}</p>
            <p className="home-dialog-note">Saved in this browser only.</p>
            <div className="home-dialog-foot">
              <button type="button" className="btn ghost" onClick={resetDraft}>Reset to default</button>
              <span className="home-dialog-buttons">
                <button type="button" className="btn ghost" onClick={closeCustomize}>Cancel</button>
                <button type="button" className="btn primary" onClick={saveLayout}>Save layout</button>
              </span>
            </div>
          </dialog>
        )}

        <footer className="foot-note">
          <span>Synthetic data · not reconciled or certified to SAP</span>
          <span>Read only · subject to reconciliation</span>
          <span>Each panel shows its service version</span>
        </footer>
      </section>
    </>
  );
}

export default HomePage;
