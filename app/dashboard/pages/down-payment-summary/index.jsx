import { UnpublishedStatus } from '../../report-status.jsx';
import { useEffect, useRef, useState } from 'react';
import { request, save, text } from '../../api.js';
import styles from './styles.js';

const SERVICE = 'odata/v4/down-payment-chains/';
const PAGE_SIZE = 200;
const COLUMNS = {
  Coverage: ['version', 'company_code', 'period_from', 'period_through', 'running_from', 'running_through', 'chain_rows', 'document_rows', 'segment_rows'],
  Groups: ['version', 'company_code', 'currency', 'certified_period', 'certified_running_total', 'awaiting_release', 'released', 'payable',
    'retention_held', 'paid', 'still_to_pay', 'reconciliation_verdict', 'awaiting_ledger', 'awaiting_control', 'awaiting_difference',
    'awaiting_verdict', 'retention_ledger', 'retention_control', 'retention_difference', 'retention_verdict', 'contributing_row_keys'],
};

function listUrl(entity, companies, skip, version) {
  const expected = version === null ? '' : `&expected_version=${version}`;
  const order = entity === 'Coverage' ? 'company_code' : 'company_code,currency';
  return `${SERVICE}${entity}?companies=${encodeURIComponent(companies)}${expected}`
    + `&$select=${COLUMNS[entity].join(',')}&$orderby=${order}&$top=${PAGE_SIZE}&$skip=${skip}`;
}

async function readPage(entity, companies, skip, version, signal) {
  const response = await fetch(listUrl(entity, companies, skip, version), { signal });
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

async function readSnapshot(companies, signal) {
  let coverage = await readPage('Coverage', companies, 0, null, signal);
  let version = coverage.version;
  let groups;
  if (version !== null) {
    groups = await readPage('Groups', companies, 0, version, signal);
  } else {
    groups = await readPage('Groups', companies, 0, null, signal);
    version = groups.version;
    if (version !== null) coverage = await readPage('Coverage', companies, 0, version, signal);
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
  const controllerRef = useRef(null);
  const generationRef = useRef(0);

  useEffect(() => {
    generationRef.current += 1;
    const controller = new AbortController();
    controllerRef.current = controller;
    setData(null); setError(null); setLoading(null);
    readSnapshot(view.companies, controller.signal).then((result) => {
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
  }, [view, reload]);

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
      const next = await readPage(entity, view.companies, rows.length, data.version, controller.signal);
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
  return <section className="dpc-summary" aria-label="Down Payment Chains summary">
    <style>{styles}</style>
    <div className="dpc-intro">
      <p className="eyebrow">DOWN PAYMENT CHAINS</p>
      <p className="dpc-synthetic">Synthetic summary · source mapping unverified · not reconciled or certified to SAP</p>
      <p>Dashboard dates ({dates}) are not applied. Coverage shows the returned period and Certified running-total windows.</p>
      <p>Certified this period and Certified running total are separate; the running total is not added to the seven period measures. Amounts stay separate by company and currency.</p>
      <p>Applied company scope: <strong>{companies}</strong></p>
    </div>
    {error?.code === 'SourceNotPublished' ? <UnpublishedStatus /> : error && <p role="alert" className="dpc-error">
      {versionChanged ? 'The publication version changed while this summary was loading, paging, or exporting. Previous values and export actions are withheld. '
        : `Down Payment Chains summary could not be loaded or exported: ${error.message}. `}
      <button type="button" onClick={refresh}>{versionChanged ? 'Refresh summary' : 'Retry summary'}</button>
    </p>}
    {!data && !error && <p role="status" className="dpc-status">Loading Down Payment Chains summary…</p>}
    {data && <>
      <p className="dpc-version">{data.version === null
        ? 'No row version was returned for this company scope; publication status and versioned exports are unknown.'
        : `Data version ${data.version}`}</p>
      <p className="dpc-table-hint">On narrow screens, focus each table and use the arrow keys to reach every column.</p>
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
      {data.version !== null && <Exports companies={view.companies} version={data.version} generation={generationRef.current} onError={handleError} />}
    </>}
  </section>;
}

export default { id: 'down-payment-summary', title: 'Down Payment Chains', order: 80, area: 'projects', kind: 'report', Page };
