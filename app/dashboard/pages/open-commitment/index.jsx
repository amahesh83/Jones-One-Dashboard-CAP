import { UnpublishedStatus } from '../../report-status.jsx';
import { useEffect, useRef, useState } from 'react';
import { request, save, text } from '../../api.js';

const SERVICE = 'odata/v4/open-commitment/';
const PAGE_SIZE = 200;
const COLUMNS = ['version', 'company_code', 'category', 'basis', 'currency', 'open_commitment', 'line_count'];
const ORDER = ['company_code', 'basis', 'currency', 'category'];

function groupsUrl(companies, skip, version) {
  const expected = version === null ? '' : `&expected_version=${version}`;
  return `${SERVICE}Groups?companies=${encodeURIComponent(companies)}${expected}`
    + `&$select=${COLUMNS.join(',')}&$orderby=${ORDER.join(',')}&$top=${PAGE_SIZE}&$skip=${skip}`;
}

async function readGroups(companies, skip, version, signal) {
  const response = await fetch(groupsUrl(companies, skip, version), { signal });
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    throw Object.assign(new Error(body.error?.message ?? `Request failed (${response.status})`), {
      status: response.status, code: body.error?.code,
    });
  }
  const { value = [] } = await response.json();
  const rowVersion = version ?? value[0]?.version ?? null;
  if (value.some((group) => group.version !== rowVersion)) {
    throw Object.assign(new Error('The service returned groups from different versions.'), { code: 'VersionChanged' });
  }
  return { groups: value, version: rowVersion, more: value.length === PAGE_SIZE };
}

function scrollTableWithKeyboard(event) {
  if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
  event.preventDefault();
  event.currentTarget.scrollLeft += event.key === 'ArrowRight'
    ? Math.round(event.currentTarget.clientWidth * 0.8)
    : -Math.round(event.currentTarget.clientWidth * 0.8);
}

function GroupsTable({ groups }) {
  if (!groups.length) {
    return <p role="status" className="open-commitment-status">No Open Commitment groups were returned for this company scope.</p>;
  }
  return (
    <>
      <p className="open-commitment-table-hint">Focus and scroll this table horizontally to reach every column; use the arrow keys when it has focus.</p>
      <div className="open-commitment-table-wrap" role="region" aria-label="Open Commitment groups table" tabIndex="0" onKeyDown={scrollTableWithKeyboard}>
        <table className="open-commitment-table">
          <caption className="visually-hidden">Open Commitment groups as returned by the service</caption>
          <thead><tr>
            <th scope="col">Company</th><th scope="col">Category</th><th scope="col">Basis</th>
            <th scope="col">Currency</th><th scope="col">Open commitment</th><th scope="col">Lines</th>
          </tr></thead>
          <tbody>{groups.map((group) => (
            <tr key={`${group.company_code}|${group.category}|${group.basis}|${group.currency}`}>
              <th scope="row">{group.company_code}</th><td>{group.category}</td><td>{group.basis}</td>
              <td>{group.currency}</td><td className="amount">{group.open_commitment}</td>
              <td className="amount">{group.line_count}</td>
            </tr>
          ))}</tbody>
        </table>
      </div>
    </>
  );
}

function Exports({ companies, version, onError }) {
  async function download(format) {
    try {
      const response = await request(`${SERVICE}exportGroups(companies=${text(companies)},format='${format}',expected_version=${version})`);
      await save(response, `jod_open-commitment_v${version}.${format}`);
    } catch (failure) {
      onError(failure);
    }
  }
  return (
    <div className="open-commitment-exports" aria-label="Export Open Commitment groups">
      <button type="button" onClick={() => download('csv')}>Export CSV</button>
      <button type="button" onClick={() => download('xlsx')}>Export Excel</button>
    </div>
  );
}

function Page({ view }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [reload, setReload] = useState(0);
  const controllerRef = useRef(null);

  useEffect(() => {
    const controller = new AbortController();
    controllerRef.current = controller;
    setData(null);
    setError(null);
    setLoadingMore(false);
    readGroups(view.companies, 0, null, controller.signal).then((result) => {
      if (!controller.signal.aborted) setData(result);
    }).catch((failure) => {
      if (!controller.signal.aborted) setError(failure);
    });
    return () => {
      controller.abort();
      if (controllerRef.current === controller) controllerRef.current = null;
    };
  }, [view, reload]);

  async function loadMore() {
    const controller = controllerRef.current;
    if (!data?.more || loadingMore || !controller || controller.signal.aborted) return;
    setLoadingMore(true);
    setError(null);
    try {
      const next = await readGroups(view.companies, data.groups.length, data.version, controller.signal);
      if (!controller.signal.aborted) {
        setData((current) => current && current.version === next.version
          ? { ...current, groups: [...current.groups, ...next.groups], more: next.more }
          : current);
      }
    } catch (failure) {
      if (!controller.signal.aborted) {
        setError(failure);
        if (failure.code === 'VersionChanged') {
          setData(null);
          controller.abort();
        }
      }
    } finally {
      if (!controller.signal.aborted) setLoadingMore(false);
    }
  }

  function handleError(failure) {
    setError(failure);
    if (failure.code === 'VersionChanged') {
      controllerRef.current?.abort();
      setData(null);
    }
  }

  const versionChanged = error?.code === 'VersionChanged';
  const appliedCompanies = view.companies === 'all' ? 'All accessible companies' : view.companies.split(',').join(', ');
  return (
    <section className="open-commitment" aria-label="Open Commitment report">
      <div className="open-commitment-intro">
        <p className="eyebrow">PURCHASE ORDERS</p>
        <p className="open-commitment-synthetic">Synthetic calculation · not reconciled or certified to SAP</p>
        <p>The global dashboard date range does not filter these groups.</p>
        <p>Applied company scope: <strong>{appliedCompanies}</strong></p>
      </div>
      {error?.code === 'SourceNotPublished' ? <UnpublishedStatus /> : error && <p role="alert" className="open-commitment-error">
        {versionChanged ? 'The data version changed while this report was loading or exporting. Previous values are withheld. ' : `Open Commitment groups could not be loaded: ${error.message}. `}
        {versionChanged && <button type="button" onClick={() => setReload((value) => value + 1)}>Refresh report</button>}
      </p>}
      {!data && !error && <p role="status" className="open-commitment-status">Loading Open Commitment groups…</p>}
      {data && <>
        <p className="open-commitment-version">{data.version === null ? 'No group version was returned for this scope.' : `Data version ${data.version}`}</p>
        <GroupsTable groups={data.groups} />
        {data.more && <button className="open-commitment-more" type="button" onClick={loadMore} disabled={loadingMore}>
          {loadingMore ? 'Loading groups…' : 'More groups'}
        </button>}
        {loadingMore && <p role="status" className="open-commitment-status">Loading more Open Commitment groups…</p>}
        {data.version !== null && <Exports companies={view.companies} version={data.version} onError={handleError} />}
      </>}
    </section>
  );
}

export default { id: 'open-commitment', title: 'Open Commitment', order: 30, area: 'procurement', kind: 'report', Page };
