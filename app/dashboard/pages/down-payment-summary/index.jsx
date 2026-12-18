import { ReportFrame } from '../../report-frame.jsx';
import { calculationLines, notesFor } from '../../report-notes.js';
import { UnpublishedStatus } from '../../report-status.jsx';
import { useEffect, useRef, useState } from 'react';
import { request, save, text } from '../../api.js';
import styles from './styles.js';

const SERVICE = 'odata/v4/down-payment-chains/';
const DOWN_PAYMENT_SUMMARY_NOTES = notesFor('down-payment-summary');
const PAGE_SIZE = 200;
const COLUMNS = {
  Coverage: ['version', 'company_code', 'period_from', 'period_through', 'running_from', 'running_through', 'chain_rows', 'document_rows', 'segment_rows'],
  Groups: ['version', 'company_code', 'currency', 'certified_period', 'certified_running_total', 'awaiting_release', 'released', 'payable',
    'retention_held', 'paid', 'still_to_pay', 'reconciliation_verdict', 'awaiting_ledger', 'awaiting_control', 'awaiting_difference',
    'awaiting_verdict', 'retention_ledger', 'retention_control', 'retention_difference', 'retention_verdict', 'contributing_row_keys'],
};

function listUrl(entity, companies, skip, version, slice) {
  const expected = version === null ? '' : `&expected_version=${version}`;
  const order = entity === 'Coverage' ? 'company_code' : 'company_code,currency';
  // A slice is one returned group (company and currency are Groups fields), so
  // Rows re-queries Groups on the server with a $filter. Without a slice the
  // URL is exactly as before, and Coverage is never filtered.
  const literal = (value) => `'${String(value).replaceAll("'", "''")}'`;
  const filter = slice && entity === 'Groups'
    ? `&$filter=${encodeURIComponent(`company_code eq ${literal(slice.company_code)} and currency eq ${literal(slice.currency)}`)}`
    : '';
  return `${SERVICE}${entity}?companies=${encodeURIComponent(companies)}${expected}`
    + `&$select=${COLUMNS[entity].join(',')}&$orderby=${order}&$top=${PAGE_SIZE}&$skip=${skip}${filter}`;
}

async function readPage(entity, companies, skip, version, signal, slice) {
  const response = await fetch(listUrl(entity, companies, skip, version, slice), { signal });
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
    throw Object.assign(new Error(`${entity} rows did not share a known version.`), { code: 'VersionChanged' });
  }
  return { rows: value, version: rowVersion, more: value.length === PAGE_SIZE };
}

async function readSnapshot(companies, signal, slice) {
  let coverage = await readPage('Coverage', companies, 0, null, signal, slice);
  let version = coverage.version;
  let groups;
  if (version !== null) {
    groups = await readPage('Groups', companies, 0, version, signal, slice);
  } else {
    groups = await readPage('Groups', companies, 0, null, signal, slice);
    version = groups.version;
    if (version !== null) coverage = await readPage('Coverage', companies, 0, version, signal, slice);
  }
  if ((coverage.version !== null && coverage.version !== version)
    || (groups.version !== null && groups.version !== version)) {
    throw Object.assign(new Error('Coverage and groups did not come from the same snapshot.'), { code: 'VersionChanged' });
  }
  return { version, coverage: coverage.rows, coverageMore: coverage.more, groups: groups.rows, groupsMore: groups.more };
}

function isVersionConflict(failure) {
  return failure?.status === 409 || failure?.code === 'VersionChanged';
}

function valueText(value) {
  return value === null ? 'Not available' : value === undefined ? 'Not returned' : String(value);
}

function scrollTableWithKeyboard(event) {
  if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
  event.preventDefault();
  event.currentTarget.scrollLeft += event.key === 'ArrowRight'
    ? Math.round(event.currentTarget.clientWidth * 0.8)
    : -Math.round(event.currentTarget.clientWidth * 0.8);
}

function TableWrap({ label, children }) {
  return <div className="dpc-table-wrap" role="region" aria-label={label} tabIndex="0" onKeyDown={scrollTableWithKeyboard}>{children}</div>;
}

function CoverageTable({ rows }) {
  if (!rows.length) return <p role="status" className="dpc-status">No coverage rows were returned for this company scope; no period or running-total window is available.</p>;
  return <TableWrap label="Down Payment Chains coverage table">
    <table className="dpc-table">
      <caption className="visually-hidden">Down Payment Chains source coverage and returned period and running-total windows</caption>
      <thead><tr><th scope="col">Company</th><th scope="col">Period from</th><th scope="col">Period through</th>
        <th scope="col">Running from</th><th scope="col">Running through</th><th scope="col">Chains</th>
        <th scope="col">Documents</th><th scope="col">Segments</th></tr></thead>
      <tbody>{rows.map((row) => <tr key={row.company_code}>
        <th scope="row">{row.company_code}</th><td>{row.period_from}</td><td>{row.period_through}</td>
        <td>{row.running_from}</td><td>{row.running_through}</td><td className="dpc-number">{valueText(row.chain_rows)}</td>
        <td className="dpc-number">{valueText(row.document_rows)}</td><td className="dpc-number">{valueText(row.segment_rows)}</td>
      </tr>)}</tbody>
    </table>
  </TableWrap>;
}

function AmountTable({ rows }) {
  if (!rows.length) return <p role="status" className="dpc-status">No group rows were returned for this company scope; an absent group does not establish a zero amount.</p>;
  const measures = ['certified_period', 'certified_running_total', 'awaiting_release', 'released', 'payable', 'retention_held', 'paid', 'still_to_pay'];
  const labels = ['Certified this period', 'Certified running total', 'Awaiting release', 'Released', 'Payable', 'Retention held', 'Paid', 'Still to pay'];
  return <TableWrap label="Down Payment Chains amounts table">
    <table className="dpc-table">
      <caption className="visually-hidden">Exact returned period measures and separate Certified running total by company and currency</caption>
      <thead><tr><th scope="col">Company</th><th scope="col">Currency</th>{labels.map((label) => <th scope="col" key={label}>{label}</th>)}</tr></thead>
      <tbody>{rows.map((row) => <tr key={`${row.company_code}|${row.currency}`}>
        <th scope="row">{row.company_code}</th><td>{row.currency}</td>{measures.map((measure) =>
          <td className="dpc-number" key={measure}>{valueText(row[measure])}</td>)}
      </tr>)}</tbody>
    </table>
  </TableWrap>;
}

function DiagnosticsTable({ rows }) {
  if (!rows.length) return null;
  return <TableWrap label="Down Payment Chains reconciliation diagnostics table">
    <table className="dpc-table">
      <caption className="visually-hidden">Returned reconciliation verdicts, ledger controls, differences, and contributing row keys by company and currency</caption>
      <thead><tr><th scope="col">Company</th><th scope="col">Currency</th><th scope="col">Reconciliation verdict</th>
        <th scope="col">Awaiting ledger</th><th scope="col">Awaiting control</th><th scope="col">Awaiting difference</th>
        <th scope="col">Awaiting verdict</th><th scope="col">Retention ledger</th><th scope="col">Retention control</th>
        <th scope="col">Retention difference</th><th scope="col">Retention verdict</th><th scope="col">Contributing row keys</th></tr></thead>
      <tbody>{rows.map((row) => <tr key={`${row.company_code}|${row.currency}`}>
        <th scope="row">{row.company_code}</th><td>{row.currency}</td><td>{valueText(row.reconciliation_verdict)}</td>
        <td className="dpc-number">{valueText(row.awaiting_ledger)}</td><td className="dpc-number">{valueText(row.awaiting_control)}</td>
        <td className="dpc-number">{valueText(row.awaiting_difference)}</td><td>{valueText(row.awaiting_verdict)}</td>
        <td className="dpc-number">{valueText(row.retention_ledger)}</td><td className="dpc-number">{valueText(row.retention_control)}</td>
        <td className="dpc-number">{valueText(row.retention_difference)}</td><td>{valueText(row.retention_verdict)}</td>
        <td><details><summary>Show row keys</summary><code>{valueText(row.contributing_row_keys)}</code></details></td>
      </tr>)}</tbody>
    </table>
  </TableWrap>;
}

// Bar widths only: the exact returned figure is what is shown and labelled;
// nothing is totalled or converted in the browser.
function exactMagnitude(amount, scale) {
  const match = /^(-?)(\d+)(?:\.(\d+))?$/.exec(String(amount ?? ''));
  if (!match) return null;
  const magnitude = BigInt(`${match[2]}${(match[3] ?? '').padEnd(scale, '0')}`);
  return match[1] === '-' ? -magnitude : magnitude;
}

function sliceMatchesGroup(slice, row) {
  return Boolean(slice) && row.company_code === slice.company_code && row.currency === slice.currency;
}

// Same trimmed-empty rule as identityProblems: a whitespace-only company or
// currency is missing identity, so its bar must not slice the rows.
function hasSliceIdentity(row) {
  const blank = (value) => value === null || value === undefined || String(value).trim() === '';
  return !blank(row.company_code) && !blank(row.currency);
}

function Headline({ data, error, slice }) {
  if (!data) {
    return (
      <span className="txt">
        <span className="cap">Certified this period</span>
        <span className="big">—</span>
        <span className="cap">{error ? 'No figures until the summary loads.' : 'Loading certified figures…'}</span>
      </span>
    );
  }
  if (!data.groups.length) {
    return (
      <span className="txt">
        <span className="cap">Certified this period</span>
        <span className="big">—</span>
        <span className="cap">No certified figures were returned for this company scope; an absent group does not establish a zero amount.</span>
      </span>
    );
  }
  return (
    <>
      <span className="txt">
        <span className="cap">Down Payment Chains</span>
        <span className="dpc-headline-note">Exact figures as returned, separately by company and currency. The Certified running total stays separate; nothing is combined across currencies.</span>
      </span>
      {data.groups.map((row) => (
        <span className={`txt${sliceMatchesGroup(slice, row) ? ' dpc-headline-active' : ''}`} key={`${row.company_code}|${row.currency}`}>
          <span className="big">{valueText(row.certified_period)}</span>
          <span className="cap">{row.company_code} · {row.currency} · Certified this period</span>
          <span className="cap">Certified running total {valueText(row.certified_running_total)} {row.currency}</span>
        </span>
      ))}
    </>
  );
}

function CertifiedChart({ groups, slice, onSlice }) {
  const scale = Math.max(0, ...groups.map((row) => String(row.certified_period ?? '').split('.')[1]?.length ?? 0));
  const magnitudes = groups.map((row) => exactMagnitude(row.certified_period, scale));
  const max = magnitudes.reduce((largest, value) => {
    if (value === null) return largest;
    const magnitude = value < 0n ? -value : value;
    return magnitude > largest ? magnitude : largest;
  }, 0n);
  const width = (value) => {
    if (value === null || max <= 0n) return 0;
    const magnitude = value < 0n ? -value : value;
    return Number((magnitude * 5000n) / max) / 100;
  };
  return (
    <section className="dpc-chart" aria-label="Certified this period by company and currency">
      <h2>Certified this period by company and currency</h2>
      <p className="dpc-hint">Each bar is one returned group figure, labelled with its exact value. Activate a bar to filter the rows to that company and currency on the server.</p>
      <div role="group" aria-label="Certified this period bars by company and currency">
        {groups.map((row, index) => {
          const canSlice = hasSliceIdentity(row);
          // Accessible name starts with the exact visible bar label and value
          // (label-content-name-mismatch); context and the slice action follow.
          // The trailing space in the label span keeps label and value separate
          // words in the visible text, as in invoiced-by-company.
          const barLabel = `${row.company_code ?? ''} · ${row.currency ?? ''}`;
          const ariaLabel = `${barLabel} ${valueText(row.certified_period)}, Certified this period.${canSlice ? ' Filter rows by this company and currency.' : ' Company or currency is missing, so this bar does not filter rows.'}`;
          return (
            <button
              type="button"
              className="dpc-chart-bar"
              key={`${row.company_code}|${row.currency}`}
              aria-label={ariaLabel}
              aria-pressed={sliceMatchesGroup(slice, row)}
              title={ariaLabel}
              onClick={() => { if (canSlice) onSlice({ company_code: row.company_code, currency: row.currency, label: `${row.company_code} · ${row.currency}` }); }}
            >
              <span>{row.company_code} · {row.currency}{' '}</span>
              <span className="dpc-chart-track" aria-hidden="true">
                <span className={`dpc-chart-fill${magnitudes[index] !== null && magnitudes[index] < 0n ? ' negative' : ''}`} style={{ width: `${width(magnitudes[index])}%` }} />
              </span>
              <span className="dpc-chart-value">{valueText(row.certified_period)}</span>
            </button>
          );
        })}
      </div>
    </section>
  );
}

function Exports({ companies, version, generation, onError }) {
  async function download(entity, format) {
    const startedGeneration = generation;
    const functionName = entity === 'Coverage' ? 'exportCoverage' : 'exportGroups';
    try {
      const response = await request(`${SERVICE}${functionName}(companies=${text(companies)},format='${format}',expected_version=${version})`);
      await save(response, `jod_down-payment-chains-${entity.toLowerCase()}_v${version}.${format}`);
    } catch (failure) { onError(failure, startedGeneration); }
  }
  return <div className="dpc-exports">
    {['Coverage', 'Groups'].map((entity) => <div role="group" aria-label={`Export Down Payment Chains ${entity.toLowerCase()}`} key={entity}>
      <span>{entity}</span><button type="button" onClick={() => download(entity, 'csv')}>CSV</button>
      <button type="button" onClick={() => download(entity, 'xlsx')}>Excel</button>
    </div>)}
  </div>;
}

function Page({ view }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(null);
  const [reload, setReload] = useState(0);
  const [tab, setTab] = useState('overview');
  const [slice, setSlice] = useState(null);
  const controllerRef = useRef(null);
  const generationRef = useRef(0);

  useEffect(() => {
    generationRef.current += 1;
    const controller = new AbortController();
    controllerRef.current = controller;
    setData(null); setError(null); setLoading(null);
    readSnapshot(view.companies, controller.signal, slice).then((result) => {
      if (!controller.signal.aborted) setData(result);
    }).catch((failure) => {
      if (!controller.signal.aborted) {
        if (isVersionConflict(failure)) generationRef.current += 1;
        setError(failure); setData(null);
      }
    });
    return () => {
      controller.abort();
      if (controllerRef.current === controller) controllerRef.current = null;
    };
  }, [view, reload, slice]);

  function handleError(failure, generation = generationRef.current) {
    if (generation !== generationRef.current) return;
    if (isVersionConflict(failure)) generationRef.current += 1;
    setError(failure);
    if (isVersionConflict(failure)) {
      controllerRef.current?.abort(); setData(null);
    }
  }

  async function loadMore(entity) {
    const controller = controllerRef.current;
    if (!data || data.version === null || loading || !controller || controller.signal.aborted) return;
    const coverage = entity === 'Coverage'; const rows = coverage ? data.coverage : data.groups;
    if (!(coverage ? data.coverageMore : data.groupsMore)) return;
    setLoading(entity); setError(null);
    try {
      const next = await readPage(entity, view.companies, rows.length, data.version, controller.signal, slice);
      if (!controller.signal.aborted) setData((current) => {
        if (!current || current.version !== next.version) return current;
        return coverage
          ? { ...current, coverage: [...current.coverage, ...next.rows], coverageMore: next.more }
          : { ...current, groups: [...current.groups, ...next.rows], groupsMore: next.more };
      });
    } catch (failure) {
      if (!controller.signal.aborted) handleError(failure);
    } finally {
      if (!controller.signal.aborted) setLoading(null);
    }
  }

  function refresh() { generationRef.current += 1; setReload((value) => value + 1); }
  const versionChanged = isVersionConflict(error);
  const companies = view.companies === 'all' ? 'All accessible companies' : view.companies.split(',').join(', ');
  const dates = view.from && view.to ? `${view.from} to ${view.to}` : 'none selected';
  const versionLine = data ? <p className="dpc-version">{data.version === null
    ? 'No row version was returned for this company scope; publication status and versioned exports are unknown.'
    : `Data version ${data.version}`}</p> : null;
  const tableHint = <p className="dpc-table-hint">On narrow screens, focus each table and use the arrow keys to reach every column.</p>;
  // One status block, rendered at the top of the active panel only (as in
  // Invoiced), so its worded state — loading, not published, version changed,
  // error — stays distinct and each carries a way to recover.
  const status = error?.code === 'SourceNotPublished' ? <UnpublishedStatus /> : error ? <p role="alert" className="dpc-error">
    {versionChanged ? 'The publication version changed while this summary was loading, paging, or exporting. Previous values and export actions are withheld. '
      : `Down Payment Chains summary could not be loaded or exported: ${error.message}. `}
    <button type="button" onClick={refresh}>{versionChanged ? 'Refresh summary' : 'Retry summary'}</button>
  </p> : !data ? <p role="status" className="dpc-status">Loading Down Payment Chains summary…</p> : null;

  const overview = (
    <>
      {status}
      {data && <>
        {versionLine}
        {!!data.groups.length && <CertifiedChart groups={data.groups.slice(0, PAGE_SIZE)} slice={slice} onSlice={(next) => { setSlice(next); setTab('rows'); }} />}
        {tableHint}
        <section className="dpc-section" aria-labelledby="dpc-coverage-heading">
          <div className="dpc-heading"><h2 id="dpc-coverage-heading">Coverage</h2></div>
          <CoverageTable rows={data.coverage.slice(0, PAGE_SIZE)} />
        </section>
        <section className="dpc-section" aria-labelledby="dpc-groups-heading">
          <div className="dpc-heading"><h2 id="dpc-groups-heading">Groups by company and currency</h2></div>
          <h3 className="dpc-subheading">Period measures and Certified running total</h3>
          <AmountTable rows={data.groups.slice(0, PAGE_SIZE)} />
          {!!data.groups.length && <><h3 className="dpc-subheading">Reconciliation diagnostics</h3><p className="dpc-hint">Unavailable controls and differences remain unavailable; they are not zero. Verdicts and contributing source keys are returned diagnostics.</p>
            <DiagnosticsTable rows={data.groups.slice(0, PAGE_SIZE)} /></>}
        </section>
        <button className="dpc-more" type="button" onClick={() => setTab('rows')}>View full rows table</button>
      </>}
    </>
  );
  const rowsPanel = (
    <>
      {status}
      {data && <>
        {versionLine}
        {tableHint}
        <section className="dpc-section" aria-labelledby="dpc-coverage-heading">
          <div className="dpc-heading"><h2 id="dpc-coverage-heading">Coverage</h2>
            {data.version !== null && data.coverageMore && <button className="dpc-more" type="button" onClick={() => loadMore('Coverage')} disabled={!!loading}>
              {loading === 'Coverage' ? 'Loading coverage…' : 'More coverage'}</button>}
          </div>
          <CoverageTable rows={data.coverage} />
        </section>
        <section className="dpc-section" aria-labelledby="dpc-groups-heading">
          <div className="dpc-heading"><h2 id="dpc-groups-heading">Groups by company and currency</h2>
            {data.version !== null && data.groupsMore && <button className="dpc-more" type="button" onClick={() => loadMore('Groups')} disabled={!!loading}>
              {loading === 'Groups' ? 'Loading groups…' : 'More groups'}</button>}
          </div>
          <h3 className="dpc-subheading">Period measures and Certified running total</h3>
          <AmountTable rows={data.groups} />
          {!!data.groups.length && <><h3 className="dpc-subheading">Reconciliation diagnostics</h3><p className="dpc-hint">Unavailable controls and differences remain unavailable; they are not zero. Verdicts and contributing source keys are returned diagnostics.</p>
            <DiagnosticsTable rows={data.groups} /></>}
        </section>
        {loading && <p role="status" className="dpc-status">Loading more {loading.toLowerCase()} rows…</p>}
      </>}
    </>
  );
  const exportsPanel = (
    <>
      {status}
      {data && data.version !== null ? <>
        <p className="dpc-hint">Exports cover the full company scope. A Rows slice does not change the export.</p>
        <Exports companies={view.companies} version={data.version} generation={generationRef.current} onError={handleError} />
      </> : data ? <p role="status" className="dpc-status">Exports are available when a row version was returned for this scope. Without a row version, publication status and versioned exports are unknown.</p> : null}
    </>
  );

  const calculation = [
    ...calculationLines(DOWN_PAYMENT_SUMMARY_NOTES),
    ...(data && data.version !== null && data.version !== undefined
      ? [{ label: 'Data version', text: `Data version ${data.version}.` }]
      : []),
  ];

  return (
    <>
      <style>{styles}</style>
      <ReportFrame
        ariaLabel="Down Payment Chains summary"
        eyebrow="Projects & subcontracts / report"
        definition={DOWN_PAYMENT_SUMMARY_NOTES.definition}
        calculation={calculation}
        scopeBar={(
          <div className="dpc-intro">
            <p className="dpc-synthetic">Synthetic summary · source mapping unverified · not reconciled or certified to SAP</p>
            <p>Dashboard dates ({dates}) are not applied. Coverage shows the returned period and Certified running-total windows.</p>
            <p>Certified this period and Certified running total are separate; the running total is not added to the seven period measures. Amounts stay separate by company and currency.</p>
            <p>Applied company scope: <strong>{companies}</strong></p>
          </div>
        )}
        headline={<Headline data={data} error={error} slice={slice} />}
        tab={tab}
        onTabChange={setTab}
        slice={slice}
        onSliceChange={setSlice}
        sliceLabel={slice?.label}
        overview={overview}
        rows={rowsPanel}
        exports={exportsPanel}
        footNote={data?.version !== null && data?.version !== undefined
          ? <>Source: Down Payment Chains service · Data version {data.version} · Read only · subject to reconciliation</>
          : 'Source: Down Payment Chains service · Read only · subject to reconciliation'}
      />
    </>
  );
}

export default { id: 'down-payment-summary', title: 'Down Payment Chains', order: 80, area: 'projects', kind: 'report', Page };
