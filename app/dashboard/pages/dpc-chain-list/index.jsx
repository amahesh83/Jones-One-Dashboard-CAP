// The chain-level list behind the Down Payment Chains summary: every published chain of the live version,
// paged, with its separate period measures and Certified running total. Reads are pinned to the version the
// first page returned, so a publication mid-read withholds the rows instead of mixing two versions.
import { UnpublishedStatus } from '../../report-status.jsx';
import { useEffect, useRef, useState } from 'react';
import { request, save, text } from '../../api.js';
import styles from './styles.js';

const SERVICE = 'odata/v4/down-payment-chains/';
const PAGE_SIZE = 200;
const FIELDS = ['version', 'company_code', 'currency', 'chain_id', 'purchase_order', 'purchase_order_item',
  'vendor_code', 'flags', 'certified_period', 'certified_running_total', 'awaiting_release', 'released', 'payable',
  'retention_held', 'paid', 'still_to_pay', 'contributing_row_keys'];
const ORDER = 'company_code,currency,chain_id';
const IDENTITY = ['company_code', 'currency', 'chain_id'];
const MEASURES = [
  ['certified_period', 'Certified this period'],
  ['certified_running_total', 'Certified running total'],
  ['awaiting_release', 'Awaiting release'],
  ['released', 'Released'],
  ['payable', 'Payable'],
  ['retention_held', 'Retention held'],
  ['paid', 'Paid'],
  ['still_to_pay', 'Still to pay'],
];

function chainUrl(companies, skip, version) {
  const expected = version === null ? '' : `&expected_version=${version}`;
  return `${SERVICE}Chains?companies=${encodeURIComponent(companies)}${expected}`
    + `&$select=${FIELDS.join(',')}&$orderby=${ORDER}&$top=${PAGE_SIZE}&$skip=${skip}`;
}

function conflict(message) {
  return Object.assign(new Error(message), { code: 'VersionChanged' });
}

async function readPage(companies, skip, version, signal) {
  const response = await fetch(chainUrl(companies, skip, version), { signal });
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    throw Object.assign(new Error(body.error?.message ?? `Request failed (${response.status})`), {
      status: response.status, code: body.error?.code,
    });
  }
  const { value = [] } = await response.json();
  if (!Array.isArray(value)) throw new Error('The service returned an invalid chain response.');
  const rowVersion = version ?? value[0]?.version ?? null;
  if ((value.length && rowVersion === null) || value.some((row) => row.version !== rowVersion)) {
    throw conflict('Chain rows did not come from one known version.');
  }
  return { rows: value, version: rowVersion, more: value.length === PAGE_SIZE };
}

// A chain is identified by its company, currency and chain id. A row without them, or the same identity twice,
// must not be presented as two chains or as a complete list.
function identityProblems(rows) {
  const seen = new Map();
  const missing = [];
  const duplicates = new Set();
  for (const row of rows) {
    const blank = IDENTITY.filter((field) => row[field] === null || row[field] === undefined || String(row[field]).trim() === '');
    if (!row.purchase_order) blank.push('purchase_order');
    if (blank.length) missing.push(blank.join(', '));
    const key = IDENTITY.map((field) => String(row[field])).join('|');
    if (seen.has(key)) duplicates.add(key);
    seen.set(key, true);
  }
  return { missing, duplicates: [...duplicates] };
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

function ChainTable({ rows }) {
  if (!rows.length) {
    return <p role="status" className="dpcl-status">No chain rows were returned for this company scope. Absence does not establish zero
      and does not show that nothing awaits release.</p>;
  }
  return <div className="dpcl-table-wrap" role="region" aria-label="Down Payment Chain List table" tabIndex="0"
    onKeyDown={scrollTableWithKeyboard}>
    <table className="dpcl-table">
      <caption className="visually-hidden">Exact returned chain rows with their period measures, separate Certified running total,
        flags and contributing segment keys</caption>
      <thead><tr><th scope="col">Company</th><th scope="col">Currency</th><th scope="col">Chain</th>
        <th scope="col">Purchase order</th><th scope="col">PO item</th><th scope="col">Vendor code</th>
        {MEASURES.map(([, label]) => <th scope="col" key={label}>{label}</th>)}
        <th scope="col">Flags</th><th scope="col">Row keys</th></tr></thead>
      <tbody>{rows.map((row, index) => <tr key={`${IDENTITY.map((field) => String(row[field])).join('|')}|${index}`}>
        <th scope="row">{valueText(row.company_code)}</th><td>{valueText(row.currency)}</td>
        <td>{valueText(row.chain_id)}</td><td>{valueText(row.purchase_order)}</td>
        <td>{valueText(row.purchase_order_item)}</td><td>{valueText(row.vendor_code)}</td>
        {MEASURES.map(([key]) => <td className="dpcl-number" key={key}>{valueText(row[key])}</td>)}
        <td><details><summary>Show flags</summary><code>{valueText(row.flags)}</code></details></td>
        <td><details><summary>Show row keys</summary><code>{valueText(row.contributing_row_keys)}</code></details></td>
      </tr>)}</tbody>
    </table>
  </div>;
}

function Exports({ companies, version, generation, onError, onStart }) {
  async function download(format) {
    const started = generation;
    onStart();
    try {
      const response = await request(`${SERVICE}exportChains(companies=${text(companies)},format='${format}',expected_version=${version})`);
      await save(response, `jod_down-payment-chains_v${version}.${format}`);
    } catch (failure) { onError(failure, started); }
  }
  return <div className="dpcl-exports" role="group" aria-label="Export Down Payment Chain List">
    <span>Chains</span>
    <button type="button" onClick={() => download('csv')}>CSV</button>
    <button type="button" onClick={() => download('xlsx')}>Excel</button>
  </div>;
}

function Page({ view }) {
  const [data, setData] = useState(null);
  const [failure, setFailure] = useState(null);
  const [identity, setIdentity] = useState(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [reload, setReload] = useState(0);
  const controllerRef = useRef(null);
  const generationRef = useRef(0);

  useEffect(() => {
    generationRef.current += 1;
    const controller = new AbortController();
    controllerRef.current = controller;
    setData(null); setFailure(null); setIdentity(null); setLoadingMore(false);
    readPage(view.companies, 0, null, controller.signal).then((result) => {
      if (controller.signal.aborted) return;
      setIdentity(identityProblems(result.rows));
      setData(result);
    }).catch((error) => {
      if (!controller.signal.aborted) {
        if (isVersionConflict(error)) generationRef.current += 1;
        setFailure({ error, kind: 'load' }); setData(null);
      }
    });
    return () => {
      controller.abort();
      if (controllerRef.current === controller) controllerRef.current = null;
    };
  }, [view, reload]);

  // A conflict or an unpublished source withdraws the loaded rows and the exports. Any other export failure keeps
  // the rows that were loaded from this version, so a failed download cannot hide a valid list.
  function handleError(error, kind, generation = generationRef.current) {
    if (generation !== generationRef.current) return;
    if (isVersionConflict(error) || error?.code === 'SourceNotPublished') {
      generationRef.current += 1;
      controllerRef.current?.abort();
      setData(null);
    }
    setFailure({ error, kind });
  }

  async function loadMore() {
    const controller = controllerRef.current;
    if (!data || data.version === null || !data.more || loadingMore || !controller || controller.signal.aborted) return;
    const started = generationRef.current;
    setLoadingMore(true); setFailure(null);
    try {
      const next = await readPage(view.companies, data.rows.length, data.version, controller.signal);
      if (controller.signal.aborted || started !== generationRef.current) return;
      const rows = [...data.rows, ...next.rows];
      setIdentity(identityProblems(rows));
      setData((current) => (!current || current.version !== next.version
        ? current : { ...current, rows, more: next.more }));
    } catch (error) {
      if (!controller.signal.aborted) handleError(error, 'page', started);
    } finally {
      if (!controller.signal.aborted && started === generationRef.current) setLoadingMore(false);
    }
  }

  function refresh() { generationRef.current += 1; setReload((value) => value + 1); }

  const unpublished = failure?.error?.code === 'SourceNotPublished';
  const versionChanged = isVersionConflict(failure?.error);
  const companies = view.companies === 'all' ? 'All accessible companies' : view.companies.split(',').join(', ');
  const dates = view.from && view.to ? `${view.from} to ${view.to}` : 'none selected';
  return <section className="dpcl-page" aria-label="Down Payment Chain List">
    <style>{styles}</style>
    <div className="dpcl-intro">
      <p className="eyebrow">DOWN PAYMENT CHAINS</p>
      <p className="dpcl-synthetic">Synthetic list · source mapping unverified · not reconciled or certified to SAP</p>
      <p>Dashboard dates ({dates}) are not applied. Each row is one published chain of the live version, with its own
        period measures; the Certified running total is shown separately and is not added to them.</p>
      <p>Vendor codes are shown. Vendor and company names follow the role rule and are not requested by this list.</p>
      <p>Applied company scope: <strong>{companies}</strong></p>
    </div>
    {unpublished && <div className="dpcl-unpublished">
      <UnpublishedStatus />
      {failure.kind !== 'load' && <button type="button" onClick={refresh}>Refresh list</button>}
    </div>}
    {failure && !unpublished && <p role="alert" className="dpcl-error">
      {versionChanged
        ? 'The publication version changed while this chain list was loading, paging, or exporting. Previous rows and export actions are withheld. '
        : failure.kind === 'export'
          ? `The export failed: ${failure.error.message}. The rows loaded from this version remain displayed. `
          : failure.kind === 'page'
            ? `The next page of chains could not be loaded: ${failure.error.message}. The rows already loaded remain displayed. `
            : `The chain list could not be loaded: ${failure.error.message}. `}
      {versionChanged ? <button type="button" onClick={refresh}>Refresh list</button>
        : failure.kind === 'export' ? <button type="button" onClick={() => setFailure(null)}>Dismiss</button>
          : <button type="button" onClick={refresh}>Retry list</button>}
    </p>}
    {!data && !failure && <p role="status" className="dpcl-status">Loading Down Payment Chain List…</p>}
    {data && <>
      <p className="dpcl-version">{data.version === null
        ? 'No row version was returned for this company scope; publication status and versioned exports are unknown.'
        : `Data version ${data.version} · first page bounded to ${PAGE_SIZE} rows`}</p>
      <p className="dpcl-count">{data.rows.length
        ? `${data.rows.length} chain${data.rows.length === 1 ? '' : 's'} currently loaded; not a total.`
        : 'No rows currently loaded; absence does not establish zero.'}</p>
      {identity && (identity.missing.length > 0 || identity.duplicates.length > 0) && <p role="status" className="dpcl-warning">
        The service returned rows without a complete, unique chain identity
        {identity.missing.length ? ` (${identity.missing.length} row${identity.missing.length === 1 ? '' : 's'} missing
          ${[...new Set(identity.missing)].join('; ')})` : ''}
        {identity.duplicates.length ? ` (repeated chain${identity.duplicates.length === 1 ? '' : 's'} ${identity.duplicates.join(', ')})` : ''}.
        The rows are shown as returned; the list may be incomplete or mixed.
      </p>}
      <p className="dpcl-table-hint">On narrow screens, focus the table and use the arrow keys to reach every column.</p>
      <ChainTable rows={data.rows} />
      {data.version !== null && data.more && <button className="dpcl-more" type="button" onClick={loadMore} disabled={loadingMore}>
        {loadingMore ? 'Loading chains…' : 'More chains'}</button>}
      {loadingMore && <p role="status" className="dpcl-status">Loading more chain rows…</p>}
      {data.version !== null && data.rows.length > 0 && <Exports companies={view.companies} version={data.version}
        generation={generationRef.current} onStart={() => setFailure(null)}
        onError={(error, started) => handleError(error, 'export', started)} />}
    </>}
  </section>;
}

export default { id: 'dpc-chain-list', title: 'Down Payment Chain List', order: 81, area: 'projects', kind: 'report', Page };
