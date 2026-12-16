import { UnpublishedStatus } from '../../report-status.jsx';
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

function listUrl(source, companies, skip, version) {
  const expected = version === null ? '' : `&expected_version=${version}`;
  return `${source.service}${source.entity}?companies=${encodeURIComponent(companies)}${expected}`
    + `&$select=${source.fields}&$orderby=${source.order}&$top=${PAGE_SIZE}&$skip=${skip}`;
}

async function readList(key, companies, skip, version, signal, entity) {
  const source = key === 'ageing' ? { service: AGEING.service, entity, ...AGEING[entity] } : LISTS[key];
  const rows = await fetchRows(listUrl(source, companies, skip, version), signal);
  const foundVersion = version ?? rows[0]?.version ?? null;
  if ((rows.length && foundVersion === null) || rows.some((row) => row.version !== foundVersion)) {
    throw Object.assign(new Error(`${source.entity} rows did not come from one known version.`), { code: 'VersionChanged' });
  }
  return { rows, version: foundVersion, more: rows.length === PAGE_SIZE && foundVersion !== null };
}

async function readAgeing(companies, signal) {
  let coverage = await readList('ageing', companies, 0, null, signal, 'Coverage');
  let version = coverage.version;
  let groups;
  if (version !== null) groups = await readList('ageing', companies, 0, version, signal, 'Groups');
  else {
    groups = await readList('ageing', companies, 0, null, signal, 'Groups');
    version = groups.version;
    if (version !== null) coverage = await readList('ageing', companies, 0, version, signal, 'Coverage');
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

function CountBars({ rows, version, more, companies }) {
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
    {rows.length ? <div className="po-count-chart-grid">{measures.map(({ key, label, singular, plural }) => {
      const known = chartRows.map((row) => countInteger(row[key])).filter((value) => value !== null);
      const max = known.reduce((highest, value) => value > highest ? value : highest, 0n);
      return <section className="po-count-chart-measure" aria-label={`${label} chart`} key={key}>
        <h3>{label}</h3>
        <ol>{chartRows.map((row) => <li key={row.company_code}>
          <span className="po-count-chart-company">{row.company_code}</span>
          <span className="po-count-chart-value">{row[key] === null || row[key] === undefined ? valueText(row[key]) : `${valueText(row[key])} ${valueText(row[key]) === '1' ? singular : plural}`}</span>
          <span className="po-count-chart-track" aria-hidden="true"><span style={countBarStyle(row[key], max)} /></span>
        </li>)}</ol>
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

function Card({ name, note, state, retry, preview, children }) {
  const conflict = state.error && isConflict(state.error.error);
  const unpublished = state.error?.error?.code === 'SourceNotPublished';
  return <section className="po-overview-card" aria-label={name}>
    <div className="po-overview-card-head"><h2>{name}</h2><p>{note}</p></div>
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
        ? 'No row version returned. Publication status, zero values, and version-pinned exports are unknown.'
        : `Service version ${state.data.version} · first page bounded to ${PAGE_SIZE} rows`}</p>
      <p className="po-overview-preview">{preview(state.data)}</p>
      {children(state.data)}
    </>}
  </section>;
}

function Export({ name, keyName, companies, version, generationRef, onFailure }) {
  return version !== null && <ExportButtons name={name} keyName={keyName} companies={companies}
    version={version} generationRef={generationRef} onFailure={onFailure} />;
}

function Page({ view }) {
  const [states, setStates] = useState(INITIAL);
  const [reload, setReload] = useState(0);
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
    load('counts', (signal) => readList('counts', view.companies, 0, null, signal));
    load('commitment', (signal) => readList('commitment', view.companies, 0, null, signal));
    load('ageing', (signal) => readAgeing(view.companies, signal));
    load('lifecycle', (signal) => readList('lifecycle', view.companies, 0, null, signal));
    return () => {
      active = false;
      KEYS.forEach((key) => { generations.current[key] += 1; activeControllers[key].abort(); });
    };
  }, [view, reload]);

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
      const next = await readList(key, view.companies, rows.length, data.version, controller.signal, entity);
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

  const ageColumns = {
    coverage: [['company_code', 'Company'], ['business_date', 'Business date'], ['time_zone', 'Time zone'], ['metric_revision', 'Revision'], ['max_lookback_days', 'Look-back days'], ['categories', 'Categories'], ['included_states', 'Included states'], ['included_lines', 'Included lines'], ['lines_outside_window', 'Outside-window lines'], ['lines_truncated', 'Line list truncated']],
    groups: [['company_code', 'Company'], ['basis', 'Basis'], ['currency', 'Currency'], ['category', 'Category'], ['bucket', 'Age bucket'], ['open_commitment', 'Exact open commitment'], ['lines', 'Lines']],
  };
  const makeMore = (key, entity, data, slot) => data.version !== null && data[slot].more && <More name={entity} loading={states[key].loadingMore === entity} disabled={!!states[key].loadingMore} onClick={() => loadMore(key, entity)} />;
  const scopeText = 'The dashboard date range is not applied to these date-free services.';

  return <section className="po-overview" aria-label="PO Overview">
    <style>{styles}</style>
    <header className="po-overview-intro">
      <p className="eyebrow">PURCHASE ORDERS</p>
      <p className="po-overview-synthetic">Synthetic service outputs · source mappings unverified · not reconciled or certified to SAP.</p>
      <p>{scopeText} Selected dashboard dates: {dashboardDates}. Each service has its own independent version; versions are not compared as one shared snapshot.</p>
      <p>Applied company scope: <strong>{companies}</strong></p>
    </header>
    <div className="po-overview-grid">
      <Card name="PO count coverage" note="Distinct eligible PO documents and eligible lines from the same source population; not independent EKKO header rows." state={states.counts} retry={retry} preview={(data) => firstPage(data.rows, 'company row', 'company rows')}>
        {(data) => <details className="po-overview-details"><summary>View company counts and service coverage</summary>
          <CountBars rows={data.rows} version={data.version} more={data.more} companies={companies} />
          <Table label="PO count coverage by company" rows={data.rows} rowKey={(row) => row.company_code} columns={[
            ['company_code', 'Company'], ['date_from', 'Service coverage from'], ['date_to', 'Service coverage through'], ['po_headers', 'Distinct eligible PO documents'], ['po_lines', 'Eligible PO lines'],
          ]} />
          {data.more && <More name="companies" loading={states.counts.loadingMore === 'Companies'} disabled={!!states.counts.loadingMore} onClick={() => loadMore('counts', 'Companies')} />}
          <Export name="PO count coverage" keyName="counts" companies={view.companies} version={data.version} generationRef={generations} onFailure={fail} />
        </details>}
      </Card>
      <Card name="Open Commitment" note="Exact obligations grouped by company, category, basis, and currency. No cross-currency or cross-basis totals." state={states.commitment} retry={retry} preview={(data) => firstPage(data.rows, 'commitment group', 'commitment groups')}>
        {(data) => <details className="po-overview-details"><summary>View exact commitment groups</summary>
          <Table label="Open Commitment groups by company and currency" rows={data.rows} rowKey={(row) => `${row.company_code}|${row.category}|${row.basis}|${row.currency}`} columns={[
            ['company_code', 'Company'], ['category', 'Category'], ['basis', 'Basis'], ['currency', 'Currency'], ['open_commitment', 'Exact open commitment'], ['line_count', 'Lines'],
          ]} />
          {data.more && <More name="groups" loading={states.commitment.loadingMore === 'Groups'} disabled={!!states.commitment.loadingMore} onClick={() => loadMore('commitment', 'Groups')} />}
          <Export name="Open Commitment groups" keyName="commitment" companies={view.companies} version={data.version} generationRef={generations} onFailure={fail} />
        </details>}
      </Card>
      <Card name="Commitment Ageing" note="Age buckets as of each returned business date and time zone; returns remain negative." state={states.ageing} retry={retry} preview={(data) => `Coverage: ${firstPage(data.coverage.rows, 'company row', 'company rows')} Groups: ${firstPage(data.groups.rows, 'age group', 'age groups')}`}>
        {(data) => <details className="po-overview-details"><summary>View snapshot coverage and exact age groups</summary>
          <p className="po-overview-hint">Outside-window lines may be older or future-dated. Amounts and counts remain separate by company, basis, currency, category, and bucket.</p>
          <h3>Snapshot coverage</h3>
          <Table label="Commitment Ageing coverage" rows={data.coverage.rows} rowKey={(row) => row.company_code} columns={ageColumns.coverage} />
          {makeMore('ageing', 'Coverage', data, 'coverage')}
          <h3>Open commitment by age bucket</h3>
          <Table label="Commitment Ageing groups" rows={data.groups.rows} rowKey={(row) => `${row.company_code}|${row.basis}|${row.currency}|${row.category}|${row.bucket}`} columns={ageColumns.groups} />
          {makeMore('ageing', 'Groups', data, 'groups')}
          <Export name="Commitment Ageing" keyName="ageing" companies={view.companies} version={data.version} generationRef={generations} onFailure={fail} />
        </details>}
      </Card>
      <Card name="Lifecycle statuses" note="Delivery, invoice, and payment groups are independent statuses, not a stage funnel. Values remain in returned document currency." state={states.lifecycle} retry={retry} preview={(data) => firstPage(data.rows, 'status group', 'status groups')}>
        {(data) => <details className="po-overview-details"><summary>View independent exact status groups</summary>
          <Table label="Independent Lifecycle status groups" rows={data.rows} rowKey={(row) => `${row.company_code}|${row.group_kind}|${row.category}|${row.dimension}|${row.status}|${row.currency}`} columns={[
            ['company_code', 'Company'], ['group_kind', 'Group'],
            ['category', 'Origin / category', (row) => `${row.group_kind === 'PAYMENT' ? 'Origin' : 'Category'}: ${valueText(row.category)}`],
            ['dimension', 'Dimension'], ['status', 'Status'], ['currency', 'Currency'],
            ['line_count', 'Count and unit', (row) => `${valueText(row.line_count)} ${row.group_kind === 'PAYMENT' ? (Number(row.line_count) === 1 ? 'invoice' : 'invoices') : (Number(row.line_count) === 1 ? 'line' : 'lines')}`],
            ['document_net', 'Exact document net'],
          ]} />
          {data.more && <More name="status groups" loading={states.lifecycle.loadingMore === 'Statuses'} disabled={!!states.lifecycle.loadingMore} onClick={() => loadMore('lifecycle', 'Statuses')} />}
          <Export name="Lifecycle status groups" keyName="lifecycle" companies={view.companies} version={data.version} generationRef={generations} onFailure={fail} />
        </details>}
      </Card>
    </div>
    <section className="po-overview-unavailable" aria-label="Unavailable PO metrics">
      <h2>Unavailable from current services</h2>
      <p>These planned metrics are not provided and are not inferred from sampled rows:</p>
      <p>Received events are available separately; only a Received / partial-delivery overview summary is unavailable here.</p>
      <ul>{['Ordered summary', 'Received / partial-delivery overview summary', 'GR/IR', 'Invoice not paid', 'After-the-fact POs'].map((item) => <li key={item}>{item}</li>)}</ul>
    </section>
  </section>;
}

export default { id: 'po-overview', title: 'PO Overview', order: 15, area: 'procurement', kind: 'report', Page };
