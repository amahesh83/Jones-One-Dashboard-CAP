// Published People aggregates: company coverage and exact creator-class groups, read from the live version.
// Amounts are displayed as the exact returned text and are never parsed, rounded or summed.
import { ReportFrame } from '../../report-frame.jsx';
import { UnpublishedStatus } from '../../report-status.jsx';
import { useEffect, useState } from 'react';
import styles from './styles.js';

const SERVICE = 'odata/v4/people/';
const PAGE_SIZE = 200;
const COVERAGE_COLUMNS = ['version', 'company_code', 'date_from', 'date_to', 'state', 'documents', 'unclassified_documents', 'reason'];
const GROUP_COLUMNS = ['version', 'company_code', 'document_kind', 'classification', 'currency_code', 'amount_text', 'documents'];
const COVERAGE_ORDER = ['company_code'];
const GROUP_ORDER = ['company_code', 'document_kind', 'currency_code', 'classification'];

function listUrl(entity, companies, skip, version) {
  const expected = version === null ? '' : `&expected_version=${version}`;
  const columns = entity === 'Coverage' ? COVERAGE_COLUMNS : GROUP_COLUMNS;
  const order = entity === 'Coverage' ? COVERAGE_ORDER : GROUP_ORDER;
  return `${SERVICE}${entity}?companies=${encodeURIComponent(companies)}${expected}`
    + `&$select=${columns.join(',')}&$orderby=${order.join(',')}&$top=${PAGE_SIZE}&$skip=${skip}`;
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
    throw Object.assign(new Error(`The service returned ${entity} rows from different or unknown versions.`), { code: 'VersionChanged' });
  }
  return { rows: value, version: rowVersion, more: value.length === PAGE_SIZE };
}

async function readAll(entity, companies, version, signal) {
  let rows = [];
  let expected = version;
  let page;
  do {
    page = await readPage(entity, companies, rows.length, expected, signal);
    if (expected === null) expected = page.version;
    rows = rows.concat(page.rows);
  } while (page.more && expected !== null);
  return { rows, version: expected ?? page.version };
}

async function readSnapshot(companies, signal) {
  let coverage = await readAll('Coverage', companies, null, signal);
  let version = coverage.version;
  let groups;
  if (version !== null) {
    groups = await readAll('Groups', companies, version, signal);
  } else {
    groups = await readAll('Groups', companies, null, signal);
    version = groups.version;
    if (version !== null) coverage = await readAll('Coverage', companies, version, signal);
  }
  if ((coverage.version !== null && coverage.version !== version)
    || (groups.version !== null && groups.version !== version)) {
    throw Object.assign(new Error('Coverage and groups did not come from the same snapshot version.'), { code: 'VersionChanged' });
  }
  return { version, coverage: coverage.rows, groups: groups.rows };
}

function isVersionConflict(failure) {
  return failure?.status === 409 || failure?.code === 'VersionChanged';
}

function scrollTableWithKeyboard(event) {
  if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
  event.preventDefault();
  event.currentTarget.scrollLeft += event.key === 'ArrowRight'
    ? Math.round(event.currentTarget.clientWidth * 0.8)
    : -Math.round(event.currentTarget.clientWidth * 0.8);
}

function valueText(value) {
  return value === null || value === undefined ? 'Not available' : String(value);
}

function periodText(row) {
  return row.date_from && row.date_to ? `${row.date_from} – ${row.date_to}` : valueText(row.date_from ?? row.date_to);
}

function stateText(row) {
  const state = valueText(row.state);
  return row.state === 'available' ? state : `${state} · classification not available`;
}

function CoverageTable({ rows }) {
  if (!rows.length) {
    return <p role="status" className="people-status">No coverage rows were returned for this company scope. Publication state is unknown.</p>;
  }
  return <>
    <p className="people-table-hint">Focus and scroll this table horizontally to reach every column; use the arrow keys when it has focus.</p>
    <div className="people-table-wrap" role="region" aria-label="People coverage table" tabIndex="0" onKeyDown={scrollTableWithKeyboard}>
      <table className="people-table">
        <caption className="visually-hidden">People publication coverage by company, showing period, state and document counts</caption>
        <thead><tr><th scope="col">Company</th><th scope="col">Period</th><th scope="col">State</th>
          <th scope="col">Documents</th><th scope="col">Unclassified documents</th><th scope="col">Reason</th></tr></thead>
        <tbody>{rows.map((row) => <tr key={row.company_code}>
          <th scope="row">{valueText(row.company_code)}</th><td>{periodText(row)}</td><td>{stateText(row)}</td>
          <td className="amount">{valueText(row.documents)}</td>
          <td className="amount">{row.unclassified_documents === null || row.unclassified_documents === undefined
            ? 'Not available' : String(row.unclassified_documents)}</td>
          <td>{row.reason ? String(row.reason) : '—'}</td>
        </tr>)}</tbody>
      </table>
    </div>
  </>;
}

function GroupsTable({ rows }) {
  if (!rows.length) {
    return <p role="status" className="people-status">No group rows were returned for this company scope. Empty rows do not establish a zero amount or zero document count.</p>;
  }
  return <>
    <p className="people-table-hint">Focus and scroll this table horizontally to reach every column; use the arrow keys when it has focus.</p>
    <div className="people-table-wrap" role="region" aria-label="People groups table" tabIndex="0" onKeyDown={scrollTableWithKeyboard}>
      <table className="people-table">
        <caption className="visually-hidden">Exact published document-currency amounts and document counts by company, document kind, creator classification and currency</caption>
        <thead><tr><th scope="col">Company</th><th scope="col">Document kind</th><th scope="col">Classification</th>
          <th scope="col">Currency</th><th scope="col">Amount (document currency)</th><th scope="col">Documents</th></tr></thead>
        <tbody>{rows.map((row) => <tr key={`${row.company_code}|${row.document_kind}|${row.currency_code}|${row.classification}`}>
          <th scope="row">{valueText(row.company_code)}</th><td>{valueText(row.document_kind)}</td>
          <td>{valueText(row.classification)}</td><td>{valueText(row.currency_code)}</td>
          <td className="amount">{row.amount_text === null || row.amount_text === undefined ? 'Not available' : String(row.amount_text)}</td>
          <td className="amount">{valueText(row.documents)}</td>
        </tr>)}</tbody>
      </table>
    </div>
  </>;
}

function AppliedScope({ view, data }) {
  const companies = view.companies === 'all' ? 'All accessible companies' : view.companies.split(',').join(', ');
  const dashboardDates = view.from && view.to ? `${view.from} to ${view.to}` : 'none selected';
  return (
    <section className="people-scope panel" aria-label="Applied scope">
      <p>Applied company scope: <strong>{companies}</strong></p>
      <p>The global dashboard date range ({dashboardDates}) does not filter this publication; each company&apos;s published period is shown in coverage.</p>
      {data && <p className="people-version">{data.version === null
        ? 'No row version was returned for this company scope. Publication state is unknown.'
        : `Data version ${data.version}`}</p>}
    </section>
  );
}

function Page({ view }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [reload, setReload] = useState(0);
  const [tab, setTab] = useState('overview');

  useEffect(() => {
    const controller = new AbortController();
    setData(null);
    setError(null);
    readSnapshot(view.companies, controller.signal).then((result) => {
      if (!controller.signal.aborted) setData(result);
    }).catch((failure) => {
      if (!controller.signal.aborted) setError(failure);
    });
    return () => controller.abort();
  }, [view, reload]);

  const versionChanged = isVersionConflict(error);
  const unavailable = data ? data.coverage.filter((row) => row.state !== 'available') : [];
  const status = error?.code === 'SourceNotPublished' ? <UnpublishedStatus /> : error && (
    <p role="alert" className="people-error">
      {versionChanged ? 'The publication version changed while this report was loading. Previous values are withheld. '
        : `People could not be loaded: ${error.message}. `}
      {versionChanged && <button type="button" onClick={() => setReload((value) => value + 1)}>Refresh report</button>}
    </p>
  );
  const loading = !data && !error ? <p role="status" className="people-status">Loading People aggregates…</p> : null;
  const hasRows = Boolean(data && (data.coverage.length > 0 || data.groups.length > 0));

  const overview = (
    <>
      <p className="people-note" role="note">
        <span className="people-synthetic">Synthetic calculation · not reconciled or certified to SAP</span>
        {' '}PR and PO documents are grouped by company, document kind, creator classification and document currency.
        Business classification figures are a floor; amounts stay in the document currency.
      </p>
      {status}
      {loading}
      {data && <>
        {hasRows && (
          <p className="people-summary">
            Coverage returned {data.coverage.length} company row(s); Groups returned {data.groups.length} group row(s)
            from the same publication version. No combined total is calculated here.
          </p>
        )}
        <section className="people-section" aria-labelledby="people-coverage-heading">
          <h2 id="people-coverage-heading">Coverage by company</h2>
          <CoverageTable rows={data.coverage} />
          {unavailable.length > 0 && <p className="people-warning">
            Classification is not available for {unavailable.map((row) => valueText(row.company_code)).join(', ')}.
            Only coverage counts are shown for {unavailable.length === 1 ? 'that company' : 'those companies'}; no zero class figures are inferred.
          </p>}
        </section>
      </>}
    </>
  );

  const rowsPanel = (
    <section className="people-section" aria-label="Rows">
      <h2>Groups by document kind, classification and currency</h2>
      {status}
      {loading}
      {data && <>
        <p className="people-legend">Amounts are shown exactly as published in the document currency. Rows are not rounded, converted, or summed across rows or currencies; no combined total is shown. Business classification figures are a floor: creators the identity map does not name as a person stay unclassified and are not counted in business.</p>
        {data.groups.length > 0 && (
          <p className="people-count">Showing {data.groups.length} group row(s) returned for this scope.</p>
        )}
        <GroupsTable rows={data.groups} />
      </>}
    </section>
  );

  const exportsPanel = (
    <section className="people-section" aria-label="Exports">
      <h2>Exports</h2>
      <p role="status" className="people-status">Exports are not available for People. The People service declares no export functions, so no CSV or Excel file can be produced from this screen.</p>
    </section>
  );

  return (
    <div className="people">
      <style>{styles}</style>
      <ReportFrame
        ariaLabel="People report"
        eyebrow="Procurement / report"
        definition="PR and PO documents grouped by company, document kind, creator classification and document currency. Business classification figures are a floor; amounts stay in the document currency."
        scopeBar={<AppliedScope view={view} data={data} />}
        headline={(
          <span className="txt">
            <span className="cap">People</span>
            <span className="big">—</span>
            <span className="cap">No single headline figure: exact amounts stay by company, document kind, classification and currency.</span>
          </span>
        )}
        tab={tab}
        onTabChange={setTab}
        overview={overview}
        rows={rowsPanel}
        exports={exportsPanel}
        footNote={data && data.version !== null
          ? <>Source: PeopleService · Version {data.version} · Read only · subject to reconciliation</>
          : 'Source: PeopleService · Read only · subject to reconciliation'}
      />
    </div>
  );
}

export default { id: 'people', title: 'People', order: 85, area: 'procurement', kind: 'report', Page };
