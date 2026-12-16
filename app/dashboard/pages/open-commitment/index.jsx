import { ReportFrame } from '../../report-frame.jsx';
import { UnpublishedStatus } from '../../report-status.jsx';
import { useEffect, useRef, useState } from 'react';
import { request, save, text } from '../../api.js';
import styles from './styles.js';

// Open Commitment inside ReportFrame: the company/basis/currency chart and the
// first loaded groups on Overview, the full paged groups on Rows, and the
// exports on their own tab. The Groups read, its version pinning and its
// 200-row paging are unchanged; a chart bar only adds a server $filter slice
// (company_code, basis, currency and category are Groups fields) pinned to the
// version already on screen. The snapshot groups stay untouched while a slice
// is shown, so clearing the slice simply returns to them. No figure is summed
// or converted in the browser: bars scale within one company, basis and
// currency series, and every exact amount is labelled.
const SERVICE = 'odata/v4/open-commitment/';
const PAGE_SIZE = 200;
const PREVIEW_ROWS = 10;
const COLUMNS = ['version', 'company_code', 'category', 'basis', 'currency', 'open_commitment', 'line_count'];
const ORDER = ['company_code', 'basis', 'currency', 'category'];

function sliceFilter(slice) {
  const literal = (value) => `'${String(value).replaceAll("'", "''")}'`;
  return [
    `company_code eq ${literal(slice.company_code)}`,
    `basis eq ${literal(slice.basis)}`,
    `currency eq ${literal(slice.currency)}`,
    `category eq ${literal(slice.category)}`,
  ].join(' and ');
}

function groupsUrl(companies, skip, version, slice = null) {
  const expected = version === null ? '' : `&expected_version=${version}`;
  const filter = slice ? `&$filter=${encodeURIComponent(sliceFilter(slice))}` : '';
  return `${SERVICE}Groups?companies=${encodeURIComponent(companies)}${expected}`
    + `&$select=${COLUMNS.join(',')}&$orderby=${ORDER.join(',')}&$top=${PAGE_SIZE}&$skip=${skip}${filter}`;
}

async function readGroups(companies, skip, version, signal, slice = null) {
  const response = await fetch(groupsUrl(companies, skip, version, slice), { signal });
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

function CompanyChart({ groups, more, version, onSlice }) {
  if (version === null) return null;
  if (!groups.length) {
    return <section className="open-commitment-chart" aria-label="Open commitment chart">
      <h2 className="open-commitment-chart-title">Open commitment by company</h2>
      <p role="status">No groups were returned; no chart is drawn and no zero amount is inferred.</p>
    </section>;
  }

  const allSeries = companySeries(groups);
  const incomplete = more ? allSeries.pop() : null;
  const preview = allSeries.slice(0, 6);
  const beyondPreview = allSeries.length > preview.length;
  return <section className="open-commitment-chart" aria-label="Open commitment chart">
    <h2 className="open-commitment-chart-title">Open commitment by company</h2>
    <div className="legend open-commitment-chart-legend" aria-label="Bar colours">
      <div><span className="dot" aria-hidden="true" />Open commitment</div>
      <div><span className="dot" aria-hidden="true" />Negative amount</div>
    </div>
    <p className="open-commitment-chart-note">Version {version}. Showing up to six complete company, basis and currency series from the currently loaded Groups rows. Bars compare categories within one currency only; each series uses its own relative scale, and the exact signed amount and line count appear beside every bar. Exact values for every loaded group are in the table below; unrequested rows are not represented.</p>
    {incomplete && <p className="open-commitment-chart-note">The final loaded series is omitted while more Groups may exist, because it could continue on the next page.</p>}
    {beyondPreview && <p className="open-commitment-chart-note">Additional complete loaded series are omitted from this compact preview and remain in the exact table.</p>}
    {!preview.length && <p role="status">No complete series is shown yet. Load more Groups to determine the final series boundary.</p>}
    <div className="open-commitment-chart-series-list">
      {preview.map((series) => {
        const values = series.rows.map((row) => parseAmountUnits(row.open_commitment));
        if (values.some((value) => value === null)) {
          return <p key={series.key} role="status">Chart unavailable for one series because a returned amount is not an exact decimal string.</p>;
        }
        const maximum = values.reduce((largest, value) => absolute(value) > largest ? absolute(value) : largest, 0n);
        const label = [series.company_code, series.basis, series.currency].join(' · ');
        return <figure className="open-commitment-chart-series" key={series.key}>
          <figcaption>{label}</figcaption>
          <ul>{series.rows.map((row, index) => {
            const units = values[index];
            const ariaLabel = `Filter rows: ${series.company_code}, ${series.basis} basis, ${series.currency}, ${row.category} category, open commitment ${row.open_commitment} ${series.currency}, ${row.line_count} lines. Filter rows by this company, basis, currency and category.`;
            return (
              <li className="open-commitment-chart-row" key={row.category}>
                <span className="open-commitment-chart-category">{row.category}</span>
                <button
                  type="button"
                  className="open-commitment-chart-bar-button"
                  aria-label={ariaLabel}
                  title={ariaLabel}
                  onClick={() => onSlice({
                    company_code: series.company_code,
                    basis: series.basis,
                    currency: series.currency,
                    category: row.category,
                    label: `${series.company_code} · ${series.basis} · ${series.currency} · ${row.category}`,
                  })}
                >
                  <span className="open-commitment-chart-track" aria-hidden="true">
                    <span
                      className={`open-commitment-chart-bar${units < 0n ? ' negative' : ''}`}
                      style={{ width: percentWidth(units, maximum), minWidth: units === 0n ? '0px' : '1px' }}
                    />
                  </span>
                </button>
                <span className="open-commitment-chart-amount">{row.open_commitment} {row.currency}</span>
              </li>
            );
          })}</ul>
        </figure>;
      })}
    </div>
  </section>;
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
  const [tab, setTab] = useState('overview');
  const [slice, setSlice] = useState(null);
  const [sliceRows, setSliceRows] = useState(null);
  const [sliceMore, setSliceMore] = useState(false);
  const [sliceLoading, setSliceLoading] = useState(false);
  const controllerRef = useRef(null);
  const sliceControllerRef = useRef(null);
  const effectiveSlice = slice && slice.companies === view.companies ? slice : null;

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

  function handleError(failure) {
    setError(failure);
    if (failure.code === 'VersionChanged') {
      controllerRef.current?.abort();
      setData(null);
    }
  }

  // A chart slice re-queries Groups on the server with a $filter, pinned to
  // the version on screen. The snapshot groups in `data` stay untouched, so
  // clearing the slice (or changing company scope) simply returns to them.
  useEffect(() => {
    if (!effectiveSlice) {
      setSliceRows(null);
      setSliceMore(false);
      setSliceLoading(false);
      return undefined;
    }
    const controller = new AbortController();
    sliceControllerRef.current = controller;
    // A new slice must never render the previous slice's rows under its chip:
    // drop slice-scoped rows before the fetch starts so the loading state shows.
    setSliceRows(null);
    setSliceMore(false);
    setSliceLoading(true);
    setError(null);
    readGroups(view.companies, 0, effectiveSlice.version, controller.signal, effectiveSlice).then((result) => {
      if (!controller.signal.aborted) {
        setSliceRows(result.groups);
        setSliceMore(result.more);
      }
    }).catch((failure) => {
      if (!controller.signal.aborted) {
        setSlice(null);
        setSliceRows(null);
        handleError(failure);
      }
    }).finally(() => {
      if (!controller.signal.aborted) setSliceLoading(false);
    });
    return () => {
      controller.abort();
      if (sliceControllerRef.current === controller) sliceControllerRef.current = null;
    };
  }, [effectiveSlice]);

  async function loadMore() {
    const controller = controllerRef.current;
    if (effectiveSlice) {
      if (!sliceMore || sliceLoading || sliceRows === null || !controller || controller.signal.aborted) return;
      setSliceLoading(true);
      setError(null);
      try {
        const next = await readGroups(view.companies, sliceRows.length, effectiveSlice.version, controller.signal, effectiveSlice);
        if (!controller.signal.aborted) {
          setSliceRows((current) => (current ? [...current, ...next.groups] : current));
          setSliceMore(next.more);
        }
      } catch (failure) {
        if (!controller.signal.aborted) {
          setSlice(null);
          setSliceRows(null);
          handleError(failure);
        }
      } finally {
        if (!controller.signal.aborted) setSliceLoading(false);
      }
      return;
    }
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

  function applySlice(partial) {
    if (data?.version === null || data?.version === undefined) return;
    // Clear the previous slice's rows synchronously with the new slice so the
    // first render under the new chip is the loading state, never stale rows.
    setSliceRows(null);
    setSliceMore(false);
    setSliceLoading(true);
    setSlice({ ...partial, version: data.version, companies: view.companies });
    setTab('rows');
  }

  function onSliceChange(next) {
    setSlice(next);
    if (!next) {
      setSliceRows(null);
      setSliceMore(false);
      setSliceLoading(false);
    }
  }

  const versionChanged = error?.code === 'VersionChanged';
  const appliedCompanies = view.companies === 'all' ? 'All accessible companies' : view.companies.split(',').join(', ');
  const status = error?.code === 'SourceNotPublished' ? <UnpublishedStatus /> : error && <p role="alert" className="open-commitment-error">
    {versionChanged ? 'The data version changed while this report was loading or exporting. Previous values are withheld. ' : `Open Commitment groups could not be loaded: ${error.message}. `}
    {versionChanged && <button type="button" onClick={() => { setSlice(null); setSliceRows(null); setReload((value) => value + 1); }}>Refresh report</button>}
  </p>;
  const scopeBar = (
    <section className="open-commitment-intro" aria-label="Applied scope">
      <p className="open-commitment-synthetic">Synthetic calculation · not reconciled or certified to SAP</p>
      <p>The global dashboard date range does not filter these groups.</p>
      <p>Applied company scope: <strong>{appliedCompanies}</strong></p>
      {data && <p className="open-commitment-version">{data.version === null ? 'No group version was returned for this scope.' : `Data version ${data.version}`}</p>}
    </section>
  );
  const overview = (
    <>
      {status}
      {!data && !error && <p role="status" className="open-commitment-status">Loading Open Commitment groups…</p>}
      {data && <>
        <CompanyChart groups={data.groups} more={data.more} version={data.version}
          onSlice={(partial) => applySlice(partial)} />
        <p className="open-commitment-table-hint">Showing the first {PREVIEW_ROWS} loaded groups; the Rows tab shows every loaded group.</p>
        <GroupsTable groups={data.groups.slice(0, PREVIEW_ROWS)} />
        <button className="open-commitment-more" type="button" onClick={() => setTab('rows')}>View full rows table</button>
      </>}
    </>
  );
  const rowsPanel = (
    <>
      {status}
      {!data && !error && <p role="status" className="open-commitment-status">Loading Open Commitment groups…</p>}
      {data && (effectiveSlice && sliceLoading && sliceRows === null
        ? <p role="status" className="open-commitment-status">Loading filtered groups…</p>
        : <>
          <GroupsTable groups={effectiveSlice ? (sliceRows ?? []) : data.groups} />
          {(effectiveSlice ? sliceMore : data.more) && <button className="open-commitment-more" type="button" onClick={loadMore} disabled={loadingMore || sliceLoading}>
            {loadingMore || sliceLoading ? 'Loading groups…' : 'More groups'}
          </button>}
          {loadingMore && <p role="status" className="open-commitment-status">Loading more Open Commitment groups…</p>}
          {sliceLoading && sliceRows !== null && <p role="status" className="open-commitment-status">Loading more filtered groups…</p>}
        </>)}
    </>
  );
  const exportsPanel = (
    <>
      {status}
      {!data && !error && <p role="status" className="open-commitment-status">Loading Open Commitment groups…</p>}
      {data?.version !== null && data?.version !== undefined && <>
        <p className="open-commitment-table-hint">Exports cover the full company scope above. A Rows slice does not change the export.</p>
        <Exports companies={view.companies} version={data.version} onError={handleError} />
      </>}
      {data && data.version === null && <p role="status" className="open-commitment-status">Exports are available when a group version is returned for this scope.</p>}
    </>
  );

  return (
    <>
      <style>{styles}</style>
      <ReportFrame
        ariaLabel="Open Commitment report"
        eyebrow="Procurement / report"
        definition="Remaining PO obligation after received and invoiced progress, floored per line before grouping. Currency bases stay separate."
        scopeBar={scopeBar}
        headline={(
          <span className="txt">
            <span className="cap">Open commitment</span>
            <span className="big">—</span>
            <span className="cap">Figures stay separate by company, basis, currency and category in the groups below; no combined total is calculated.</span>
          </span>
        )}
        tab={tab}
        onTabChange={setTab}
        slice={effectiveSlice}
        onSliceChange={onSliceChange}
        sliceLabel={effectiveSlice?.label}
        filterBar={effectiveSlice ? (
          <span className="open-commitment-slice-note">Rows are filtered on the server by company, basis, currency and category.</span>
        ) : null}
        overview={overview}
        rows={rowsPanel}
        exports={exportsPanel}
        footNote={data && data.version !== null
          ? <>Source: OpenCommitmentService · Coverage: the applied company scope · Version {data.version} · Read only · subject to reconciliation</>
          : 'Source: OpenCommitmentService · Coverage: the applied company scope · Read only · subject to reconciliation'}
      />
    </>
  );
}

export default { id: 'open-commitment', title: 'Open Commitment', order: 30, area: 'procurement', kind: 'report', Page };
