import { ReportFrame } from '../../report-frame.jsx';
import { UnpublishedStatus } from '../../report-status.jsx';
// Procurement's front door inside ReportFrame. It leads with the answer
// (ordered value and remaining PO value), then PO counts, receipt activity and
// lifecycle. Four datasets are read on this page and each keeps its own
// version, loading state and error state: PO counts, Open Commitment (with Age
// of open POs as its breakdown), and lifecycle. No card implies a shared
// snapshot with another service, and no browser code sums, nets or converts
// money. Ordered value and receipt activity link to their existing reports;
// this page adds no server call and no route.
//
// Overview leads with the answer and the plain-English sections. Rows shows the
// same tables in full. Exports holds every service's export buttons on the
// Exports tab only, each pinned to the version its card shows.
//
// Slice drill-down: activating a company in the PO counts chart sets a slice
// of company_code, a field on every service's rows, so every service
// re-queries the server with a $filter. Clearing the slice restores the
// unfiltered reads. Exports always cover the full company scope.
import { useEffect, useRef, useState } from 'react';
import { request, text } from '../../api.js';
import styles from './styles.js';

const PAGE_SIZE = 200;
const CHART_PREVIEW_SIZE = 8;
const KEYS = ['counts', 'commitment', 'ageing', 'lifecycle'];
const EMPTY = { loading: true, loadingMore: null, data: null, error: null };
const LISTS = {
  counts: { service: 'odata/v4/po-counts/', entity: 'Companies', export: 'exportCompanies', file: 'po-counts',
    fields: 'version,company_code,date_from,date_to,po_headers,po_lines', order: 'company_code' },
  commitment: { service: 'odata/v4/open-commitment/', entity: 'Groups', export: 'exportGroups', file: 'open-commitment',
    fields: 'version,company_code,category,basis,currency,open_commitment,line_count', order: 'company_code,basis,currency,category' },
  lifecycle: { service: 'odata/v4/lifecycle/', entity: 'Statuses', export: 'exportStatuses', file: 'lifecycle-statuses',
    fields: 'version,company_code,group_kind,category,dimension,status,currency,line_count,document_net',
    order: 'company_code,group_kind,category,dimension,status,currency' },
};
const AGEING = {
  service: 'odata/v4/commitment-ageing/',
  Coverage: { fields: 'version,company_code,business_date,time_zone,metric_revision,max_lookback_days,categories,included_states,included_lines,lines_outside_window,lines_truncated', order: 'company_code' },
  Groups: { fields: 'version,company_code,basis,currency,category,bucket,open_commitment,lines', order: 'company_code,basis,currency,category,bucket' },
};
const INITIAL = () => Object.fromEntries(KEYS.map((key) => [key, { ...EMPTY }]));

// Plain-English definitions reused from the Reports library where they exist.
const DEFINITIONS = {
  openCommitment: 'The remaining obligation on each purchase order line after received and invoiced progress, with returns negative and currencies kept separate.',
  commitmentAgeing: 'Open commitment aged by whole days since the purchase order document date, grouped by bucket with document and local currencies kept separate.',
  poCounts: 'Distinct purchase orders and their eligible lines by company, plus distinct ordered purchase orders by supplier and currency, kept separate.',
  received: 'Goods receipt events valued at the current purchase order price, with document and local currency amounts kept separate.',
  committed: 'The signed value of purchase order and scheduling agreement lines for the selected purchase order dates, with returns reducing the total and currencies kept separate.',
};

// Valuation, exclusions and the date rule for each section's disclosure.
const CALC = {
  ordered: [
    'Valuation: signed purchase order and scheduling agreement line values, grouped by document or company local currency, company, currency and category. Returns reduce the value and currencies are never added together.',
    'Exclusions: contracts, requests for quotation and held lines stay out. Deleted lines contribute only the consumed value already recorded, or zero when none exists.',
    'Date rule: inclusive PO document dates from the dashboard date range, applied on the Committed report.',
  ],
  commitment: [
    'Valuation: remaining obligation per PO line in document or local currency, grouped by company, category, basis and currency. Delivery-complete lines use received less invoiced; otherwise net value less invoiced. Each line is floored at zero, then returns are negated. Currencies are never added together.',
    'Exclusions: deleted lines, lines with a final invoice and lines where no invoice is expected contribute zero; lines outside the included states are skipped.',
    'Date rule: a date-free snapshot. The dashboard date range and any posting-date filter do not apply, and the service returns no as-of date. Shows the latest published version.',
  ],
  ageing: [
    'Valuation: exact signed open commitment per PO line by age bucket, using the same per-line rule as remaining PO value (floor at zero, then returns negative). Document and local currency bases stay separate and currencies are never added together.',
    'Exclusions: closed, deleted and final-invoice lines contribute zero. Lines older than the look-back window or future-dated are counted separately, never dropped.',
    'Date rule: age is whole calendar days from the PO document date, not the promised delivery date, to the workspace business date. The dashboard date range and any posting-date filter do not apply.',
  ],
  counts: [
    'Valuation: counts only, no money. Distinct eligible PO documents and eligible PO lines are counted separately and are not added together.',
    'Exclusions: lines follow the configured Committed categories and included states; deleted lines remain eligible. Headers are distinct documents in the eligible line population, not stand-alone purchase order header rows.',
    'Date rule: the service coverage dates for each company are shown in the table. The dashboard date range and any posting-date filter do not apply.',
  ],
  receipt: [
    'Valuation: each included goods receipt event is valued at the current PO price and converted with the PO rate; credits subtract. Document and local currency amounts stay separate.',
    'Exclusions: receipt events are limited to the configured PO categories (default purchase orders) and goods receipts on lines the PO ledger does not exclude as unknown category. Negative net and history currency on the PO line do not drop a receipt. Receipts that cannot be valued (blank PO currency, no usable PO rate, or a history currency mismatch) are listed rather than counted.',
    'Date rule: posting date, using the dashboard date range on the Received report. This page itself does not load receipt rows.',
  ],
  lifecycle: [
    'Valuation: delivery and invoice statuses are per PO line; payment status is per invoice document and origin. Amounts stay in returned document currency and are never added across companies or currencies.',
    'Exclusions: the delivery, invoice and payment dimensions are independent and never collapsed into one sequence. Deleted lines remain as their cancelled status; credit entries follow their own rules.',
    'Date rule: this page applies no date filter and the posting-date range does not apply. Shows the latest published version; the service returns no as-of date.',
  ],
};

async function fetchRows(url, signal) {
  const response = await fetch(url, { signal });
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    throw Object.assign(new Error(body.error?.message ?? `Request failed (${response.status})`), {
      status: response.status, code: body.error?.code,
    });
  }
  const { value } = await response.json();
  if (!Array.isArray(value)) throw new Error('The service returned an invalid list response.');
  return value;
}

function listUrl(source, companies, skip, version, slice) {
  const expected = version === null ? '' : `&expected_version=${version}`;
  const filter = slice?.company_code
    ? `&$filter=${encodeURIComponent(`company_code eq '${String(slice.company_code).replaceAll("'", "''")}'`)}`
    : '';
  return `${source.service}${source.entity}?companies=${encodeURIComponent(companies)}${expected}`
    + `&$select=${source.fields}&$orderby=${source.order}&$top=${PAGE_SIZE}&$skip=${skip}${filter}`;
}

async function readList(key, companies, skip, version, signal, entity, slice = null) {
  const source = key === 'ageing' ? { service: AGEING.service, entity, ...AGEING[entity] } : LISTS[key];
  const rows = await fetchRows(listUrl(source, companies, skip, version, slice), signal);
  const foundVersion = version ?? rows[0]?.version ?? null;
  if ((rows.length && foundVersion === null) || rows.some((row) => row.version !== foundVersion)) {
    throw Object.assign(new Error(`${source.entity} rows did not come from one known version.`), { code: 'VersionChanged' });
  }
  return { rows, version: foundVersion, more: rows.length === PAGE_SIZE && foundVersion !== null };
}

async function readAgeing(companies, signal, slice = null) {
  let coverage = await readList('ageing', companies, 0, null, signal, 'Coverage', slice);
  let version = coverage.version;
  let groups;
  if (version !== null) groups = await readList('ageing', companies, 0, version, signal, 'Groups', slice);
  else {
    groups = await readList('ageing', companies, 0, null, signal, 'Groups', slice);
    version = groups.version;
    if (version !== null) coverage = await readList('ageing', companies, 0, version, signal, 'Coverage', slice);
  }
  if ((coverage.version !== null && coverage.version !== version) || (groups.version !== null && groups.version !== version)) {
    throw Object.assign(new Error('Commitment Ageing coverage and groups did not share one version.'), { code: 'VersionChanged' });
  }
  return { version, coverage, groups };
}

function isConflict(error) { return error?.status === 409 || error?.code === 'VersionChanged'; }
function valueText(value) {
  if (value === null) return 'Not available';
  if (value === undefined) return 'Not returned';
  return typeof value === 'object' ? JSON.stringify(value) : String(value);
}

function firstPage(rows, singular, plural) {
  return rows.length ? `${rows.length} ${rows.length === 1 ? singular : plural} currently loaded; not a total.`
    : 'No rows currently loaded; absence does not establish zero.';
}

function scrollTable(event) {
  if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
  event.preventDefault();
  event.currentTarget.scrollLeft += (event.key === 'ArrowRight' ? 1 : -1) * Math.round(event.currentTarget.clientWidth * 0.8);
}

function Table({ label, rows, columns, rowKey }) {
  if (!rows.length) return <p role="status" className="po-overview-status">No rows were returned. Publication status and measures are unknown; an empty result does not mean zero.</p>;
  return <div className="po-overview-table-wrap" role="region" aria-label={label} tabIndex="0" onKeyDown={scrollTable}>
    <table className="po-overview-table"><caption className="visually-hidden">Exact returned {label.toLowerCase()}</caption>
      <thead><tr>{columns.map(([key, title]) => <th scope="col" key={key}>{title}</th>)}</tr></thead>
      <tbody>{rows.map((row) => <tr key={rowKey(row)}>{columns.map(([key, , format]) =>
        <td key={key} className={key === 'open_commitment' || key === 'document_net' || key === 'po_headers' || key === 'po_lines' || key === 'line_count' || key === 'lines' || key === 'included_lines' || key === 'lines_outside_window' ? 'po-overview-number' : ''}>{format ? format(row) : valueText(row[key])}</td>)}</tr>)}</tbody>
    </table>
  </div>;
}

function countInteger(value) {
  if (typeof value === 'number') return Number.isSafeInteger(value) && value >= 0 ? BigInt(value) : null;
  if (typeof value === 'string' && /^\d+$/.test(value)) return BigInt(value);
  return null;
}

function countBarStyle(value, max) {
  const count = countInteger(value);
  if (count === null || max === 0n || count === 0n) return { width: '0%', minWidth: '0px' };
  const width = Number((count * 100000000000000n) / max) / 1000000000000;
  return { width: `${width}%`, minWidth: '1px' };
}

function CountBars({ rows, version, more, companies, onSlice, sliceCompany }) {
  const chartRows = rows.slice(0, CHART_PREVIEW_SIZE);
  const measures = [
    { key: 'po_headers', label: 'Distinct eligible PO documents', singular: 'document', plural: 'documents' },
    { key: 'po_lines', label: 'Eligible PO lines', singular: 'line', plural: 'lines' },
  ];
  return <figure className="po-count-chart" aria-labelledby="po-count-chart-title">
    <figcaption id="po-count-chart-title"><strong>PO Counts company comparison</strong>
      <span>Applied company scope: {companies} · {version === null ? 'service version unknown' : `service version ${version}`}</span>
    </figcaption>
    <p className="po-overview-hint">Chart preview shows the first {chartRows.length} of {rows.length} company rows currently loaded in service order; the exact table below lists every loaded row. {more
      ? `A full ${PAGE_SIZE}-row page was returned; whether another page exists is unknown until requested.`
      : 'The service has not indicated another page; values remain limited to rows returned.'} PO documents and PO lines are separate counts, not additive. Dashboard dates are not applied; service coverage dates remain in the exact table.</p>
    <p className="po-overview-hint">Each measure uses its own relative scale. A 1px minimum mark distinguishes positive counts from zero; exact values are shown beside the bars and in the table.</p>
    {onSlice && <p className="po-overview-hint">Activate a company to filter every service on the server by that company on the Rows tab.</p>}
    {rows.length ? <div className="po-count-chart-grid">{measures.map(({ key, label, singular, plural }) => {
      const known = chartRows.map((row) => countInteger(row[key])).filter((value) => value !== null);
      const max = known.reduce((highest, value) => value > highest ? value : highest, 0n);
      return <section className="po-count-chart-measure" aria-label={`${label} chart`} key={key}>
        <h3>{label}</h3>
        <ol>{chartRows.map((row) => {
          const shown = row[key] === null || row[key] === undefined ? valueText(row[key]) : `${valueText(row[key])} ${valueText(row[key]) === '1' ? singular : plural}`;
          const company = <span className="po-count-chart-company">{row.company_code}{' '}</span>;
          const value = <span className="po-count-chart-value">{shown}</span>;
          const ariaLabel = `${row.company_code} ${shown}, ${label}, filter rows by company ${row.company_code}`;
          return <li key={row.company_code}>
            {onSlice ? (
              <button type="button" className="po-count-chart-slice" aria-label={ariaLabel} aria-pressed={sliceCompany === row.company_code} title={ariaLabel}
                onClick={() => onSlice(row.company_code)}>{company}{value}</button>
            ) : <>{company}{value}</>}
            <span className="po-count-chart-track" aria-hidden="true"><span style={countBarStyle(row[key], max)} /></span>
          </li>;
        })}</ol>
      </section>;
    })}</div> : <p role="status" className="po-overview-status">No company rows returned. Chart values remain unknown; absence does not establish zero.</p>}
  </figure>;
}

function ExportButtons({ name, keyName, companies, version, generationRef, onFailure }) {
  const source = keyName === 'ageing' ? AGEING : LISTS[keyName];
  const choices = keyName === 'ageing'
    ? ['Coverage', 'Groups'].map((entity) => ({ entity, label: entity, datasetLabel: `Commitment Ageing ${entity}` }))
    : [{ entity: source.entity, label: name, datasetLabel: name }];
  async function download(entity, format) {
    const started = generationRef.current[keyName];
    try {
      const functionName = keyName === 'ageing' ? `export${entity}` : source.export;
      const response = await request(`${source.service}${functionName}(companies=${text(companies)},format='${format}',expected_version=${version})`);
      if (generationRef.current[keyName] !== started) return;
      const blob = await response.blob();
      if (generationRef.current[keyName] !== started) return;
      const link = document.createElement('a');
      link.href = URL.createObjectURL(blob);
      link.download = `jod_po-overview-${keyName}-${entity.toLowerCase()}_v${version}.${format}`;
      link.click();
      URL.revokeObjectURL(link.href);
    } catch (error) { onFailure(keyName, error, started, 'export'); }
  }
  return <div className="po-overview-exports">
    {choices.map(({ entity, label, datasetLabel }) => <div className="po-overview-export-kind" role="group" aria-label={`Export ${datasetLabel}`} key={entity}>
      <span>{label}</span>{['csv', 'xlsx'].map((format) => <button type="button" key={format}
        aria-label={`Export ${datasetLabel} ${format === 'csv' ? 'CSV' : 'Excel'}`} onClick={() => download(entity, format)}>{format === 'csv' ? 'CSV' : 'Excel'}</button>)}
    </div>)}
  </div>;
}

function More({ name, disabled, loading, onClick }) {
  return <button className="po-overview-more" type="button" disabled={disabled} onClick={onClick}>{loading ? `Loading ${name.toLowerCase()}…` : `More ${name.toLowerCase()}`}</button>;
}

function HowCalculated({ lines }) {
  return <details className="po-overview-details po-overview-calc">
    <summary>How this is calculated</summary>
    <ul className="po-overview-calc-list">{lines.map((line) => <li key={line}>{line}</li>)}</ul>
  </details>;
}

function EmptyNote({ slice }) {
  return <p role="status" className="po-overview-empty">
    {slice
      ? 'No matching rows for the company filter. Clear the slice filter to see the full scope; the dashboard date range does not narrow these rows.'
      : 'No matching rows were returned for this scope. This can mean no publication exists for these companies or no eligible rows matched; it is not shown as zero. The dashboard date range does not narrow these rows; change the company scope to widen them.'}
  </p>;
}

function Card({ name, title, level = 2, note, asOf, calculation, state, retry, preview, rowCounts, slice, loadingName, children }) {
  const conflict = state.error && isConflict(state.error.error);
  const unpublished = state.error?.error?.code === 'SourceNotPublished';
  const Heading = level === 3 ? 'h3' : 'h2';
  const asOfText = typeof asOf === 'function' ? asOf(state) : asOf;
  const data = state.data && !state.loading ? state.data : null;
  return <section className="po-overview-card" aria-label={name}>
    <div className="po-overview-card-head">
      <Heading>{title ?? name}</Heading>
      {note && <p>{note}</p>}
      {asOfText && <p className="po-overview-asof">{asOfText}</p>}
    </div>
    {calculation && <HowCalculated lines={calculation} />}
    {state.loading && <p role="status" className="po-overview-status">Loading {loadingName ?? name.toLowerCase()}…</p>}
    {unpublished && state.error.kind === 'load' ? <UnpublishedStatus /> : state.error && <p role="alert" className="po-overview-error">
      {unpublished ? 'The publication is no longer available. Previous values and exports are withheld. '
        : conflict ? 'This service version changed. Its previous values and exports are withheld. '
          : state.error.kind === 'export' ? `Export failed: ${state.error.error.message}. Current rows remain displayed. `
          : `${name} could not be loaded: ${state.error.error.message}. `}
      <button type="button" onClick={retry}>{conflict || unpublished ? 'Refresh report' : 'Retry report'}</button>
    </p>}
    {data && <>
      {children(data)}
      {rowCounts && rowCounts(data) === 0 && <EmptyNote slice={slice} />}
      <p className="po-overview-version">{data.version === null
        ? 'No row version returned. Publication status, zero values, and version-pinned exports are unknown.'
        : `Service version ${data.version} · first page bounded to ${PAGE_SIZE} rows`}</p>
      <p className="po-overview-preview">{preview(data)}</p>
    </>}
  </section>;
}

function Export({ name, keyName, companies, version, generationRef, onFailure }) {
  return version !== null && <ExportButtons name={name} keyName={keyName} companies={companies}
    version={version} generationRef={generationRef} onFailure={onFailure} />;
}

function ageingAsOf(state) {
  if (state.loading) return 'As of: loading…';
  if (state.error || !state.data) return 'As of: —';
  const dates = [...new Set((state.data.coverage?.rows ?? []).map((row) => row.business_date).filter(Boolean))];
  if (!dates.length) return 'As of: no business date returned';
  return `As of ${dates.join(', ')} (workspace business date${dates.length > 1 ? 's' : ''})`;
}

function countsCoverage(state) {
  if (state.loading) return 'Service coverage: loading publication coverage dates…';
  if (state.error || !state.data) return 'Service coverage: — (no as-of date is returned)';
  const rows = state.data.rows ?? [];
  const ranges = [...new Set(rows
    .filter((row) => row.date_from || row.date_to)
    .map((row) => `${row.date_from ?? 'not returned'} to ${row.date_to ?? 'not returned'}`))];
  if (!ranges.length) return 'Service coverage: no coverage dates returned (no as-of date is returned)';
  const shown = ranges.slice(0, 3).join('; ');
  const extra = ranges.length > 3 ? `; plus ${ranges.length - 3} more coverage ranges in the table` : '';
  return `Service coverage: ${shown}${extra} (publication coverage dates, not an as-of date)`;
}

function FrontDoorHeadline({ states }) {
  const commitment = states.commitment;
  const rows = commitment.data?.rows ?? [];
  const conflict = commitment.error && isConflict(commitment.error.error);
  const unpublished = commitment.error?.error?.code === 'SourceNotPublished';
  return <div className="po-frontdoor-answer" aria-label="PO Overview answer">
    <div className="txt po-frontdoor-answer-item">
      <span className="cap">Ordered value (Committed)</span>
      <span className="po-frontdoor-answer-note">Ordered value is reported on the Committed report in the same scope, at its own version.</span>
      <a className="po-overview-link" href="#/report/committed">Open the Committed report</a>
    </div>
    <div className="txt po-frontdoor-answer-item">
      <span className="cap">Remaining PO value (Open Commitment)</span>
      {commitment.loading && <span className="cap">Loading open commitment…</span>}
      {!commitment.loading && commitment.error && <span className="cap">{unpublished
        ? 'Open commitment is not published for this scope.'
        : conflict ? 'Open commitment version changed; refresh to see remaining value.'
          : 'Open commitment could not be loaded; remaining value is unknown.'}</span>}
      {!commitment.loading && !commitment.error && commitment.data && rows.length === 0
        && <span className="cap">No matching rows returned; remaining value is unknown, not zero.</span>}
      {!commitment.loading && !commitment.error && commitment.data && rows.length > 0 && <>
        <ul className="po-frontdoor-values">
          {rows.slice(0, 4).map((row) => <li key={`${row.company_code}|${row.category}|${row.basis}|${row.currency}`}>
            <span className="big">{row.open_commitment} {row.currency}</span>
            <span className="cap">{row.company_code} · {row.category} · {row.basis} basis · {row.line_count} lines</span>
          </li>)}
        </ul>
        {rows.length > 4 && <span className="cap">Showing the first 4 of {rows.length} returned groups; exact values are in the Open Commitment table below.</span>}
        <span className="cap">As of: latest published snapshot (no as-of date is returned by the service). Amounts are never added across currencies or bases.</span>
      </>}
      <a className="po-overview-link" href="#/report/open-commitment">Open the Open Commitment report</a>
    </div>
  </div>;
}

function AppliedScope({ companies, dashboardDates, scopeText }) {
  return (
    <section className="po-overview-applied-scope panel" aria-label="Applied scope">
      <p className="po-overview-synthetic">Synthetic service outputs · source mappings unverified · not reconciled or certified to SAP.</p>
      <p>{scopeText} Selected dashboard dates: {dashboardDates}. Each service has its own independent version; versions are not compared as one shared snapshot.</p>
      <p>Applied company scope: <strong>{companies}</strong></p>
      <p>No dataset on this page is filtered by posting date. If a section has no matching rows, narrowing or widening the dashboard date range will not change it; change the company scope instead. On the linked Committed and Received reports, widen the date range there.</p>
      <p>Activate a company in the PO counts chart to filter every service on the server by that company. Exports cover the full company scope above.</p>
    </section>
  );
}

function Page({ view }) {
  const [states, setStates] = useState(INITIAL);
  const [reload, setReload] = useState(0);
  const [tab, setTab] = useState('overview');
  const [slice, setSlice] = useState(null);
  const controllers = useRef({});
  const generations = useRef(Object.fromEntries(KEYS.map((key) => [key, 0])));
  const companies = view.companies === 'all' ? 'All accessible companies' : view.companies.split(',').join(', ');
  const dashboardDates = view.from && view.to ? `${view.from} to ${view.to}` : 'none selected';
  const setOne = (key, change) => setStates((current) => ({ ...current, [key]: typeof change === 'function' ? change(current[key]) : { ...current[key], ...change } }));

  useEffect(() => {
    let active = true;
    Object.values(controllers.current).forEach((controller) => controller?.abort());
    const activeControllers = Object.fromEntries(KEYS.map((key) => {
      generations.current[key] += 1;
      return [key, new AbortController()];
    }));
    controllers.current = activeControllers;
    setStates(INITIAL());
    const load = async (key, task) => {
      const controller = activeControllers[key];
      try {
        const data = await task(controller.signal);
        if (active && !controller.signal.aborted) setOne(key, { loading: false, data, error: null });
      } catch (error) {
        if (active && !controller.signal.aborted) setOne(key, { loading: false, data: null, error: { error, kind: 'load' } });
      }
    };
    load('counts', (signal) => readList('counts', view.companies, 0, null, signal, undefined, slice));
    load('commitment', (signal) => readList('commitment', view.companies, 0, null, signal, undefined, slice));
    load('ageing', (signal) => readAgeing(view.companies, signal, slice));
    load('lifecycle', (signal) => readList('lifecycle', view.companies, 0, null, signal, undefined, slice));
    return () => {
      active = false;
      KEYS.forEach((key) => { generations.current[key] += 1; activeControllers[key].abort(); });
    };
  }, [view, reload, slice]);

  function fail(key, error, started, kind) {
    if (started !== generations.current[key]) return;
    if (isConflict(error) || error?.code === 'SourceNotPublished') {
      generations.current[key] += 1;
      controllers.current[key]?.abort();
      setOne(key, { loading: false, loadingMore: null, data: null, error: { error, kind: isConflict(error) ? 'conflict' : kind } });
    } else setOne(key, (state) => ({ ...state, loadingMore: null, error: { error, kind } }));
  }

  async function loadMore(key, entity) {
    const state = states[key]; const data = state.data; const controller = controllers.current[key];
    if (!data || data.version === null || state.loadingMore || !controller || controller.signal.aborted) return;
    const rows = key === 'ageing' ? data[entity.toLowerCase()].rows : data.rows;
    const more = key === 'ageing' ? data[entity.toLowerCase()].more : data.more;
    if (!more) return;
    const started = generations.current[key];
    setOne(key, { loadingMore: entity, error: null });
    try {
      const next = await readList(key, view.companies, rows.length, data.version, controller.signal, entity, slice);
      if (!controller.signal.aborted && started === generations.current[key]) setOne(key, (current) => {
        if (!current.data || current.data.version !== next.version) return current;
        if (key !== 'ageing') return { ...current, data: { ...current.data, rows: [...current.data.rows, ...next.rows], more: next.more }, loadingMore: null };
        const slot = entity.toLowerCase();
        return { ...current, data: { ...current.data, [slot]: { rows: [...current.data[slot].rows, ...next.rows], more: next.more } }, loadingMore: null };
      });
    } catch (error) { if (!controller.signal.aborted) fail(key, error, started, 'page'); }
    finally { if (!controller.signal.aborted && started === generations.current[key]) setOne(key, { loadingMore: null }); }
  }

  function retry() {
    KEYS.forEach((key) => { generations.current[key] += 1; controllers.current[key]?.abort(); });
    setReload((value) => value + 1);
  }

  function applySlice(companyCode) {
    setSlice({ company_code: companyCode, label: `Company ${companyCode}` });
    setTab('rows');
  }

  function onSliceChange(next) {
    setSlice(next);
  }

  const ageColumns = {
    coverage: [['company_code', 'Company'], ['business_date', 'Business date'], ['time_zone', 'Time zone'], ['metric_revision', 'Revision'], ['max_lookback_days', 'Look-back days'], ['categories', 'Categories'], ['included_states', 'Included states'], ['included_lines', 'Included lines'], ['lines_outside_window', 'Outside-window lines'], ['lines_truncated', 'Line list truncated']],
    groups: [['company_code', 'Company'], ['basis', 'Basis'], ['currency', 'Currency'], ['category', 'Category'], ['bucket', 'Age bucket'], ['open_commitment', 'Exact open commitment'], ['lines', 'Lines']],
  };
  const makeMore = (key, entity, data, slot) => data.version !== null && data[slot].more && <More name={entity} loading={states[key].loadingMore === entity} disabled={!!states[key].loadingMore} onClick={() => loadMore(key, entity)} />;
  const scopeText = 'The dashboard date range is not applied to these date-free services.';

  const countsContent = (data) => <>
    <CountBars rows={data.rows} version={data.version} more={data.more} companies={companies} onSlice={applySlice} sliceCompany={slice?.company_code} />
    <Table label="PO count coverage by company" rows={data.rows} rowKey={(row) => row.company_code} columns={[
      ['company_code', 'Company'], ['date_from', 'Service coverage from'], ['date_to', 'Service coverage through'], ['po_headers', 'Distinct eligible PO documents'], ['po_lines', 'Eligible PO lines'],
    ]} />
    {data.more && <More name="companies" loading={states.counts.loadingMore === 'Companies'} disabled={!!states.counts.loadingMore} onClick={() => loadMore('counts', 'Companies')} />}
  </>;
  const commitmentContent = (data) => <>
    <Table label="Open Commitment groups by company and currency" rows={data.rows} rowKey={(row) => `${row.company_code}|${row.category}|${row.basis}|${row.currency}`} columns={[
      ['company_code', 'Company'], ['category', 'Category'], ['basis', 'Basis'], ['currency', 'Currency'], ['open_commitment', 'Exact open commitment'], ['line_count', 'Lines'],
    ]} />
    {data.more && <More name="groups" loading={states.commitment.loadingMore === 'Groups'} disabled={!!states.commitment.loadingMore} onClick={() => loadMore('commitment', 'Groups')} />}
  </>;
  const ageingContent = (data) => <>
    <p className="po-overview-hint">Outside-window lines may be older or future-dated. Amounts and counts remain separate by company, basis, currency, category, and bucket.</p>
    <h3>Snapshot coverage</h3>
    <Table label="Commitment Ageing coverage" rows={data.coverage.rows} rowKey={(row) => row.company_code} columns={ageColumns.coverage} />
    {makeMore('ageing', 'Coverage', data, 'coverage')}
    <h3>Open commitment by age bucket</h3>
    <Table label="Commitment Ageing groups" rows={data.groups.rows} rowKey={(row) => `${row.company_code}|${row.basis}|${row.currency}|${row.category}|${row.bucket}`} columns={ageColumns.groups} />
    {makeMore('ageing', 'Groups', data, 'groups')}
  </>;
  const lifecycleContent = (data) => <>
    <Table label="Independent Lifecycle status groups" rows={data.rows} rowKey={(row) => `${row.company_code}|${row.group_kind}|${row.category}|${row.dimension}|${row.status}|${row.currency}`} columns={[
      ['company_code', 'Company'], ['group_kind', 'Group'],
      ['category', 'Origin / category', (row) => `${row.group_kind === 'PAYMENT' ? 'Origin' : 'Category'}: ${valueText(row.category)}`],
      ['dimension', 'Dimension'], ['status', 'Status'], ['currency', 'Currency'],
      ['line_count', 'Count and unit', (row) => `${valueText(row.line_count)} ${row.group_kind === 'PAYMENT' ? (Number(row.line_count) === 1 ? 'invoice' : 'invoices') : (Number(row.line_count) === 1 ? 'line' : 'lines')}`],
      ['document_net', 'Exact document net'],
    ]} />
    {data.more && <More name="status groups" loading={states.lifecycle.loadingMore === 'Statuses'} disabled={!!states.lifecycle.loadingMore} onClick={() => loadMore('lifecycle', 'Statuses')} />}
  </>;

  const orderedSection = (
    <section className="po-overview-card po-overview-link-card" aria-label="Ordered value">
      <div className="po-overview-card-head">
        <h2>Ordered value</h2>
        <p>{DEFINITIONS.committed}</p>
      </div>
      <HowCalculated lines={CALC.ordered} />
      <p className="po-overview-link-note">Ordered value (Committed) is reported in its own report for this scope and at its own version. It is not loaded on this page.</p>
      <p className="po-overview-link-note">If the Committed report shows no matching rows, widen the date range there and check the company scope.</p>
      <a className="po-overview-link" href="#/report/committed">Open the Committed report</a>
    </section>
  );

  const receiptSection = (
    <section className="po-overview-card po-overview-link-card" aria-label="Receipt activity">
      <div className="po-overview-card-head">
        <h2>Receipt activity</h2>
        <p>{DEFINITIONS.received}</p>
      </div>
      <HowCalculated lines={CALC.receipt} />
      <p className="po-overview-link-note">Receipt activity is reported on the Received report for this scope and at its own version. This page does not load receipt rows.</p>
      <p className="po-overview-link-note">If the Received report shows no matching rows, widen the date range there and check the company scope.</p>
      <a className="po-overview-link" href="#/report/received">Open the Received report</a>
    </section>
  );

  const countsCard = <Card name="PO count coverage" title="PO counts"
    note="Distinct purchase orders and their eligible lines by company, plus distinct ordered purchase orders by supplier and currency, kept separate. This page shows the company counts only; supplier counts are on the PO counts report, and the header count is distinct documents in the eligible line population, not stand-alone purchase order header rows."
    asOf={countsCoverage} calculation={CALC.counts} state={states.counts} retry={retry}
    preview={(data) => firstPage(data.rows, 'company row', 'company rows')}
    rowCounts={(data) => data.rows.length} slice={slice}>
    {(data) => countsContent(data)}
  </Card>;

  const commitmentCard = <Card name="Open Commitment" title="Open commitment groups" level={3}
    note="Exact returned open commitment groups by company, category, basis and currency. No total is added across currencies or bases."
    asOf="As of: latest published snapshot (no as-of date is returned by the service)."
    calculation={CALC.commitment} state={states.commitment} retry={retry}
    preview={(data) => firstPage(data.rows, 'commitment group', 'commitment groups')}
    rowCounts={(data) => data.rows.length} slice={slice}>
    {(data) => commitmentContent(data)}
  </Card>;

  const ageingCard = <Card name="Age of open POs" title="Age of open POs" level={3}
    loadingName="age of open POs"
    note={`${DEFINITIONS.commitmentAgeing} Age is measured from the PO document date, not the promised delivery date. The supporting PO line list is not available yet, so this page cannot yet open those POs.`}
    asOf={ageingAsOf} calculation={CALC.ageing} state={states.ageing} retry={retry}
    preview={(data) => `Coverage: ${firstPage(data.coverage.rows, 'company row', 'company rows')} Groups: ${firstPage(data.groups.rows, 'age group', 'age groups')}`}
    rowCounts={(data) => data.coverage.rows.length + data.groups.rows.length} slice={slice}>
    {(data) => ageingContent(data)}
  </Card>;

  const lifecycleCard = <Card name="Lifecycle statuses" title="Lifecycle"
    note="Delivery, invoice, and payment groups are independent statuses, not a stage funnel. Values remain in returned document currency."
    asOf="As of: latest published snapshot (no as-of date is returned by the service)."
    calculation={CALC.lifecycle} state={states.lifecycle} retry={retry}
    preview={(data) => firstPage(data.rows, 'status group', 'status groups')}
    rowCounts={(data) => data.rows.length} slice={slice}>
    {(data) => lifecycleContent(data)}
  </Card>;

  const remainingSection = (
    <section className="po-overview-section po-overview-remaining" aria-label="Remaining PO value">
      <header className="po-overview-section-head">
        <h2>Remaining PO value</h2>
        <p>{DEFINITIONS.openCommitment}</p>
        <p className="po-overview-hint">Shown as Open Commitment groups, with Age of open POs as its breakdown. The dashboard date range and posting-date filter do not apply, and the supporting PO lines are not available yet.</p>
      </header>
      <div className="po-overview-remaining-cards">
        {commitmentCard}
        {ageingCard}
      </div>
    </section>
  );

  const overview = (
    <>
      {orderedSection}
      {remainingSection}
      {countsCard}
      {receiptSection}
      {lifecycleCard}
      <section className="po-overview-unavailable" aria-label="Coming later and not on this page">
        <h2>Coming later and not on this page</h2>
        <p>These planned measures are upcoming and are not inferred from sampled rows:</p>
        <p>Received events are available separately; only a Received / partial-delivery overview summary is unavailable here.</p>
        <ul>{['Ordered summary', 'Received / partial-delivery overview summary', 'GR/IR', 'Invoice not paid', 'After-the-fact POs'].map((item) => <li key={item}><span>{item}</span> <span className="po-overview-upcoming">Upcoming</span></li>)}</ul>
      </section>
    </>
  );
  const rowsPanel = (
    <div className="po-overview-rows-grid">
      {countsCard}
      {remainingSection}
      {lifecycleCard}
    </div>
  );
  const exportsPanel = (
    <section aria-label="Exports">
      <h2>Exports</h2>
      <p className="po-overview-exports-note">Exports cover the company scope in the scope bar above and keep each service at the version its card shows. A Rows slice does not change any export.</p>
      <div className="po-overview-grid">
        {exportSection({ name: 'PO count coverage', exportName: 'PO count coverage', keyName: 'counts' })}
        {exportSection({ name: 'Open Commitment groups', exportName: 'Open Commitment groups', keyName: 'commitment' })}
        {exportSection({ name: 'Commitment Ageing', exportName: 'Commitment Ageing', keyName: 'ageing' })}
        {exportSection({ name: 'Lifecycle status groups', exportName: 'Lifecycle status groups', keyName: 'lifecycle' })}
      </div>
    </section>
  );

  function exportSection({ name, exportName, keyName }) {
    const state = states[keyName];
    const conflict = state.error && isConflict(state.error.error);
    const unpublished = state.error?.error?.code === 'SourceNotPublished';
    return (
      <section className="po-overview-card po-overview-export-section" aria-label={`${name} exports`}>
        <div className="po-overview-card-head"><h3>{name} exports</h3></div>
        {state.loading && <p role="status" className="po-overview-status">Loading {name.toLowerCase()}…</p>}
        {unpublished && state.error.kind === 'load' ? <UnpublishedStatus /> : state.error && <p role="alert" className="po-overview-error">
          {unpublished ? 'The publication is no longer available. Previous values and exports are withheld. '
            : conflict ? 'This service version changed. Its previous values and exports are withheld. '
              : state.error.kind === 'export' ? `Export failed: ${state.error.error.message}. Current rows remain displayed. `
              : `${name} could not be loaded: ${state.error.error.message}. `}
          <button type="button" onClick={retry}>{conflict || unpublished ? 'Refresh report' : 'Retry report'}</button>
        </p>}
        {state.data && !state.loading && <>
          <p className="po-overview-version">{state.data.version === null
            ? 'No version was returned for this service, so no version-pinned export is available until rows are returned under a known version.'
            : `Service version ${state.data.version}`}</p>
          <Export name={exportName} keyName={keyName} companies={view.companies} version={state.data.version} generationRef={generations} onFailure={fail} />
        </>}
      </section>
    );
  }

  return (
    <>
      <style>{styles}</style>
      <ReportFrame
        ariaLabel="PO Overview"
        eyebrow="Procurement / report"
        definition="Procurement's front door: ordered value and remaining PO value, then PO counts, receipt activity and lifecycle. Each dataset keeps its own service version and coverage; no cross-service snapshot is implied."
        scopeBar={<AppliedScope companies={companies} dashboardDates={dashboardDates} scopeText={scopeText} />}
        headline={<FrontDoorHeadline states={states} />}
        tab={tab}
        onTabChange={setTab}
        slice={slice}
        onSliceChange={onSliceChange}
        sliceLabel={slice?.label}
        filterBar={slice ? (
          <span className="po-overview-slice-note">Rows in every service are filtered on the server by company. Exports cover the full company scope at each service version.</span>
        ) : null}
        overview={overview}
        rows={rowsPanel}
        exports={exportsPanel}
        footNote={<>Sources: PO counts · Open Commitment · Commitment Ageing · Lifecycle, each at its own version in its scope note and section · Synthetic outputs, not reconciled or certified to SAP · Read only · subject to reconciliation</>}
      />
    </>
  );
}

export default { id: 'po-overview', title: 'PO Overview', order: 15, area: 'procurement', kind: 'report', Page };
