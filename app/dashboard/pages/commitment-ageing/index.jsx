import { ReportFrame, ReportSegmented } from '../../report-frame.jsx';
import { calculationLines, notesFor } from '../../report-notes.js';
import { ReportRows } from '../../report-rows.jsx';
import { currencyFirst, odataLiteral, previewSeries } from '../../report-rows.js';
import { ReportStatePanel } from '../../report-status.jsx';
import { ReportNumber, useReportNumberPreferences } from '../../report-values.jsx';
import { bucketRank, exactDisplay, panelStateForFailure, orderBuckets, typedCount } from '../po-overview/procurement-cf.js';
import CommitmentAgeingEur, { eurSummaryUrl } from './eur.jsx';
import { EUR_NOTHING_PUBLISHED, eurReason, eurRefused, useEurRead } from '../../eur-figures.jsx';
import { EurSwitch, eurPartStyles } from '../../eur-parts.jsx';
import { isUnpublishedFailure } from '../../service-state.js';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { request, text } from '../../api.js';
import styles from './styles.js';
import { originText, useDataOrigin } from '../../data-origin.js';
import { datedText, listed, listText } from '../../date-format.js';
import { useExportRun } from '../../export-run.jsx';
import { EXPORT_LIMIT_TEXT, isExportBusy } from '../../export-limits.js';
import { noStop } from '../../sentence.js';

// Commitment Ageing inside ReportFrame: snapshot coverage, the age-bucket
// chart and the first preview of groups on Overview; the full coverage and
// groups tables on Rows; coverage and group exports on the Exports tab. The
// Coverage and Groups snapshot reads keep their shared snapshot version
// pinning. A chart bar is the slice: Groups rows are re-queried on the server
// with a $filter over company_code, basis, currency, category and bucket,
// pinned to the snapshot version, while the snapshot groups stay untouched so
// clearing the slice returns to them. No figure is summed or converted in the
// browser, and currencies are never combined.
//
// Coverage and Groups tables use the shared ReportRows component: server-side
// allow-listed sorting with stable tie-breaks, scoped paging, aria-sort and a
// truthful count only from @odata.count. The snapshot bootstrap read still
// discovers and pins the version, feeds the chart, and keeps one version for
// every read; the small bridge below serves unchanged first-page reads from
// that snapshot (no extra server call), observes paging/sort/slice responses
// for version conflicts and chart paging state, and keeps stale responses out.
const SERVICE = 'odata/v4/commitment-ageing/';
const COMMITMENT_AGEING_NOTES = notesFor('commitment-ageing');
const PAGE_SIZE = 200;
const ROWS_PAGE_SIZE = 50;
const ROWS_PAGE_SIZES = [25, 50, 100];
const PREVIEW_ROWS = 25;
const COVERAGE_COLUMNS = ['version', 'company_code', 'business_date', 'time_zone', 'metric_revision', 'max_lookback_days', 'categories', 'included_states', 'included_lines', 'lines_outside_window', 'lines_truncated'];
const GROUP_COLUMNS = ['version', 'company_code', 'basis', 'currency', 'category', 'bucket', 'open_commitment', 'lines'];
const COVERAGE_ORDER = ['company_code'];
const GROUP_ORDER = ['company_code', 'basis', 'currency', 'category', 'bucket'];
const COVERAGE_ORDER_CLAUSE = COVERAGE_ORDER.join(',');
// The first page holds the company-currency groups of every company when that currency is chosen (AUD-76).
const groupOrder = (currency) => (currency === 'document'
  ? GROUP_ORDER : ['basis desc', 'company_code', 'currency', 'category', 'bucket']);

const SLICE_FIELDS = [
  { key: 'company_code', label: 'Company' },
  { key: 'basis', label: 'Basis' },
  { key: 'currency', label: 'Currency' },
  { key: 'category', label: 'Category' },
  { key: 'bucket', label: 'Age bucket' },
];
const SLICE_FIELD_KEYS = SLICE_FIELDS.map(({ key }) => key);
const PINNED_KEY = 'jod-pinned-reports';
const PINNED_LIMIT = 20;

function readPinned(id) {
  try {
    const parsed = JSON.parse(window.localStorage.getItem(PINNED_KEY) ?? '[]');
    return Array.isArray(parsed) && parsed.includes(id);
  } catch {
    return false;
  }
}

function togglePinned(id) {
  try {
    const parsed = JSON.parse(window.localStorage.getItem(PINNED_KEY) ?? '[]');
    const current = Array.isArray(parsed) ? parsed.filter((value) => typeof value === 'string') : [];
    const next = current.includes(id)
      ? current.filter((value) => value !== id)
      : [...current, id].slice(-PINNED_LIMIT);
    window.localStorage.setItem(PINNED_KEY, JSON.stringify(next));
    return next.includes(id);
  } catch {
    return null;
  }
}

function openScopePicker() {
  if (typeof document === 'undefined') return;
  const trigger = document.querySelector('.scope-summary, .scope-prompt');
  if (trigger instanceof HTMLElement) trigger.click();
}

function uniqueValues(values) {
  return [...new Set(values.filter((value) => typeof value === 'string' && value !== ''))].sort();
}

function withCurrent(values, current) {
  const list = [...values];
  if (typeof current === 'string' && current !== '' && !list.includes(current)) list.push(current);
  return list;
}

function makeSliceLabel(slice) {
  return SLICE_FIELD_KEYS
    .map((key) => (slice && typeof slice[key] === 'string' ? slice[key] : ''))
    .filter((value) => value !== '')
    .join(' · ');
}

function groupsSlicePredicates(slice) {
  if (!slice || typeof slice !== 'object') return [];
  const predicates = [];
  if (typeof slice.company_code === 'string' && /^[A-Za-z0-9]{1,4}$/.test(slice.company_code)) {
    predicates.push(`company_code eq ${odataLiteral(slice.company_code)}`);
  }
  if (slice.basis === 'DOCUMENT' || slice.basis === 'LOCAL') {
    predicates.push(`basis eq ${odataLiteral(slice.basis)}`);
  }
  if (typeof slice.currency === 'string' && /^[A-Z]{3}$/.test(slice.currency)) {
    predicates.push(`currency eq ${odataLiteral(slice.currency)}`);
  }
  if (typeof slice.category === 'string' && /^[A-Za-z0-9_+.-]{1,40}$/.test(slice.category)) {
    predicates.push(`category eq ${odataLiteral(slice.category)}`);
  }
  if (typeof slice.bucket === 'string' && /^[A-Za-z0-9_+.-]{1,24}$/.test(slice.bucket)) {
    predicates.push(`bucket eq ${odataLiteral(slice.bucket)}`);
  }
  return predicates;
}

function groupsSliceFilter(slice) {
  return groupsSlicePredicates(slice).join(' and ');
}

function listUrl(entity, companies, skip, version, currency) {
  const expected = version === null ? '' : `&expected_version=${version}`;
  const columns = entity === 'Coverage' ? COVERAGE_COLUMNS : GROUP_COLUMNS;
  const order = entity === 'Coverage' ? COVERAGE_ORDER : groupOrder(currency);
  return `${SERVICE}${entity}?companies=${encodeURIComponent(companies)}${expected}`
    + `&$select=${columns.join(',')}&$orderby=${order.join(',')}&$top=${PAGE_SIZE}&$skip=${skip}`;
}

async function readPage(entity, companies, skip, version, signal, currency) {
  const response = await fetch(listUrl(entity, companies, skip, version, currency), { signal });
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    throw Object.assign(new Error(body.error?.message ?? `Request failed (${response.status})`), {
      status: response.status, code: body.error?.code,
    });
  }
  const { value = [] } = await response.json();
  if (!Array.isArray(value)) throw new Error(`The service returned an invalid ${entity} response.`);
  const rowVersion = version ?? value[0]?.version ?? null;
  if (value.some((row) => row.version !== rowVersion) || (value.length && rowVersion === null)) {
    throw Object.assign(new Error(`The service returned ${entity} rows from different or unknown versions.`), { code: 'VersionChanged' });
  }
  return { rows: value, version: rowVersion, more: value.length === PAGE_SIZE };
}

async function readSnapshot(companies, currency, signal) {
  let coverage = await readPage('Coverage', companies, 0, null, signal);
  let version = coverage.version;
  let groups;
  if (version !== null) {
    groups = await readPage('Groups', companies, 0, version, signal, currency);
  } else {
    groups = await readPage('Groups', companies, 0, null, signal, currency);
    version = groups.version;
    if (version !== null) coverage = await readPage('Coverage', companies, 0, version, signal);
  }
  if ((coverage.version !== null && coverage.version !== version)
    || (groups.version !== null && groups.version !== version)) {
    throw Object.assign(new Error('Coverage and groups did not come from the same snapshot version.'), { code: 'VersionChanged' });
  }
  return { version, coverage: coverage.rows, coverageMore: coverage.more, groups: groups.rows, groupsMore: groups.more,
    groupOrder: groupOrder(currency).join(',') };
}

function isVersionConflict(failure) {
  return failure?.status === 409 || failure?.code === 'VersionChanged';
}

const COVERAGE_ROWS_COLUMNS = [
  { key: 'company_code', label: 'Company' },
  { key: 'business_date', label: 'Business date' },
  { key: 'time_zone', label: 'Time zone' },
  { key: 'metric_revision', label: 'Metric revision' },
  { key: 'max_lookback_days', label: 'Look-back days', amount: true, render: (row) => <ReportNumber value={row.max_lookback_days === null || row.max_lookback_days === undefined ? null : String(row.max_lookback_days)} role="count" company={row.company_code} label="Look-back days" /> },
  { key: 'categories', label: 'Categories', render: (row) => listText(row.categories) },
  { key: 'included_states', label: 'Included states', render: (row) => listText(row.included_states) },
  { key: 'included_lines', label: 'Included lines', amount: true, render: (row) => <ReportNumber value={row.included_lines === null || row.included_lines === undefined ? null : String(row.included_lines)} role="count" company={row.company_code} label="Included lines" /> },
  { key: 'lines_outside_window', label: 'Outside-window lines', amount: true, render: (row) => <ReportNumber value={row.lines_outside_window === null || row.lines_outside_window === undefined ? null : String(row.lines_outside_window)} role="count" company={row.company_code} label="Outside-window lines" /> },
  { key: 'lines_truncated', label: 'Line list truncated', render: (row) => (row.lines_truncated ? 'Yes' : 'No') },
];

const GROUP_ROWS_COLUMNS = [
  { key: 'company_code', label: 'Company' },
  { key: 'basis', label: 'Basis' },
  { key: 'currency', label: 'Currency' },
  { key: 'category', label: 'Category' },
  { key: 'bucket', label: 'Age bucket' },
  { key: 'open_commitment', label: 'Open commitment', amount: true, typed: { role: 'amount', isoField: 'currency', companyField: 'company_code', basisField: 'basis' } },
  { key: 'lines', label: 'Lines', amount: true, render: (row) => <ReportNumber value={row.lines === null || row.lines === undefined ? null : String(row.lines)} role="count" company={row.company_code} label="Lines" /> },
];

const COVERAGE_SORT = {
  allowed: COVERAGE_ROWS_COLUMNS.map(({ key }) => key),
  tieBreakers: ['company_code'],
  defaultField: 'business_date',
  defaultDirection: 'desc',
  fieldTypes: { business_date: 'date' },
  labels: Object.fromEntries(COVERAGE_ROWS_COLUMNS.map(({ key, label }) => [key, label])),
};

const GROUP_SORT = {
  allowed: GROUP_ROWS_COLUMNS.map(({ key }) => key),
  tieBreakers: ['company_code', 'basis', 'currency', 'category', 'bucket'],
  defaultField: 'open_commitment',
  defaultDirection: 'desc',
  fieldTypes: { open_commitment: 'amount', lines: 'count' },
  labels: Object.fromEntries(GROUP_ROWS_COLUMNS.map(({ key, label }) => [key, label])),
};

const COVERAGE_DEFAULT_SORT = Object.freeze({ field: 'business_date', direction: 'desc' });
const GROUP_DEFAULT_SORT = Object.freeze({ field: 'open_commitment', direction: 'desc' });

function rowsParams(companies, version, columns) {
  const params = [['companies', companies]];
  if (version !== null && version !== undefined) params.push(['expected_version', version]);
  params.push(['$select', columns.join(',')]);
  return params;
}

function coverageRowKey(row) {
  return row.company_code;
}

function groupRowKey(row) {
  return `${row.company_code}|${row.basis}|${row.currency}|${row.category}|${row.bucket}`;
}

function rowsQueryInfo(rawUrl) {
  if (typeof rawUrl !== 'string' || !rawUrl.includes('odata/v4/commitment-ageing/')) return null;
  let url;
  try {
    url = new URL(rawUrl, globalThis.location.href);
  } catch {
    return null;
  }
  if (!url.searchParams.has('$count')) return null;
  const path = decodeURIComponent(url.pathname);
  const entity = path.endsWith('/Coverage') ? 'Coverage' : path.endsWith('/Groups') ? 'Groups' : null;
  return entity ? { url, entity } : null;
}

function rowsCacheKey(url) {
  return `${url.origin}${url.pathname}${url.search}`;
}

// A first-page, default-order, unfiltered read is exactly the page already
// returned by the snapshot bootstrap. Serve it from that response so the
// shared table does not repeat the same server read.
function snapshotRowsResponse(info, snapshot) {
  if (!snapshot) return null;
  const params = info.url.searchParams;
  if (params.get('companies') !== snapshot.companies) return null;
  const expected = params.get('expected_version');
  if (snapshot.version === null || snapshot.version === undefined) {
    if (expected !== null) return null;
  } else if (expected !== String(snapshot.version)) {
    return null;
  }
  if (params.get('$skip') !== '0' || params.get('$filter')) return null;
  const order = info.entity === 'Coverage' ? COVERAGE_ORDER_CLAUSE : snapshot.groupOrder;
  if ((params.get('$orderby') ?? '') !== order) return null;
  const rows = info.entity === 'Coverage' ? snapshot.coverage : snapshot.groups;
  if (!Array.isArray(rows)) return null;
  const top = Number(params.get('$top'));
  if (!Number.isInteger(top) || top <= 0) return null;
  return new Response(JSON.stringify({ value: rows.slice(0, top) }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
}

function appendSnapshotPage(current, entity, rows, more) {
  if (!current || current.version === null || current.version === undefined) return null;
  const field = entity === 'Coverage' ? 'coverage' : 'groups';
  const keyOf = entity === 'Coverage' ? coverageRowKey : groupRowKey;
  const existing = Array.isArray(current[field]) ? current[field] : [];
  const seen = new Set(existing.map(keyOf));
  const added = [];
  for (const row of rows) {
    const key = keyOf(row);
    if (seen.has(key)) continue;
    seen.add(key);
    added.push(row);
  }
  return {
    ...current,
    [field]: [...existing, ...added],
    [entity === 'Coverage' ? 'coverageMore' : 'groupsMore']: more,
  };
}

function CoverageRows({ view, version, paged, onRefresh }) {
  return (
    <ReportRows
      ariaLabel="Commitment Ageing coverage rows"
      heading=""
      tableLabel="Commitment Ageing coverage table"
      tableClassName="commitment-ageing-table"
      columns={COVERAGE_ROWS_COLUMNS}
      rowKey={coverageRowKey}
      service={SERVICE}
      entity="Coverage"
      params={rowsParams(view.companies, version, COVERAGE_COLUMNS)}
      sortSpec={COVERAGE_SORT}
      defaultSort={COVERAGE_DEFAULT_SORT}
      paged={paged}
      defaultPageSize={paged ? ROWS_PAGE_SIZE : PREVIEW_ROWS}
      pageSizes={paged ? ROWS_PAGE_SIZES : [PREVIEW_ROWS]}
      loadingMessage="Loading coverage rows…"
      errorMessage="Coverage rows could not be loaded"
      emptyMessage="No coverage rows were returned for this company scope. Empty rows do not establish a zero amount or zero line count."
      onRefresh={onRefresh}
    />
  );
}

function GroupsRows({ view, version, slice, paged, onRefresh }) {
  const sortSpec = { ...GROUP_SORT, lead: currencyFirst(view.currency) };
  const filter = groupsSliceFilter(slice);
  const filtered = filter !== '';
  return (
    <ReportRows
      ariaLabel="Commitment Ageing groups rows"
      heading=""
      tableLabel="Commitment Ageing groups table"
      tableClassName="commitment-ageing-table"
      columns={GROUP_ROWS_COLUMNS}
      rowKey={groupRowKey}
      service={SERVICE}
      entity="Groups"
      params={rowsParams(view.companies, version, GROUP_COLUMNS)}
      basePredicates={filtered ? [filter] : []}
      sortSpec={sortSpec}
      defaultSort={GROUP_DEFAULT_SORT}
      paged={paged}
      defaultPageSize={paged ? ROWS_PAGE_SIZE : PREVIEW_ROWS}
      pageSizes={paged ? ROWS_PAGE_SIZES : [PREVIEW_ROWS]}
      loadingMessage={filtered ? 'Loading filtered groups…' : 'Loading groups…'}
      errorMessage="Groups rows could not be loaded"
      emptyMessage="No age-bucket groups were returned for this company scope. Empty rows do not establish a zero commitment amount or line count."
      onRefresh={onRefresh}
    />
  );
}

function parseAmountUnits(value) {
  const match = /^(-?)([0-9]+)(?:[.]([0-9]{1,6}))?$/.exec(String(value));
  if (!match) return null;
  const magnitude = BigInt(match[2]) * 1000000n + BigInt((match[3] ?? '').padEnd(6, '0'));
  return match[1] === '-' ? -magnitude : magnitude;
}

function absolute(value) {
  return value < 0n ? -value : value;
}

function percentWidth(value, maximum) {
  if (value === 0n || maximum === 0n) return '0%';
  const hundredths = (absolute(value) * 10000n) / maximum;
  return String(hundredths / 100n) + '.' + String(hundredths % 100n).padStart(2, '0') + '%';
}

// The service orders these key fields before bucket; a key change closes the preceding series.
// Buckets within a series are ordered 0-30, 31-60, 61-90, 91+ with any
// unknown/other bucket last; no bucket is dropped or renamed.
function bucketSeries(rows) {
  const grouped = [];
  for (const row of rows) {
    const key = JSON.stringify([row.company_code, row.basis, row.currency, row.category]);
    let series = grouped[grouped.length - 1];
    if (!series || series.key !== key) {
      series = { key, company_code: row.company_code, basis: row.basis, currency: row.currency, category: row.category, rows: [] };
      grouped.push(series);
    }
    series.rows.push(row);
  }
  for (const series of grouped) {
    series.rows.sort((left, right) => bucketRank(left.bucket) - bucketRank(right.bucket));
  }
  return grouped;
}
function ChartBar({ row, units, maximum, onSlice }) {
  const zero = units === 0n;
  const side = zero ? 'zero' : units < 0n ? 'negative' : 'positive';
  const style = { width: percentWidth(units, maximum), minWidth: zero ? '0px' : '1px' };
  const amount = exactDisplay(row.open_commitment, {
    iso: row.currency,
    company: row.company_code,
    basis: row.basis,
  });
  const lineCount = typedCount(row.lines);
  const amountDisplay = amount ? amount.display : (amount?.stateWord ?? 'Not available');
  const countDisplay = lineCount.ok ? lineCount.display : lineCount.stateWord;
  const ariaLabel = `Filter rows: ${row.company_code}, ${row.basis} basis, ${row.currency}, category ${row.category}, age bucket ${row.bucket}, open commitment ${amount ? amount.ariaLabel : 'No value'}, ${countDisplay} lines. Filter age-bucket rows by this company, basis, currency, category and bucket.`;
  return (
    <li className="commitment-ageing-chart-row">
      <span className="commitment-ageing-chart-bucket">{row.bucket}</span>
      <button
        type="button"
        className="commitment-ageing-chart-bar-button"
        aria-label={ariaLabel}
        title={`${ariaLabel} · exact source ${row.open_commitment}`}
        onClick={() => onSlice({
          company_code: row.company_code,
          basis: row.basis,
          currency: row.currency,
          category: row.category,
          bucket: row.bucket,
          label: `${row.company_code} · ${row.basis} · ${row.currency} · ${row.category} · ${row.bucket}`,
        })}
      >
        <span className="commitment-ageing-chart-track" aria-hidden="true">
          <span className="commitment-ageing-chart-slot commitment-ageing-chart-negative">
            {side === 'negative' && <span className="commitment-ageing-chart-bar" style={style} />}
          </span>
          <span className="commitment-ageing-chart-axis" />
          <span className="commitment-ageing-chart-slot commitment-ageing-chart-positive">
            {side === 'positive' && <span className="commitment-ageing-chart-bar" style={style} />}
          </span>
        </span>
      </button>
      <span className="commitment-ageing-chart-amount" title={`exact source ${row.open_commitment}`}>{amountDisplay} · {countDisplay} {row.lines === 1 || row.lines === '1' ? 'line' : 'lines'}</span>
    </li>
  );
}

function AgeBucketChart({ rows, more, version, currency, onSlice, referenceDates = [], basisValue = '' }) {
  if (version === null) return null;
  if (!rows.length) {
    return <section className="commitment-ageing-chart" aria-label="Age bucket chart preview">
      <h3>Age-bucket chart preview</h3>
      <p role="status">No age-bucket rows were returned; no chart is drawn and no zero amount is inferred.</p>
    </section>;
  }

  const allSeries = bucketSeries(rows);
  const incomplete = more ? allSeries.pop() : null;
  const preview = previewSeries(allSeries, currency, 6);
  const beyondPreview = allSeries.length > preview.length;
  const referenceText = referenceDates.length ? datedText(referenceDates.join(', ')) : 'not returned';
  const basisText = basisValue === 'DOCUMENT' ? 'Document' : basisValue === 'LOCAL' ? 'Company local' : 'All bases (DOCUMENT and LOCAL kept separate)';
  const bucketLabels = orderBuckets([...rows.map((row) => row.bucket), '0-30', '31-60', '61-90', '91+']);
  const hasUnknown = rows.some((row) => typeof row.bucket === 'string' && !['0-30', '31-60', '61-90', '91+'].includes(row.bucket));
  return <section className="commitment-ageing-chart" aria-label="Age bucket chart preview">
    <h3>Age-bucket chart preview</h3>
    <p className="commitment-ageing-chart-note">Version {version} · current basis: {basisText} · reference date (workspace business date): {referenceText}. Age is whole calendar days from the PO document date to that reference date; the dashboard date range does not move it. Buckets are ordered {bucketLabels.join(', ')}. Showing up to six complete company, basis, currency and category series from the currently loaded Groups rows; {currency === 'document' ? 'document currencies come first, and every company-currency series is drawn as well' : 'company-currency series come first and are all drawn, even beyond six'}. Exact values for every loaded group are in the table below; unrequested rows are not represented. Each series uses its own relative scale. Negative amounts extend left and positive amounts extend right; exact signed display amounts, exact source values and line counts are in each bar name. Activate a bar to filter the age-bucket rows to that company, basis, currency, category and bucket.</p>
    <p className="commitment-ageing-chart-note">{hasUnknown
      ? 'An unknown or other bucket is shown last and kept exactly as published; it is never dropped or merged.'
      : 'No unknown bucket is present in the loaded rows; any unknown bucket would sort last and stay separate.'} In-window bucket amounts by company, basis and currency tie to Open Commitment on the same scope; out-of-window lines are counted separately in coverage and never folded into a bucket.</p>
    {incomplete && <p className="commitment-ageing-chart-note">The final loaded series is omitted while more Groups may exist, because it could continue on the next page.</p>}
    {beyondPreview && <p className="commitment-ageing-chart-note">Additional complete loaded series are omitted from this compact preview and remain in the exact table.</p>}
    {!preview.length && <p role="status">No complete series is shown yet. Load more Groups to determine the final series boundary.</p>}
    <div className="commitment-ageing-chart-series-list">
      {preview.map((series) => {
        const values = series.rows.map((row) => parseAmountUnits(row.open_commitment));
        if (values.some((value) => value === null)) {
          return <p key={JSON.stringify([series.company_code, series.basis, series.currency, series.category])} role="status">Chart unavailable for one series because a returned amount is not an exact decimal string.</p>;
        }
        const maximum = values.reduce((largest, value) => absolute(value) > largest ? absolute(value) : largest, 0n);
        const label = [series.company_code, series.basis, series.currency, series.category].join(' · ');
        return <figure className="commitment-ageing-chart-series" key={JSON.stringify([series.company_code, series.basis, series.currency, series.category])}>
          <figcaption>{label}</figcaption>
          <ul>{series.rows.map((row, index) => <ChartBar key={row.bucket} row={row} units={values[index]} maximum={maximum} onSlice={onSlice} />)}</ul>

        </figure>;
      })}
    </div>
  </section>;
}

function Exports({ companies, version, generationRef, onError }) {
  const exporting = useExportRun();
  async function download(entity, format) {
    const startedGeneration = generationRef.current;
    const functionName = entity === 'Coverage' ? 'exportCoverage' : 'exportGroups';
    try {
      const response = await request(`${SERVICE}${functionName}(companies=${text(companies)},format='${format}',expected_version=${version})`);
      if (generationRef.current !== startedGeneration) return;
      const blob = await response.blob();
      if (generationRef.current !== startedGeneration) return;
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `jod_commitment-ageing-${entity.toLowerCase()}_v${version}.${format}`;
      link.click();
      URL.revokeObjectURL(url);
    } catch (failure) {
      if (isExportBusy(failure)) throw failure;
      if (generationRef.current === startedGeneration) onError(failure, startedGeneration);
    }
  }
  return <div className="commitment-ageing-exports">
    <div role="group" aria-label="Export Commitment Ageing coverage"><span>Coverage</span>
      <button type="button" disabled={exporting.running(['Coverage', 'csv'])} onClick={() => exporting.run(['Coverage', 'csv'], () => download('Coverage', 'csv'))}>CSV</button>
      <button type="button" disabled={exporting.running(['Coverage', 'xlsx'])} onClick={() => exporting.run(['Coverage', 'xlsx'], () => download('Coverage', 'xlsx'))}>Excel</button></div>
    <div role="group" aria-label="Export Commitment Ageing groups"><span>Age-bucket groups</span>
      <button type="button" disabled={exporting.running(['Groups', 'csv'])} onClick={() => exporting.run(['Groups', 'csv'], () => download('Groups', 'csv'))}>CSV</button>
      <button type="button" disabled={exporting.running(['Groups', 'xlsx'])} onClick={() => exporting.run(['Groups', 'xlsx'], () => download('Groups', 'xlsx'))}>Excel</button></div>
    {exporting.status}
  </div>;
}

function Page({ view, groupEur = false, onGroupEurChange }) {
  const origin = useDataOrigin('commitment-ageing');
  const preferences = useReportNumberPreferences();
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [reload, setReload] = useState(0);
  const [tab, setTab] = useState('overview');
  const [slice, setSlice] = useState(null);
  const [pinned, setPinned] = useState(() => readPinned('commitment-ageing'));
  const controllerRef = useRef(null);
  const generationRef = useRef(0);
  const dataRef = useRef(null);
  const cacheRef = useRef(new Map());
  const handlersRef = useRef({});
  const snapshot = data && data.companies === view.companies ? data : null;
  dataRef.current = snapshot;
  const effectiveSlice = slice && slice.companies === view.companies ? slice : null;
  // Group EUR can be chosen only when the server has it, so company currency asks too.
  const [eurReload, setEurReload] = useState(0);
  const [rateChanged, setRateChanged] = useState(false);
  const [eurChangedAt, setEurChangedAt] = useState(null);
  const eurCompanies = groupEur && effectiveSlice?.company_code ? effectiveSlice.company_code : view.companies;
  const eurSummary = useEurRead(eurSummaryUrl(eurCompanies), eurReload);
  const eurAsked = `${eurReload} ${eurCompanies}`;

  useEffect(() => {
    generationRef.current += 1;
    const controller = new AbortController();
    controllerRef.current = controller;
    cacheRef.current.clear();
    dataRef.current = null;
    setData(null);
    setError(null);
    readSnapshot(view.companies, view.currency, controller.signal).then((result) => {
      if (controller.signal.aborted) return;
      const next = { ...result, companies: view.companies };
      dataRef.current = next;
      setData(next);
    }).catch((failure) => {
      if (!controller.signal.aborted) {
        if (isVersionConflict(failure)) {
          dataRef.current = null;
          setData(null);
        }
        setError(failure);
      }
    });
    return () => {
      controller.abort();
      if (controllerRef.current === controller) controllerRef.current = null;
    };
  }, [view, reload]);
  useEffect(() => () => { generationRef.current += 1; }, []);

  function handleFailure(failure, generation = generationRef.current) {
    if (generation !== generationRef.current) return;
    setError(failure);
    if (isVersionConflict(failure)) {
      generationRef.current += 1;
      controllerRef.current?.abort();
      dataRef.current = null;
      setData(null);
    }
  }

  function updateSnapshotFromPage(entity, rows, more) {
    const next = appendSnapshotPage(dataRef.current, entity, rows, more);
    if (!next) return;
    dataRef.current = next;
    setData(next);
  }

  async function observeRowsResponse(info, response) {
    const current = dataRef.current;
    const params = info.url.searchParams;
    const expected = params.get('expected_version');
    const matches = current && (expected === null
      ? current.version === null || current.version === undefined
      : String(current.version) === expected);
    if (response.status === 409) {
      if (!current || !matches) return response;
      const body = await response.clone().json().catch(() => ({}));
      const failure = Object.assign(new Error(body.error?.message ?? `Request failed (${response.status})`), {
        status: response.status, code: body.error?.code,
      });
      if (params.get('$filter')) handlersRef.current.onSlice?.(null);
      handlersRef.current.onFailure?.(failure);
      return response;
    }
    if (!response.ok || !current || !matches) return response;
    const bodyText = await response.clone().text();
    let body;
    try {
      body = JSON.parse(bodyText);
    } catch {
      return response;
    }
    const value = Array.isArray(body?.value) ? body.value : [];
    if (current.version !== null && current.version !== undefined
      && value.some((row) => row.version !== current.version)) {
      const failure = Object.assign(
        new Error(`The service returned ${info.entity} rows from different or unknown versions.`),
        { code: 'VersionChanged' },
      );
      if (params.get('$filter')) handlersRef.current.onSlice?.(null);
      handlersRef.current.onFailure?.(failure);
      return new Response(JSON.stringify({ error: { code: 'VersionChanged', message: failure.message } }), {
        status: 409, headers: { 'Content-Type': 'application/json' },
      });
    }
    cacheRef.current.set(rowsCacheKey(info.url), {
      body: bodyText,
      status: response.status,
      headers: { 'Content-Type': response.headers.get('content-type') ?? 'application/json' },
    });
    const order = info.entity === 'Coverage' ? COVERAGE_ORDER_CLAUSE : dataRef.current?.groupOrder;
    const skip = Number(params.get('$skip') ?? 0);
    const top = Number(params.get('$top') ?? 0);
    if ((params.get('$orderby') ?? '') === order && !params.get('$filter')
      && Number.isInteger(skip) && skip > 0 && Number.isInteger(top) && top > 0) {
      handlersRef.current.onPage?.(info.entity, value, value.length === top);
    }
    return response;
  }

  handlersRef.current = {
    onFailure: handleFailure,
    onSlice: setSlice,
    onPage: updateSnapshotFromPage,
  };

  // ReportRows fetches its own scoped query. This page's snapshot tables must
  // keep one version, no duplicated bootstrap read, and conflict withholding:
  // the bridge serves the already-loaded snapshot page, caches identical reads,
  // validates row versions and reports conflicts/paging back to the page.
  useLayoutEffect(() => {
    const originalFetch = globalThis.fetch;
    const wrapped = async (input, init) => {
      const rawUrl = typeof input === 'string' ? input : input?.url ?? '';
      const info = rowsQueryInfo(rawUrl);
      if (!info) return originalFetch(input, init);
      if (init?.signal?.aborted) throw new DOMException('The operation was aborted.', 'AbortError');
      const cached = cacheRef.current.get(rowsCacheKey(info.url));
      if (cached) {
        return new Response(cached.body, { status: cached.status, headers: cached.headers });
      }
      const synthetic = snapshotRowsResponse(info, dataRef.current);
      if (synthetic) return synthetic;
      const response = await originalFetch(input, init);
      if (init?.signal?.aborted) return response;
      try {
        return await observeRowsResponse(info, response);
      } catch (failure) {
        if (failure?.name === 'AbortError') throw failure;
        return response;
      }
    };
    globalThis.fetch = wrapped;
    return () => {
      if (globalThis.fetch === wrapped) globalThis.fetch = originalFetch;
    };
  }, []);

  function applySlice(partial) {
    if (snapshot?.version === null || snapshot?.version === undefined) return;
    const next = {};
    for (const key of SLICE_FIELD_KEYS) {
      if (typeof partial?.[key] === 'string' && partial[key] !== '') next[key] = partial[key];
    }
    if (!Object.keys(next).length) return;
    setSlice({ ...next, version: snapshot.version, companies: view.companies, label: partial.label ?? makeSliceLabel(next) });
    setTab('rows');
  }

  function applyGroupFilter(field, value) {
    if (snapshot?.version === null || snapshot?.version === undefined) return;
    const base = effectiveSlice ?? {};
    const next = {};
    for (const key of SLICE_FIELD_KEYS) {
      const candidate = key === field ? value : base[key];
      if (typeof candidate === 'string' && candidate !== '') next[key] = candidate;
    }
    if (!Object.keys(next).length) {
      setSlice(null);
      return;
    }
    setSlice({ ...next, version: snapshot.version, companies: view.companies, label: makeSliceLabel(next) });
    setTab('rows');
  }

  function onSliceChange(next) {
    setSlice(next);
  }

  function refreshReport() {
    generationRef.current += 1;
    setSlice(null);
    setReload((value) => value + 1);
    setRateChanged(false);
    setEurReload((value) => value + 1);
  }

  // In Group EUR the filters stay; the rows behind their options are read again with the figures.
  function refreshEur() {
    generationRef.current += 1;
    setReload((value) => value + 1);
    setRateChanged(false);
    setEurReload((value) => value + 1);
  }

  // The administrator chose another rate type: the figures are read again at it.
  function rateTypeChanged() {
    setRateChanged(true);
    setEurReload((value) => value + 1);
  }

  const companies = view.companies === 'all' ? 'All accessible companies' : view.companies.split(',').join(', ');
  const dashboardDates = view.from && view.to ? `${datedText(view.from)} to ${datedText(view.to)}` : 'none selected';
  const coverageRows = snapshot?.coverage ?? [];
  const groupRows = snapshot?.groups ?? [];
  const coverageCompanies = uniqueValues(coverageRows.map((row) => row.company_code));
  const selectedCompanies = view.companies === 'all'
    ? null
    : uniqueValues(view.companies.split(',').map((code) => code.trim()).filter(Boolean));
  const businessDates = uniqueValues(coverageRows.map((row) => row.business_date));
  const asOfText = businessDates.length === 0
    ? undefined
    : datedText(businessDates.length === 1 ? businessDates[0] : `${businessDates.length} dates (${businessDates.join(', ')})`);
  const versionChanged = isVersionConflict(error);
  const unpublished = error?.code === 'SourceNotPublished';
  const snapshotState = error
    ? (versionChanged ? 'version-changed' : unpublished ? 'unpublished' : 'error')
    : !snapshot ? 'loading' : snapshot.version === null ? 'no-activity' : 'ready';
  const companyOptions = withCurrent(uniqueValues([
    ...groupRows.map((row) => row.company_code),
    ...coverageRows.map((row) => row.company_code),
  ]), effectiveSlice?.company_code);
  const currencyOptions = withCurrent(uniqueValues(groupRows.map((row) => row.currency)), effectiveSlice?.currency);
  const categoryOptions = withCurrent(uniqueValues([
    ...groupRows.map((row) => row.category),
    ...coverageRows.flatMap((row) => listed(row.categories)),
  ]), effectiveSlice?.category);
  const bucketOptions = withCurrent(uniqueValues(groupRows.map((row) => row.bucket)), effectiveSlice?.bucket);
  const coverageItems = [];
  if (snapshot) {
    for (const row of coverageRows) {
      coverageItems.push({
        code: row.company_code,
        state: 'ready',
        stateLabel: 'Published snapshot',
        detail: `As of ${datedText(row.business_date ?? 'not returned')} · ${row.time_zone ?? 'time zone not returned'} · look-back ${row.max_lookback_days ?? 'not returned'} days · ${row.included_lines ?? 'not returned'} included lines · metric ${row.metric_revision ?? 'not returned'}${row.lines_truncated ? ' · line list truncated' : ''}${row.lines_outside_window ? ` · ${row.lines_outside_window} outside-window lines` : ''}; categories ${listText(row.categories)}, states ${listText(row.included_states)}.`,
      });
    }
    if (selectedCompanies && !snapshot.coverageMore) {
      const seen = new Set(coverageRows.map((row) => row.company_code));
      for (const code of selectedCompanies) {
        if (!seen.has(code)) {
          coverageItems.push({
            code,
            state: 'missing',
            stateLabel: 'No coverage row returned',
            detail: 'No coverage row was returned for this company in the selected scope; absence does not establish zero.',
          });
        }
      }
    }
  } else if (!error && selectedCompanies) {
    for (const code of selectedCompanies) {
      coverageItems.push({ code, state: 'loading', stateLabel: 'Loading', detail: 'Waiting for the snapshot coverage read.' });
    }
  }
  const coverageInfo = {
    reporting: coverageCompanies.length,
    ...(selectedCompanies ? { total: selectedCompanies.length } : {}),
    note: `${snapshot && snapshot.version !== null ? `Snapshot version ${snapshot.version}. ` : ''}Coverage is per company as returned by the service; business_date, time_zone and max_lookback_days are shown as published and are never replaced by the host clock. Dashboard dates are not applied.${snapshot?.coverageMore ? ' Coverage rows continue beyond the first page.' : ''}${selectedCompanies ? '' : ' All accessible companies are selected; the total authorised company count is not returned, so only reporting companies are listed.'}`,
    items: coverageItems,
  };
  const filtersDisabled = !snapshot || snapshot.version === null || snapshot.version === undefined;
  const filterBar = (
    <div className="commitment-ageing-filters" role="group" aria-label="Commitment Ageing filters">
      <label className="commitment-ageing-filter">
        <span>Company</span>
        <select aria-label="Company" value={effectiveSlice?.company_code ?? ''} disabled={filtersDisabled}
          onChange={(event) => applyGroupFilter('company_code', event.target.value)}>
          <option value="">All selected</option>
          {companyOptions.map((code) => <option key={code} value={code}>{code}</option>)}
        </select>
      </label>
      {!groupEur && <label className="commitment-ageing-filter">
        <span>Currency</span>
        <select aria-label="Currency" value={effectiveSlice?.currency ?? ''} disabled={filtersDisabled}
          onChange={(event) => applyGroupFilter('currency', event.target.value)}>
          <option value="">All currencies</option>
          {currencyOptions.map((code) => <option key={code} value={code}>{code}</option>)}
        </select>
      </label>}
      <label className="commitment-ageing-filter">
        <span>Category</span>
        <select aria-label="Category" value={effectiveSlice?.category ?? ''} disabled={filtersDisabled}
          onChange={(event) => applyGroupFilter('category', event.target.value)}>
          <option value="">All categories</option>
          {categoryOptions.map((code) => <option key={code} value={code}>{code}</option>)}
        </select>
      </label>
      <label className="commitment-ageing-filter">
        <span>Age bucket</span>
        <select aria-label="Age bucket" value={effectiveSlice?.bucket ?? ''} disabled={filtersDisabled}
          onChange={(event) => applyGroupFilter('bucket', event.target.value)}>
          <option value="">All buckets</option>
          {bucketOptions.map((code) => <option key={code} value={code}>{code}</option>)}
        </select>
      </label>
      {effectiveSlice && <span className="commitment-ageing-slice-note">Age-bucket rows are filtered on the server; snapshot coverage is unchanged. Options come from the loaded snapshot rows.</span>}
    </div>
  );
  const failurePanel = error
    ? panelStateForFailure(error, {
      subject: 'Commitment Ageing',
      versionMessage: 'The snapshot version changed while this report was loading, paging, or exporting. Previous values and export actions are withheld.',
      fallback: `Commitment Ageing could not be loaded or exported: ${noStop(error.message)}.`,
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
  const loadingPanel = !snapshot && !error ? <ReportStatePanel state="loading" skeleton="table" /> : null;
  const scopeBar = (
    <section className="commitment-ageing-intro" aria-label="Applied scope">
      <p className="commitment-ageing-synthetic">{originText(origin, 'Synthetic calculation · not reconciled or certified to SAP', 'Not reconciled or certified to SAP')}</p>
      <p>The global dashboard date range ({dashboardDates}) does not filter this age snapshot.</p>
      <p>Applied company scope: <strong>{companies}</strong></p>
      <p>Group EUR is converted by the server and has its own view; nothing is converted or combined in the browser.</p>
      <EurSwitch value="company" available={Boolean(eurSummary.data)}
        reason={eurSummary.loading ? 'Checking whether EUR is available'
          // A EUR refusal gives its own reason; any other "not published" means there is nothing to show in EUR.
          : eurReason(!eurRefused(eurSummary.error) && isUnpublishedFailure(eurSummary.error) ? EUR_NOTHING_PUBLISHED : eurSummary.error)}
        onChange={(next) => onGroupEurChange?.(next === 'eur')} />
      {snapshot && <p className="commitment-ageing-version">{snapshot.version === null ? 'No row version was returned for this empty scope; values and exports requiring a snapshot version are unavailable.' : `Data version ${snapshot.version}`}</p>}
    </section>
  );
  const overview = (
    <>
      {status}
      {loadingPanel}
      {snapshot && <>
        <section className="commitment-ageing-section" aria-labelledby="commitment-ageing-coverage-heading">
          <div className="commitment-ageing-section-heading"><h2 id="commitment-ageing-coverage-heading">Snapshot coverage</h2></div>
          <p className="commitment-ageing-table-hint">Showing the first {PREVIEW_ROWS} loaded coverage rows; the Rows tab shows every loaded coverage row.</p>
          <CoverageRows key="overview-coverage" view={view} version={snapshot.version} paged={false} onRefresh={refreshReport} />
        </section>
        <section className="commitment-ageing-section" aria-labelledby="commitment-ageing-groups-heading">
          <div className="commitment-ageing-section-heading"><h2 id="commitment-ageing-groups-heading">Open commitment by age bucket</h2></div>
          <p className="commitment-ageing-table-hint">Showing the first {PREVIEW_ROWS} loaded groups; the Rows tab shows every loaded group.</p>
          <p className="commitment-ageing-table-hint">Amounts and line counts remain separate by company, basis, currency, category, and bucket.</p>
          <GroupsRows key="overview-groups" view={view} version={snapshot.version} slice={null} paged={false} onRefresh={refreshReport} />
          <button className="commitment-ageing-more" type="button" onClick={() => setTab('rows')}>View full rows table</button>
        </section>
      </>}
    </>
  );
  const rowsPanel = (
    <>
      {status}
      {loadingPanel}
      {snapshot && <>
        <section className="commitment-ageing-section" aria-labelledby="commitment-ageing-coverage-heading">
          <div className="commitment-ageing-section-heading"><h2 id="commitment-ageing-coverage-heading">Snapshot coverage</h2></div>
          <CoverageRows key="rows-coverage" view={view} version={snapshot.version} paged onRefresh={refreshReport} />
        </section>
        <section className="commitment-ageing-section" aria-labelledby="commitment-ageing-groups-heading">
          <div className="commitment-ageing-section-heading"><h2 id="commitment-ageing-groups-heading">Open commitment by age bucket</h2></div>
          <p className="commitment-ageing-table-hint">Amounts and line counts remain separate by company, basis, currency, category, and bucket.</p>
          <GroupsRows key="rows-groups" view={view} version={snapshot.version} slice={effectiveSlice} paged onRefresh={refreshReport} />
        </section>
      </>}
    </>
  );
  const exportsPanel = (
    <>
      {status}
      {loadingPanel}
      {snapshot?.version !== null && snapshot?.version !== undefined && <>
        <p className="commitment-ageing-table-hint">Exports cover the full snapshot scope above. Rows filters, sort and slice do not change the export. {EXPORT_LIMIT_TEXT}</p>
        <Exports companies={view.companies} version={snapshot.version} generationRef={generationRef} onError={handleFailure} />
      </>}
      {snapshot && snapshot.version === null && <p role="status" className="commitment-ageing-status">Exports are unavailable without a snapshot version for this scope.</p>}
    </>
  );

  const snapshotReady = snapshot && snapshot.version !== null && snapshot.version !== undefined;
  const chartNode = snapshotReady ? (
    <AgeBucketChart rows={snapshot.groups} more={snapshot.groupsMore} version={snapshot.version} currency={view.currency}
      referenceDates={businessDates} basisValue={effectiveSlice?.basis ?? ''}
      onSlice={(partial) => applySlice(partial)} />
  ) : null;
  const figureNode = snapshotReady ? (
    <figure className="commitment-ageing-figure" aria-label="Commitment Ageing figure">
      <p className="eyebrow">Snapshot in scope</p>
      <p className="commitment-ageing-figure-value">{snapshot.groups.length} group rows loaded</p>
      <p>Signed open commitment by whole-day age bucket. Amounts and line counts stay separate by company, basis, currency, category and bucket; no total is added across currencies or bases.</p>
      <dl className="commitment-ageing-figure-facts">
        <div><dt>Snapshot version</dt><dd>{snapshot.version}</dd></div>
        <div><dt>Business date</dt><dd>{businessDates.length ? datedText(businessDates.join(', ')) : 'Not returned'}</dd></div>
        <div><dt>Coverage rows</dt><dd>{snapshot.coverage.length} loaded{snapshot.coverageMore ? ' (more may exist)' : ''}</dd></div>
        <div><dt>Age buckets</dt><dd>{uniqueValues(snapshot.groups.map((row) => row.bucket)).join(', ') || 'None loaded'}</dd></div>
      </dl>
    </figure>
  ) : null;
  const resultCountNode = (
    <span className="muted">
      {snapshot
        ? `Snapshot loaded rows: ${snapshot.groups.length} age-bucket groups · ${snapshot.coverage.length} coverage rows${effectiveSlice ? ' · age-bucket rows filtered on the Rows tab' : ''}`
        : error ? 'No rows loaded for this selection.' : 'Loading Commitment Ageing snapshot…'}
    </span>
  );
  const exportActionNode = snapshotReady ? (
    <details className="report-frame-export-menu commitment-ageing-export-menu">
      <summary className="btn primary sm">Export</summary>
      <div className="commitment-ageing-export-menu-body panel">
        <p className="commitment-ageing-table-hint">Exports cover the full snapshot scope and are pinned to snapshot version {snapshot.version}. Rows filters, sort and slice do not change the export. {EXPORT_LIMIT_TEXT}</p>
        <Exports companies={view.companies} version={snapshot.version} generationRef={generationRef} onError={handleFailure} />
      </div>
    </details>
  ) : null;

  const explore = [
    { key: 'open-commitment', label: 'Open Commitment', description: 'What value is still outstanding?', href: '#/report/open-commitment' },
    { key: 'po-overview', label: 'PO Overview', description: 'Where are orders getting stuck?', href: '#/report/po-overview' },
  ];

  if (groupEur) {
    // Basis and currency belong to company and document currency; the other filters still apply.
    const { company_code, category, bucket } = effectiveSlice ?? {};
    return (
      <CommitmentAgeingEur
        companies={eurCompanies}
        exportCompanies={view.companies}
        summary={eurSummary}
        reload={eurReload}
        stale={eurChangedAt === eurAsked}
        onReload={refreshEur}
        onVersionChanged={() => setEurChangedAt(eurAsked)}
        rateChanged={rateChanged}
        onRateChanged={rateTypeChanged}
        category={category}
        bucket={bucket}
        preferences={preferences}
        onGroupEurChange={onGroupEurChange}
        onRows={() => setTab('rows')}
        frame={{
          ariaLabel: 'Commitment Ageing report', reportTitle: 'Commitment Ageing',
          backLabel: 'Back to Procurement', backHref: '#/area/procurement', pinned,
          onTogglePin: () => setPinned((current) => {
            const next = togglePinned('commitment-ageing');
            return next === null ? !current : next;
          }),
          availableFilters: ['company_code', 'category', 'bucket'], dateSemantics: 'as-of', from: view.from, to: view.to,
          companyLabel: companies, onOpenCompanyPicker: openScopePicker,
          periodControl: <span className="tag report-frame-period">As-of snapshot · dashboard dates not applied</span>,
          question: 'Which commitments have been open the longest?', tab, onTabChange: setTab,
          slice: effectiveSlice, onSliceChange,
          sliceLabel: makeSliceLabel({ company_code, category, bucket }),
          filterBar, explore,
        }}
      />
    );
  }

  return <div className="commitment-ageing">
    <style>{styles}{eurPartStyles}</style>
    <ReportFrame
      ariaLabel="Commitment Ageing report"
      reportTitle="Commitment Ageing"
      backLabel="Back to Procurement"
      backHref="#/area/procurement"
      pinned={pinned}
      onTogglePin={() => setPinned((current) => {
        const next = togglePinned('commitment-ageing');
        return next === null ? !current : next;
      })}
      definition={COMMITMENT_AGEING_NOTES.definition}
      definitionDetails={[
        { label: 'Currency basis', text: 'Document and company local currency stay separate by company, basis, currency and category. Group EUR is converted by the server and has its own view; amounts are never converted or combined in the browser.' },
        { label: 'Snapshot', text: 'Coverage returns business_date, time_zone and max_lookback_days; Groups hold open_commitment and lines by whole-day age bucket. The Lines entity exists but is not exposed on this page.' },
      ]}
      availableFilters={['company_code', 'basis', 'currency', 'category', 'bucket']}
      calculation={calculationLines(COMMITMENT_AGEING_NOTES)}
      dateSemantics="as-of"
      asOf={asOfText}
      from={view.from}
      to={view.to}
      serviceState={snapshotState}
      dataVersion={snapshot?.version ?? undefined}
      serviceMessage={snapshot && snapshot.version === null ? 'No row version was returned for this scope; version-pinned rows and exports are unavailable.' : undefined}
      companyLabel={companies}
      onOpenCompanyPicker={openScopePicker}
      periodControl={<>
        <span className="tag report-frame-period">As-of snapshot · dashboard dates not applied</span>
        <span className="commitment-ageing-header-basis">
          <ReportSegmented ariaLabel="Currency basis" className="commitment-ageing-basis-segmented"
            options={[
              { value: '', label: 'All bases' },
              { value: 'LOCAL', label: 'Company' },
              { value: 'DOCUMENT', label: 'Document' },
            ]}
            value={effectiveSlice?.basis ?? ''}
            onChange={(value) => applyGroupFilter('basis', value)} />
        </span>
      </>}
      question="Which commitments have been open the longest?"
      explanation="Open commitment is aged by whole UTC calendar days from the PO document date to the workspace business date, in whole-day buckets. Coverage and Groups publish as one snapshot version; a chart bar or filter re-queries Groups on the server while snapshot coverage stays unchanged. Only lines with an amount still open are counted, so the line count can be lower than in Open Commitment."
      coverage={coverageInfo}
      scopeBar={scopeBar}
      headline={(
        <span className="txt">
          <span className="cap">Open commitment by age bucket</span>
          <span className="big">—</span>
          <span className="cap">Amounts stay separate by company, basis, currency, category and bucket; no combined total is calculated.</span>
        </span>
      )}
      tab={tab}
      onTabChange={setTab}
      slice={effectiveSlice}
      onSliceChange={onSliceChange}
      sliceLabel={effectiveSlice?.label}
      filterBar={filterBar}
      chart={chartNode}
      figure={figureNode}
      resultCount={resultCountNode}
      exportAction={exportActionNode}
      explore={explore}
      overview={overview}
      rows={rowsPanel}
      exports={exportsPanel}
      footNote={snapshot && snapshot.version !== null
        ? <>Source: published commitment ageing · Coverage: snapshot coverage by company, as of the returned business date · Version {snapshot.version} · Read only · subject to reconciliation</>
        : 'Source: published commitment ageing · Coverage: snapshot coverage by company, as of the returned business date · Read only · subject to reconciliation'}
    />
  </div>;
}

export default { id: 'commitment-ageing', title: 'Commitment Ageing', order: 50, area: 'procurement', kind: 'report', Page };
