import { ReportFrame } from '../../report-frame.jsx';
import { calculationLines, notesFor } from '../../report-notes.js';
import { ReportRows } from '../../report-rows.jsx';
import { currencyFirst, normalizeSort, odataLiteral, previewSeries, sanitizeFilters } from '../../report-rows.js';
import { ReportStatePanel } from '../../report-status.jsx';
import { ReportNumber } from '../../report-values.jsx';
import { panelStateForFailure, typedCount, typedMoney } from '../po-overview/procurement-cf.js';
import { useEffect, useRef, useState } from 'react';
import { json, request, text } from '../../api.js';
import styles from './styles.js';
import OrderItems from './items.jsx';
import { absolute, parseAmountUnits, percentWidth } from './bars.js';
import { originText, useDataOrigin } from '../../data-origin.js';
import { parseSlice, routeTabToHashPart, serializeSlice } from '../../report-slice.js';
import { buildHash } from '../../router.js';
import { useExportRun } from '../../export-run.jsx';
import { EXPORT_LIMIT_TEXT, isExportBusy } from '../../export-limits.js';
import { usePinned } from '../../use-pinned.js';
import OpenCommitmentEur, { eurSummaryUrl } from './eur.jsx';
import { eurReason, useEurRead } from '../../eur-figures.jsx';
import { EurSwitch, eurPartStyles } from '../../eur-parts.jsx';

// Open Commitment inside ReportFrame: the company/basis/currency chart and the
// shared Rows table on Overview, the full paged table on Rows, and the exports
// on their own tab. The chart's snapshot Groups read and its version pinning
// stay unchanged; the table reads paged Groups through the shared component,
// pinned to the version already on screen. A chart bar or quick chip is a
// server-side $filter slice on the Groups fields company_code, basis, currency
// and category, pinned to that version; clearing it re-queries the unfiltered
// groups. No figure is summed or converted in the browser: bars scale within
// one company, basis and currency series, and every exact amount is labelled.
// The headline figure of a one-company scope is the service's own total.
const SERVICE = 'odata/v4/open-commitment/';
const OPEN_COMMITMENT_NOTES = notesFor('open-commitment');
const SNAPSHOT_PAGE_SIZE = 200;
// The first page holds the company-currency groups of every company when that currency is chosen (AUD-76).
const snapshotOrder = (currency) => (currency === 'document'
  ? ['company_code', 'basis', 'currency', 'category'] : ['basis desc', 'company_code', 'currency', 'category']);
const SELECT_FIELDS = ['version', 'company_code', 'category', 'basis', 'currency', 'open_commitment', 'line_count'];
const SLICE_KEYS = ['company_code', 'basis', 'currency', 'category'];

const GROUP_COLUMNS = [
  { key: 'company_code', label: 'Company' },
  { key: 'category', label: 'Category' },
  { key: 'basis', label: 'Basis' },
  { key: 'currency', label: 'Currency' },
  { key: 'open_commitment', label: 'Open commitment', amount: true, typed: { role: 'amount', isoField: 'currency', companyField: 'company_code', basisField: 'basis' } },
  { key: 'line_count', label: 'Lines', amount: true, render: (row) => <ReportNumber value={row.line_count === null || row.line_count === undefined ? null : String(row.line_count)} role="count" company={row.company_code} label="Lines" /> },
];

// Server-side sort allow-list: only Groups columns, with the key columns as a
// stable tie-break so equal amounts never shuffle between pages.
const GROUPS_SORT = {
  allowed: GROUP_COLUMNS.map(({ key }) => key),
  tieBreakers: ['company_code', 'basis', 'currency', 'category'],
  defaultField: 'open_commitment',
  defaultDirection: 'desc',
  fieldTypes: { open_commitment: 'amount', line_count: 'count' },
  labels: Object.fromEntries(GROUP_COLUMNS.map(({ key, label }) => [key, label])),
};

const GROUPS_FILTER_HINT = 'Company, basis, currency and category are the only Groups dimensions filtered here, '
  + 'and each applies to all published groups, not only the rows loaded. '
  + 'Open Commitment has no date dimension, so no date filter applies.';

function snapshotUrl(companies, currency) {
  return `${SERVICE}Groups?companies=${encodeURIComponent(companies)}`
    + `&$select=${SELECT_FIELDS.join(',')}&$orderby=${snapshotOrder(currency).join(',')}`
    + `&$top=${SNAPSHOT_PAGE_SIZE}&$skip=0`;
}

async function readSnapshot(companies, currency, signal) {
  const response = await fetch(snapshotUrl(companies, currency), { signal });
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    throw Object.assign(new Error(body.error?.message ?? `Request failed (${response.status})`), {
      status: response.status, code: body.error?.code,
    });
  }
  const body = await response.json();
  const value = Array.isArray(body?.value) ? body.value : [];
  const rowVersion = value[0]?.version ?? null;
  if (value.some((group) => group.version !== rowVersion)) {
    throw Object.assign(new Error('The service returned groups from different versions.'), { code: 'VersionChanged' });
  }
  return { groups: value, version: rowVersion, more: value.length === SNAPSHOT_PAGE_SIZE };
}

function sliceLabelFor(slice) {
  return SLICE_KEYS.map((key) => slice[key]).filter(Boolean).join(' · ');
}

// Quick chip options come from the applied scope and the snapshot rows (plus
// any applied slice value), so every filter value is an allow-listed Groups
// value. Only Groups' own fields are offered.
function groupsFilterFields(view, data, slice) {
  const companies = new Set();
  if (view.companies !== 'all') {
    String(view.companies).split(',').filter(Boolean).forEach((code) => companies.add(code));
  }
  const currencies = new Set();
  const categories = new Set();
  for (const group of data?.groups ?? []) {
    if (group.company_code) companies.add(group.company_code);
    if (group.currency) currencies.add(group.currency);
    if (group.category) categories.add(group.category);
  }
  if (slice?.company_code) companies.add(slice.company_code);
  if (slice?.currency) currencies.add(slice.currency);
  if (slice?.category) categories.add(slice.category);
  return [
    {
      key: 'company_code',
      label: 'Company',
      options: [...companies].sort().map((value) => ({ value, label: value })),
      test: (value) => /^[A-Z0-9]{1,4}$/.test(value),
      predicate: (value) => `company_code eq ${odataLiteral(value)}`,
    },
    {
      key: 'basis',
      label: 'Basis',
      options: [{ value: 'DOCUMENT', label: 'Document' }, { value: 'LOCAL', label: 'Local' }],
      test: (value) => value === 'DOCUMENT' || value === 'LOCAL',
      predicate: (value) => `basis eq ${odataLiteral(value)}`,
    },
    {
      key: 'currency',
      label: 'Currency',
      options: [...currencies].sort().map((value) => ({ value, label: value })),
      test: (value) => /^[A-Z]{3}$/.test(value),
      predicate: (value) => `currency eq ${odataLiteral(value)}`,
    },
    {
      key: 'category',
      label: 'Category',
      options: [...categories].sort().map((value) => ({ value, label: value })),
      test: (value) => /^[A-Za-z0-9_ .-]{1,24}$/.test(value),
      predicate: (value) => `category eq ${odataLiteral(value)}`,
    },
  ];
}

// The service orders company_code, basis and currency before category; a key
// change closes the preceding series, as on Commitment Ageing.
function companySeries(rows) {
  const grouped = [];
  for (const row of rows) {
    const key = JSON.stringify([row.company_code, row.basis, row.currency]);
    let series = grouped[grouped.length - 1];
    if (!series || series.key !== key) {
      series = { key, company_code: row.company_code, basis: row.basis, currency: row.currency, rows: [] };
      grouped.push(series);
    }
    series.rows.push(row);
  }
  return grouped;
}

function CompanyChart({ groups, more, version, currency, onSlice }) {
  if (version === null) return null;
  if (!groups.length) {
    return <section className="open-commitment-chart" aria-label="Open commitment chart">
      <h2 className="open-commitment-chart-title">Open commitment by company</h2>
      <p role="status">No groups were returned; no chart is drawn and no zero amount is inferred.</p>
    </section>;
  }

  const allSeries = companySeries(groups);
  const incomplete = more ? allSeries.pop() : null;
  const preview = previewSeries(allSeries, currency, 6);
  const beyondPreview = allSeries.length > preview.length;
  return <section className="open-commitment-chart" aria-label="Open commitment chart">
    <h2 className="open-commitment-chart-title">Open commitment by company</h2>
    <div className="legend open-commitment-chart-legend" aria-label="Bar colours">
      <div><span className="dot" aria-hidden="true" />Open commitment</div>
      <div><span className="dot" aria-hidden="true" />Negative amount</div>
    </div>
    <p className="open-commitment-chart-note">Version {version}. Current position, not a dated as-of position: the service returns no as-of date and the dashboard date range is not applied. Showing up to six complete company, basis and currency series from the currently loaded Groups rows; {currency === 'document' ? 'document currencies come first, and every company-currency series is drawn as well' : 'company-currency series come first and are all drawn, even beyond six'}. Bars compare categories within one currency only; each series uses its own relative scale, and the exact signed amount and line count appear beside every bar. Exact values for every loaded group are in the table below; unrequested rows are not represented. Order lines are listed from View items beside a PO group in the table.</p>
    {incomplete && <p className="open-commitment-chart-note">The final loaded series is omitted while more Groups may exist, because it could continue on the next page.</p>}
    {beyondPreview && <p className="open-commitment-chart-note">Additional complete loaded series are omitted from this compact preview and remain in the exact table.</p>}
    {!preview.length && <p role="status">No complete series is shown yet. Load more Groups to determine the final series boundary.</p>}
    <div className="open-commitment-chart-series-list">
      {preview.map((series) => {
        const parsedValues = series.rows.map((row) => parseAmountUnits(row.open_commitment));
        const validValues = parsedValues.filter((value) => value !== null);
        const maximum = validValues.reduce((largest, value) => absolute(value) > largest ? absolute(value) : largest, 0n);
        const label = [series.company_code, series.basis, series.currency].join(' · ');
        return <figure className="open-commitment-chart-series" key={series.key}>
          <figcaption>{label}</figcaption>
          <ul>{series.rows.map((row, index) => {
            const units = parsedValues[index];
            // Typed shared value keeps zero, missing, blank, invalid, denied,
            // partial, stale and error states distinct instead of a generic
            // "Not available"; optional withdrawal metadata is read when present.
            const money = typedMoney(row.open_commitment, {
              iso: row.currency,
              company: series.company_code,
              basis: series.basis,
              state: row.open_commitment_state ?? row.state,
              reason: row.open_commitment_reason ?? row.reason,
            });
            const shownLines = typedCount(row.line_count);
            const lineText = shownLines.ok ? shownLines.display : shownLines.stateWord;
            const denied = money.state === 'denied';
            const exactSource = money.ok && money.sourceValue !== null && money.sourceValue !== undefined && money.sourceValue !== ''
              ? ` · exact source ${money.sourceValue}`
              : '';
            const ariaLabel = denied
              ? money.ariaLabel
              : `Filter rows: ${series.company_code}, ${series.basis} basis, ${series.currency}, category ${row.category}, open commitment ${money.ariaLabel}, ${lineText} lines. Filter rows by this company, basis, currency and category.`;
            const barTitle = denied ? undefined : `${ariaLabel}${exactSource}`;
            return (
              <li className="open-commitment-chart-row" key={row.category}>
                <span className="open-commitment-chart-category">{row.category}</span>
                <button
                  type="button"
                  className="open-commitment-chart-bar-button"
                  aria-label={ariaLabel}
                  title={barTitle}
                  onClick={() => onSlice({
                    company_code: series.company_code,
                    basis: series.basis,
                    currency: series.currency,
                    category: row.category,
                    label: `${series.company_code} · ${series.basis} · ${series.currency} · ${row.category}`,
                  })}
                >
                  <span className="open-commitment-chart-track" aria-hidden="true">
                    {units !== null && (
                      <span
                        className={`open-commitment-chart-bar${units < 0n ? ' negative' : ''}`}
                        style={{ width: percentWidth(units, maximum), minWidth: units === 0n ? '0px' : '1px' }}
                      />
                    )}
                  </span>
                </button>
                <span className="open-commitment-chart-amount"><ReportNumber result={money} /></span>
              </li>
            );
          })}</ul>
        </figure>;
      })}
    </div>
  </section>;
}

// AUD-16: the main answer for one company, from the service's own totals, one
// figure per currency and never a total across currencies. The company's own
// (local) currency leads; without it, each document currency is shown.
export function headlineTotals(summary, version) {
  const totals = Array.isArray(summary?.totals) ? summary.totals : [];
  if (summary?.version !== version || (summary.not_published ?? []).length) return null;
  if (new Set(totals.map((row) => row.company_code)).size !== 1) return null;
  const local = totals.filter((row) => row.basis === 'LOCAL');
  return { company: totals[0].company_code, basis: local.length ? 'LOCAL' : 'DOCUMENT', rows: local.length ? local : totals };
}

// AUD-01: what the figure covers. The year is the server's; none is assumed.
export function coversText(summary, version) {
  const year = summary?.version === version ? String(summary?.ledger_year ?? '') : '';
  return /^\d{4}$/.test(year)
    ? `Receipts and invoices to end of ${year}, order status as copied from SAP.`
    : 'Order status as copied from SAP.';
}

function Headline({ answer }) {
  return (
    <span className="txt">
      <span className="cap">Open commitment</span>
      {answer ? answer.rows.map((row) => (
        <span className="big" key={row.currency}>
          {typedMoney(row.total, { iso: row.currency, company: row.company_code, basis: row.basis }).display}
        </span>
      )) : <span className="big">—</span>}
      <span className="cap">{!answer
        ? 'Figures stay separate by company, basis, currency and category in the groups below; no combined total is calculated.'
        : answer.basis === 'LOCAL'
          ? `${answer.company} · local currency. Document-currency figures are in the groups below.`
          : `${answer.company} · document currencies, each on its own; they are not added together.`}</span>
    </span>
  );
}

function Exports({ companies, version, generationRef, onError }) {
  const exporting = useExportRun();
  async function download(format) {
    const startedGeneration = generationRef.current;
    try {
      const response = await request(`${SERVICE}exportGroups(companies=${text(companies)},format='${format}',expected_version=${version})`);
      if (generationRef.current !== startedGeneration) return;
      const blob = await response.blob();
      if (generationRef.current !== startedGeneration) return;
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `jod_open-commitment_v${version}.${format}`;
      link.click();
      URL.revokeObjectURL(url);
    } catch (failure) {
      if (isExportBusy(failure)) throw failure;
      if (generationRef.current === startedGeneration) onError(failure, startedGeneration);
    }
  }
  return (
    <div className="open-commitment-exports" aria-label="Export Open Commitment groups">
      <button type="button" disabled={exporting.running('csv')} onClick={() => exporting.run('csv', () => download('csv'))}>Export CSV</button>
      <button type="button" disabled={exporting.running('xlsx')} onClick={() => exporting.run('xlsx', () => download('xlsx'))}>Export Excel</button>
      {exporting.status}
    </div>
  );
}

// Pilot U2: the address keeps the tab and the company, basis, currency and age band, and nothing else
// (docs/drill-down-pilot-contract.md, "Address"). Only the four published age bands are accepted.
const AGE_GROUPS = ['0-30', '31-60', '61-90', '91-plus'];

const routeTabOf = (value) => (value === 'rows' || value === 'exports' ? value : null);

export function selectionFromAddress(routeSlice, companies) {
  const parsed = parseSlice(typeof routeSlice === 'string' ? routeSlice : '');
  const picked = {};
  if (parsed.company && (companies === 'all' || String(companies).split(',').includes(parsed.company))) {
    picked.company_code = parsed.company;
  }
  if (parsed.basis) picked.basis = parsed.basis;
  if (parsed.currency) picked.currency = parsed.currency;
  if (!Object.keys(picked).length) return null;
  const label = sliceLabelFor(picked);
  if (AGE_GROUPS.includes(parsed.ageGroup)) picked.ageGroup = parsed.ageGroup;
  return { ...picked, companies, label };
}

export function selectionAddress(slice) {
  if (!slice) return null;
  return serializeSlice({
    company: slice.company_code, basis: slice.basis, currency: slice.currency,
    ageGroup: AGE_GROUPS.includes(slice.ageGroup) ? slice.ageGroup : undefined,
  }) || null;
}

function Page({ view, routeTab = null, routeSlice = null, onRouteState, numberPreferences, groupEur = false, onGroupEurChange }) {
  const [pinned, togglePinned] = usePinned('open-commitment');
  const origin = useDataOrigin('open-commitment');
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [reload, setReload] = useState(0);
  const [summary, setSummary] = useState(null);
  const [tab, setTab] = useState(() => routeTabOf(routeTab) ?? 'overview');
  const [slice, setSlice] = useState(() => selectionFromAddress(routeSlice, view.companies));
  const [rowsSort, setRowsSort] = useState(() => normalizeSort(null, GROUPS_SORT));
  const controllerRef = useRef(null);
  const generationRef = useRef(0);
  const effectiveSlice = slice && slice.companies === view.companies ? slice : null;
  // The summary in EUR is also how the company-currency page learns whether EUR can be chosen.
  const [eurReload, setEurReload] = useState(0);
  const [rateChanged, setRateChanged] = useState(false);
  // A version that changed under the EUR view withholds its figures until that read is refreshed.
  const [eurChangedAt, setEurChangedAt] = useState(null);
  const eurSummary = useEurRead(eurSummaryUrl(view.companies), `${reload}.${eurReload}`);
  const eurAsked = `${reload}.${eurReload} ${view.companies}`;

  // Back, Forward and links: the address changes the page. A selection the address already matches is
  // left as it is, because it may hold the category, which the address does not.
  useEffect(() => { setTab(routeTabOf(routeTab) ?? 'overview'); }, [routeTab]);
  useEffect(() => {
    setSlice((current) => (selectionAddress(current) === (routeSlice ?? null)
      ? current : selectionFromAddress(routeSlice, view.companies)));
    // Anything the page does not accept is taken out of the address, without a new history entry.
    const clean = selectionAddress(selectionFromAddress(routeSlice, view.companies));
    if (clean !== (routeSlice ?? null)) {
      globalThis.history.replaceState(globalThis.history.state, '',
        buildHash({ name: 'report', id: 'open-commitment', tab: routeTabOf(routeTab), slice: clean }));
    }
  }, [routeSlice]);

  // A changed company selection drops the filter, as before; it is not kept for the next companies.
  const scopeRef = useRef(view.companies);
  useEffect(() => {
    if (scopeRef.current === view.companies) return;
    scopeRef.current = view.companies;
    choose(null);
  }, [view.companies]);

  // The page changes the address.
  function choose(nextSlice, nextTab = tab) {
    setSlice(nextSlice);
    setTab(nextTab);
    onRouteState?.({ tab: routeTabToHashPart(nextTab), slice: selectionAddress(nextSlice) });
  }

  useEffect(() => {
    generationRef.current += 1;
    const controller = new AbortController();
    controllerRef.current = controller;
    setData(null);
    setError(null);
    setSummary(null);
    if (groupEur) return undefined;
    // A missing total only leaves the headline a dash; the groups report failures.
    json(`${SERVICE}summary(companies=${text(view.companies)})`, { signal: controller.signal })
      .then((result) => { if (!controller.signal.aborted) setSummary(result); })
      .catch(() => {});
    readSnapshot(view.companies, view.currency, controller.signal).then((result) => {
      if (!controller.signal.aborted) setData(result);
    }).catch((failure) => {
      if (!controller.signal.aborted) setError(failure);
    });
    return () => {
      controller.abort();
      if (controllerRef.current === controller) controllerRef.current = null;
    };
  }, [view, reload, groupEur]);
  useEffect(() => () => { generationRef.current += 1; }, []);

  function refreshReport() {
    generationRef.current += 1;
    choose(null);
    setReload((value) => value + 1);
  }

  function handleError(failure, startedGeneration = generationRef.current) {
    if (startedGeneration !== generationRef.current) return;
    if (failure?.status === 409 || failure?.code === 'VersionChanged') {
      generationRef.current += 1;
      controllerRef.current?.abort();
      setData(null);
    }
    setError(failure);
  }

  function applySlice(partial) {
    if (data?.version === null || data?.version === undefined) return;
    choose({ ...partial, version: data.version, companies: view.companies }, 'rows');
  }

  function onSliceChange(next) {
    if (!next) {
      choose(null);
      return;
    }
    if (data?.version === null || data?.version === undefined) return;
    const normalized = { ...next, version: data.version, companies: view.companies };
    choose({ ...normalized, label: normalized.label ?? sliceLabelFor(normalized) });
  }

  // Quick chips edit the same slice dimensions the chart bars set, so the
  // chip bar and the Rows query stay one applied state pinned to the version.
  function applyRowFilters(nextFilters) {
    const clean = sanitizeFilters(nextFilters, filterFields);
    const picked = {};
    for (const key of SLICE_KEYS) if (clean[key]) picked[key] = clean[key];
    if (!Object.keys(picked).length) {
      choose(null);
      return;
    }
    if (data?.version === null || data?.version === undefined) return;
    choose({ ...picked, version: data.version, companies: view.companies, label: sliceLabelFor(picked) });
  }

  function clearRowFilters() {
    choose(null);
  }

  const filterFields = groupsFilterFields(view, data, effectiveSlice);
  const tableVersion = data?.version ?? null;
  const appliedFilters = {
    company_code: effectiveSlice?.company_code ?? '',
    basis: effectiveSlice?.basis ?? '',
    currency: effectiveSlice?.currency ?? '',
    category: effectiveSlice?.category ?? '',
  };

  // The order lines stand below one PO group. The address holds its company, basis and currency, not the category.
  const itemsGroup = effectiveSlice?.company_code && effectiveSlice.basis && effectiveSlice.currency
    && (effectiveSlice.category ?? 'PO') === 'PO' && tableVersion !== null ? effectiveSlice : null;
  const [focusItems, setFocusItems] = useState(false);
  const itemsColumn = {
    key: 'items',
    label: 'Items',
    sortable: false,
    render: (row) => (row.category === 'PO' ? (
      <button type="button" className="linkish"
        aria-label={`View items: ${row.company_code}, ${row.basis} basis, ${row.currency}`}
        onClick={() => {
          setFocusItems(true);
          applySlice({ company_code: row.company_code, basis: row.basis, currency: row.currency, category: 'PO' });
        }}>View items</button>
    ) : null),
  };

  function renderRows(paged) {
    if (!data || tableVersion === null) return null;
    return (
      <ReportRows
        key={`${view.companies}|${tableVersion}`}
        ariaLabel="Rows"
        heading="Rows"
        tableLabel="Open Commitment groups table"
        tableClassName="plain-table open-commitment-table"
        columns={[itemsColumn, ...GROUP_COLUMNS]}
        rowKey={(row) => `${row.company_code}|${row.category}|${row.basis}|${row.currency}`}
        service={SERVICE}
        entity="Groups"
        params={[
          ['companies', view.companies],
          ['expected_version', tableVersion],
          ['$select', SELECT_FIELDS.join(',')],
        ]}
        filterFields={filterFields}
        filters={appliedFilters}
        onApplyFilters={applyRowFilters}
        onClearFilters={clearRowFilters}
        filterHint={GROUPS_FILTER_HINT}
        showFilters={paged}
        sortSpec={{ ...GROUPS_SORT, lead: currencyFirst(view.currency) }}
        sort={rowsSort}
        onSortChange={setRowsSort}
        paged={paged}
        emptyMessage={effectiveSlice
          ? 'No Open Commitment groups match this slice.'
          : 'No Open Commitment groups were returned for this company scope.'}
        loadingMessage={effectiveSlice ? 'Loading filtered groups…' : 'Loading Open Commitment groups…'}
        errorMessage="Open Commitment groups could not be loaded"
        onRefresh={refreshReport}
        onShowAllRows={paged ? undefined : () => choose(effectiveSlice, 'rows')}
      />
    );
  }

  const appliedCompanies = view.companies === 'all' ? 'All accessible companies' : view.companies.split(',').join(', ');
  const failurePanel = error
    ? panelStateForFailure(error, {
      subject: 'Open Commitment groups',
      versionMessage: 'The data version changed while this report was loading or exporting. Previous values are withheld.',
      fallback: `Open Commitment groups could not be loaded: ${error.message}.`,
      retryLabel: 'Refresh report',
    })
    : null;
  const status = failurePanel ? (
    <ReportStatePanel
      state={failurePanel.state}
      title={failurePanel.title}
      reason={failurePanel.reason}
      onRetry={failurePanel.retryLabel ? refreshReport : undefined}
      retryLabel={failurePanel.retryLabel}
      skeleton="panel"
    />
  ) : null;
  const answer = data ? headlineTotals(summary, data.version) : null;
  const scopeBar = (
    <section className="open-commitment-intro" aria-label="Applied scope">
      <p className="open-commitment-synthetic">{originText(origin, 'Synthetic calculation · not reconciled or certified to SAP', 'Not reconciled or certified to SAP')}</p>
      {data && <p className="open-commitment-covers"><strong>{coversText(summary, data.version)}</strong></p>}
      <p>The global dashboard date range does not filter these groups. This is the current published position, not a dated as-of balance: the service returns no as-of date and no coverage date range, so dashboard dates are never applied as an as-of.</p>
      <p>Remaining value stays separate by company, category group, basis and currency; no total is formed across groups, bases or currencies. View items beside a PO group lists its order lines.</p>
      <p>Applied company scope: <strong>{appliedCompanies}</strong></p>
      <EurSwitch value="company" available={Boolean(eurSummary.data)}
        reason={eurSummary.loading ? 'Checking whether EUR is available' : eurReason(eurSummary.error)}
        onChange={(next) => onGroupEurChange?.(next === 'eur')} />
      {data && <p className="open-commitment-version">{data.version === null ? 'No group version was returned for this scope.' : `Data version ${data.version}`}</p>}
    </section>
  );
  const loadingStatus = !data && !error ? <ReportStatePanel state="loading" skeleton="table" /> : null;
  const noGroupsStatus = (
    <ReportStatePanel
      state="empty"
      reason="No Open Commitment groups were returned for this company scope."
    />
  );
  const overview = (
    <>
      {status}
      {loadingStatus}
      {data && <>
        <CompanyChart groups={data.groups} more={data.more} version={data.version} currency={view.currency}
          onSlice={(partial) => applySlice(partial)} />
        {tableVersion === null ? noGroupsStatus : <>
          <p className="open-commitment-table-hint">Showing the first loaded page of groups; the Rows tab shows the full paged table.</p>
          {renderRows(false)}
        </>}
      </>}
    </>
  );
  const rowsPanel = (
    <>
      {status}
      {loadingStatus}
      {data && (tableVersion === null ? noGroupsStatus : renderRows(true))}
      {data && itemsGroup && (
        <OrderItems
          key={[view.companies, itemsGroup.company_code, itemsGroup.basis, itemsGroup.currency, tableVersion].join('|')}
          companies={view.companies}
          group={itemsGroup}
          version={tableVersion}
          ageGroup={itemsGroup.ageGroup}
          onAgeGroup={(ageGroup) => choose({ ...itemsGroup, ageGroup })}
          onBack={() => { setFocusItems(false); choose(null); }}
          onRefresh={refreshReport}
          focusOnOpen={focusItems}
        />
      )}
    </>
  );
  const exportsPanel = (
    <>
      {status}
      {loadingStatus}
      {data?.version !== null && data?.version !== undefined && <>
        <p className="open-commitment-table-hint">Exports cover the full company scope above. Rows filters, sort and slice do not change the export. {EXPORT_LIMIT_TEXT}</p>
        <Exports companies={view.companies} version={data.version} generationRef={generationRef} onError={handleError} />
      </>}
      {data && data.version === null && <p role="status" className="open-commitment-status">Exports are available when a group version is returned for this scope.</p>}
    </>
  );

  if (groupEur) {
    // Basis and currency belong to company and document currency; a company or category still applies.
    const eurSlice = effectiveSlice?.company_code || effectiveSlice?.category ? effectiveSlice : null;
    return (
      <OpenCommitmentEur
        companies={view.companies}
        covers={(data) => coversText(data, data.version)}
        summary={eurSummary}
        stale={eurChangedAt === eurAsked}
        onVersionChanged={() => setEurChangedAt(eurAsked)}
        onReload={() => { setRateChanged(false); setEurReload((value) => value + 1); }}
        rateChanged={rateChanged}
        onRateChanged={() => { setRateChanged(true); setEurReload((value) => value + 1); }}
        slice={eurSlice}
        onPick={(company_code, category) => {
          setFocusItems(category === 'PO');
          choose({ company_code, category, version: eurSummary.data.version, companies: view.companies,
            label: `${company_code} · ${category}` }, 'rows');
        }}
        focusItems={focusItems}
        onAgeGroup={(ageGroup) => choose({ ...eurSlice, ageGroup })}
        onBack={() => { setFocusItems(false); choose(null); }}
        preferences={numberPreferences}
        onGroupEurChange={onGroupEurChange}
        onRows={() => choose(effectiveSlice, 'rows')}
        onExports={() => choose(effectiveSlice, 'exports')}
        frame={{
          ariaLabel: 'Open Commitment report', reportTitle: 'Open Commitment', pinned, onTogglePin: togglePinned,
          backLabel: 'Procurement', backHref: '#/area/procurement', eyebrow: 'Procurement / report',
          question: 'What value is still outstanding?', tab, onTabChange: (next) => choose(effectiveSlice, next),
          slice: eurSlice, onSliceChange, sliceLabel: [eurSlice?.company_code, eurSlice?.category].filter(Boolean).join(' · ') || undefined,
          onClearFilters: eurSlice ? () => choose(null) : undefined,
        }}
      />
    );
  }

  return (
    <div className="open-commitment-page">
      <style>{styles}{eurPartStyles}</style>
      <ReportFrame
        ariaLabel="Open Commitment report"
        reportTitle="Open Commitment"
        pinned={pinned}
        onTogglePin={togglePinned}
        backLabel="Procurement"
        backHref="#/area/procurement"
        eyebrow="Procurement / report"
        definition={OPEN_COMMITMENT_NOTES.definition}
        question="What value is still outstanding?"
        calculation={calculationLines(OPEN_COMMITMENT_NOTES)}
        scopeBar={scopeBar}
        headline={<Headline answer={answer} />}
        tab={tab}
        onTabChange={(next) => choose(effectiveSlice, next)}
        slice={effectiveSlice}
        onSliceChange={onSliceChange}
        sliceLabel={effectiveSlice?.label ?? (effectiveSlice ? sliceLabelFor(effectiveSlice) : undefined)}
        filterBar={effectiveSlice ? (
          <span className="open-commitment-slice-note">Rows are filtered on the server by company, basis, currency and category.</span>
        ) : null}
        overview={overview}
        rows={rowsPanel}
        exports={exportsPanel}
        footNote={data && data.version !== null
          ? <>Source: published open commitments · Coverage: the applied company scope · Version {data.version} · Read only · subject to reconciliation</>
          : 'Source: published open commitments · Coverage: the applied company scope · Read only · subject to reconciliation'}
      />
    </div>
  );
}

export default { id: 'open-commitment', title: 'Open Commitment', order: 30, area: 'procurement', kind: 'report', Page };
