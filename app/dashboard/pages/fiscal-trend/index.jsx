import { ReportFrame } from '../../report-frame.jsx';
import { calculationLines, notesFor } from '../../report-notes.js';
import { UnpublishedStatus } from '../../report-status.jsx';
import { useEffect, useRef, useState } from 'react';
import { text } from '../../api.js';
import styles from './styles.js';

const SERVICE = 'odata/v4/fiscal-periods/';
const FISCAL_TREND_NOTES = notesFor('fiscal-trend');
const PAGE_SIZE = 200;
const COLUMNS = [
  'version', 'company_code', 'fiscal_year', 'fiscal_period', 'basis', 'currency', 'origin', 'total', 'lines',
];
const ORDER = ['company_code', 'fiscal_year', 'fiscal_period', 'basis', 'currency', 'origin'];

function collectionUrl(companies, filters, skip, version) {
  const expected = version === null ? '' : `&expected_version=${version}`;
  const predicates = [];
  if (filters.year) predicates.push(`fiscal_year eq '${filters.year}'`);
  if (filters.basis !== 'ALL') predicates.push(`basis eq '${filters.basis}'`);
  const where = predicates.length ? `&$filter=${encodeURIComponent(predicates.join(' and '))}` : '';
  return `${SERVICE}Periods?companies=${encodeURIComponent(companies)}${expected}`
    + `&$select=${COLUMNS.join(',')}&$orderby=${ORDER.join(',')}&$top=${PAGE_SIZE}&$skip=${skip}${where}`;
}

async function readPage(companies, filters, skip, version, signal) {
  const response = await fetch(collectionUrl(companies, filters, skip, version), { signal });
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    throw Object.assign(new Error(body.error?.message ?? `Request failed (${response.status})`), {
      status: response.status, code: body.error?.code,
    });
  }
  const { value = [] } = await response.json();
  const rowVersion = version ?? value[0]?.version ?? null;
  if (value.some((row) => row.version !== rowVersion)) {
    throw Object.assign(new Error('The service returned fiscal periods from different versions.'), { code: 'VersionChanged' });
  }
  return { rows: value, version: rowVersion, more: value.length === PAGE_SIZE };
}

function amountMagnitude(amount, scale) {
  const match = /^(-?)(\d+)(?:\.(\d+))?$/.exec(String(amount));
  if (!match) return 0n;
  return BigInt(`${match[2]}${(match[3] ?? '').padEnd(scale, '0')}`);
}

function periodLabel(row) {
  return `${row.fiscal_year} / ${String(row.fiscal_period).padStart(2, '0')}`;
}

function periodsWithBoundedGaps(periods) {
  const sorted = [...periods].sort((left, right) => left.fiscal_year.localeCompare(right.fiscal_year)
    || left.fiscal_period - right.fiscal_period);
  const result = [];
  for (let index = 0; index < sorted.length; index += 1) {
    const current = sorted[index];
    result.push(current);
    const next = sorted[index + 1];
    if (!next || next.fiscal_year !== current.fiscal_year) continue;
    for (let fiscalPeriod = current.fiscal_period + 1; fiscalPeriod < next.fiscal_period; fiscalPeriod += 1) {
      result.push({ fiscal_year: current.fiscal_year, fiscal_period: fiscalPeriod, unknown: true });
    }
  }
  return result;
}

function seriesFor(rows) {
  const groups = new Map();
  const periodsByCompany = new Map();
  for (const row of rows) {
    const groupKey = [row.company_code, row.basis, row.currency, row.origin].join('|');
    const group = groups.get(groupKey) ?? { company_code: row.company_code, basis: row.basis,
      currency: row.currency, origin: row.origin, rows: [] };
    group.rows.push(row);
    groups.set(groupKey, group);
    const companyPeriods = periodsByCompany.get(row.company_code) ?? new Map();
    companyPeriods.set(`${row.fiscal_year}|${row.fiscal_period}`, row);
    periodsByCompany.set(row.company_code, companyPeriods);
  }
  return [...groups.values()].map((group) => {
    group.rows.sort((left, right) => left.fiscal_year.localeCompare(right.fiscal_year)
      || left.fiscal_period - right.fiscal_period);
    group.periods = periodsWithBoundedGaps([...(periodsByCompany.get(group.company_code)?.values() ?? [])]);
    const scales = group.rows.map(({ total }) => String(total).split('.')[1]?.length ?? 0);
    const scale = Math.max(0, ...scales);
    const magnitudes = group.rows.map(({ total }) => amountMagnitude(total, scale));
    group.maxMagnitude = magnitudes.reduce((largest, value) => value > largest ? value : largest, 0n);
    group.widths = new Map(group.rows.map((row, index) => {
      const magnitude = magnitudes[index];
      const width = group.maxMagnitude > 0n ? Number(magnitude * 5000n / group.maxMagnitude) / 100 : 0;
      return [`${row.fiscal_year}|${row.fiscal_period}`, width];
    }));
    group.byPeriod = new Map(group.rows.map((row) => [`${row.fiscal_year}|${row.fiscal_period}`, row]));
    return group;
  });
}

function SeriesChart({ group }) {
  const basis = group.basis === 'LOCAL' ? 'Local' : 'Document';
  const origin = group.origin === 'NON_PO' ? 'No PO' : group.origin;
  return (
    <article className="fiscal-trend-series">
      <h3>{group.company_code} <span aria-hidden="true">·</span> {basis} · {group.currency} · {origin}</h3>
      <div className="fiscal-trend-bars" role="group"
        aria-label={`Returned fiscal period amounts for ${group.company_code}, ${basis} basis, ${group.currency}, ${origin}`}>
        {group.periods.map((period) => {
          const key = `${period.fiscal_year}|${period.fiscal_period}`;
          const row = group.byPeriod.get(key);
          if (!row || period.unknown) {
            return <div className="fiscal-trend-bar-row fiscal-trend-gap" key={key}>
              <span>{periodLabel(period)}</span><span className="fiscal-trend-gap-label">No row returned · unknown</span>
            </div>;
          }
          const negative = String(row.total).startsWith('-') && row.total !== '0';
          return (
            <div className="fiscal-trend-bar-row" key={key}>
              <span>{periodLabel(row)}</span>
              <span className="fiscal-trend-track" aria-hidden="true">
                <span className={`fiscal-trend-fill${negative ? ' negative' : ''}`}
                  style={{ width: `${group.widths.get(key)}%` }} />
              </span>
              <span className="fiscal-trend-amount">{row.total} {row.currency}</span>
            </div>
          );
        })}
      </div>
    </article>
  );
}

function PeriodTable({ rows }) {
  function scrollWithKeyboard(event) {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    event.currentTarget.scrollLeft += event.key === 'ArrowRight'
      ? Math.round(event.currentTarget.clientWidth * 0.8)
      : -Math.round(event.currentTarget.clientWidth * 0.8);
  }

  return (
    <div className="fiscal-trend-table-wrap" role="region" aria-label="Exact fiscal period rows" tabIndex="0" onKeyDown={scrollWithKeyboard}>
      <table className="fiscal-trend-table">
        <caption>Published fiscal period rows. Amounts remain separate by company, basis, currency and origin.</caption>
        <thead><tr>
          <th scope="col">Company</th><th scope="col">Fiscal year</th><th scope="col">Period</th>
          <th scope="col">Basis</th><th scope="col">Currency</th><th scope="col">Origin</th>
          <th scope="col">Amount</th><th scope="col">Lines</th>
        </tr></thead>
        <tbody>{rows.map((row) => (
          <tr key={`${row.version}|${row.company_code}|${row.fiscal_year}|${row.fiscal_period}|${row.basis}|${row.currency}|${row.origin}`}>
            <th scope="row">{row.company_code}</th><td>{row.fiscal_year}</td><td>{row.fiscal_period}</td>
            <td>{row.basis}</td><td>{row.currency}</td><td>{row.origin}</td>
            <td className="amount">{row.total}</td><td className="amount">{row.lines}</td>
          </tr>
        ))}</tbody>
      </table>
    </div>
  );
}

function AppliedScope({ view, data }) {
  const companies = view.companies === 'all' ? 'All accessible companies' : view.companies.split(',').join(', ');
  return (
    <section className="fiscal-trend-scope panel" aria-label="Applied scope">
      <p><strong>Company scope:</strong> {companies}</p>
      <p><strong>Posting dates:</strong> Not applied — fiscal period totals are not filtered by posting date.</p>
      {data?.version !== null && data?.version !== undefined && (
        <span className="fiscal-trend-version">Fiscal periods version {data.version}</span>
      )}
    </section>
  );
}

function Export({ view, version, onError }) {
  const controllers = useRef(new Set());

  useEffect(() => () => {
    controllers.current.forEach((controller) => controller.abort());
    controllers.current.clear();
  }, []);

  async function download(format) {
    const controller = new AbortController();
    controllers.current.add(controller);
    try {
      const response = await fetch(`${SERVICE}exportPeriods(companies=${text(view.companies)},format='${format}',`
        + `expected_version=${version})`, { signal: controller.signal });
      if (!response.ok) {
        const body = await response.json().catch(() => ({}));
        throw Object.assign(new Error(body.error?.message ?? `Request failed (${response.status})`), {
          status: response.status, code: body.error?.code,
        });
      }
      const blob = await response.blob();
      if (controller.signal.aborted) return;
      const link = document.createElement('a');
      link.href = URL.createObjectURL(blob);
      link.download = `jod_fiscal-periods_v${version}.${format}`;
      link.click();
      URL.revokeObjectURL(link.href);
    } catch (failure) {
      if (!controller.signal.aborted) onError(failure);
    } finally {
      controllers.current.delete(controller);
    }
  }

  return (
    <section aria-label="Exports">
      <h2>Exports</h2>
      <p className="fiscal-trend-export-note">Exports cover the current applied company scope and data version {version}.
        The fiscal-year and amount-basis filters on this page do not change the export.</p>
      <p>
        <button type="button" onClick={() => download('csv')}>Export CSV</button>{' '}
        <button type="button" onClick={() => download('xlsx')}>Export Excel</button>
      </p>
    </section>
  );
}

function Page({ view }) {
  const [yearDraft, setYearDraft] = useState('');
  const [basisDraft, setBasisDraft] = useState('ALL');
  const [filters, setFilters] = useState({ year: '', basis: 'ALL' });
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [pageLoading, setPageLoading] = useState(false);
  const [reload, setReload] = useState(0);
  const [tab, setTab] = useState('overview');
  const controllerRef = useRef(null);

  useEffect(() => {
    const controller = new AbortController();
    controllerRef.current = controller;
    setData(null);
    setError(null);
    setPageLoading(false);
    readPage(view.companies, filters, 0, null, controller.signal).then((first) => {
      if (!controller.signal.aborted) setData({ ...first, rows: first.rows });
    }).catch((failure) => {
      if (!controller.signal.aborted) setError(failure);
    });
    return () => {
      controller.abort();
      if (controllerRef.current === controller) controllerRef.current = null;
    };
  }, [view.companies, filters, reload]);

  async function loadMore() {
    const controller = controllerRef.current;
    if (!data?.more || data.version === null || pageLoading || !controller || controller.signal.aborted) return;
    setPageLoading(true);
    setError(null);
    try {
      const next = await readPage(view.companies, filters, data.rows.length, data.version, controller.signal);
      if (!controller.signal.aborted) {
        setData((current) => current && current.version === next.version
          ? { ...current, rows: [...current.rows, ...next.rows], more: next.more }
          : current);
      }
    } catch (failure) {
      if (!controller.signal.aborted) {
        setError(failure);
        if (failure.code === 'VersionChanged') setData(null);
      }
    } finally {
      if (!controller.signal.aborted) setPageLoading(false);
    }
  }

  function applyFilters(event) {
    event.preventDefault();
    const year = yearDraft.trim();
    if (year && !/^\d{4}$/.test(year)) {
      setError(new Error('Enter a four-digit fiscal year, or leave it blank for all returned years.'));
      return;
    }
    setError(null);
    setFilters({ year, basis: basisDraft });
  }

  function handleExportError(failure) {
    setError(failure);
    if (failure.code === 'VersionChanged') {
      controllerRef.current?.abort();
      setData(null);
    }
  }

  const versionChanged = error?.code === 'VersionChanged';
  const series = data ? seriesFor(data.rows) : [];
  const status = error?.code === 'SourceNotPublished' ? <UnpublishedStatus /> : error && (
    <p role="alert" className="fiscal-trend-error">
      {versionChanged ? 'The fiscal-period version changed while this report was open. Previous rows are withheld. ' : `Fiscal periods could not be loaded: ${error.message}. `}
      {versionChanged && <button type="button" onClick={() => setReload((value) => value + 1)}>Refresh report</button>}
    </p>
  );
  const loadingOrEmpty = (
    <>
      {!data && !error && <p role="status" className="fiscal-trend-status">Loading published fiscal periods…</p>}
      {data && data.rows.length === 0 && <p role="status" className="fiscal-trend-status">No fiscal-period rows were returned for this scope. Amounts are unknown, not zero.</p>}
    </>
  );
  const rowNote = data && data.rows.length > 0 ? (
    <p className="fiscal-trend-row-note">Showing {data.rows.length} returned period row(s). Missing numbered periods between returned periods in the same fiscal year are shown as unknown; no fiscal-year boundary is inferred, and no total is calculated in this screen.</p>
  ) : null;
  const tableAndMore = data && data.rows.length > 0 ? (
    <>
      <PeriodTable rows={data.rows} />
      {data.more && <button className="button fiscal-trend-more" type="button" disabled={pageLoading} onClick={loadMore}>
        {pageLoading ? 'Loading periods…' : 'Load more periods'}
      </button>}
    </>
  ) : null;

  const filterBar = (
    <form className="fiscal-trend-filters" onSubmit={applyFilters} aria-label="Fiscal trend filters">
      <label>Fiscal year <input aria-label="Fiscal year" inputMode="numeric" maxLength="4" pattern="[0-9]{4}"
        placeholder="All years" value={yearDraft} onChange={(event) => setYearDraft(event.target.value)} /></label>
      <label>Amount basis <select aria-label="Amount basis" value={basisDraft} onChange={(event) => setBasisDraft(event.target.value)}>
        <option value="ALL">All bases</option><option value="DOCUMENT">Document</option><option value="LOCAL">Local</option>
      </select></label>
      <button className="button button-primary" type="submit">Apply filters</button>
    </form>
  );

  const overview = (
    <>
      <p className="fiscal-trend-note" role="note">
        Synthetic fiscal-period totals, not certified or reconciled to SAP. The selected dashboard posting-date range does not apply.
        Periods without a returned row are unknown, never zero. Fiscal and Invoiced publications have independent versions.
      </p>
      {status}
      {loadingOrEmpty}
      {data && data.rows.length > 0 && (
        <>
          {rowNote}
          <h2>Fiscal period series</h2>
          <div className="fiscal-trend-series-list">{series.map((group) => (
            <SeriesChart key={`${group.company_code}|${group.basis}|${group.currency}|${group.origin}`} group={group} />
          ))}</div>
          {tableAndMore}
        </>
      )}
    </>
  );

  const rowsPanel = (
    <section aria-label="Rows">
      <h2>Rows</h2>
      {status}
      {loadingOrEmpty}
      {data && data.rows.length > 0 && (
        <>
          {rowNote}
          {tableAndMore}
        </>
      )}
    </section>
  );

  const exportsPanel = (
    <>
      {status}
      {loadingOrEmpty}
      {data && data.version !== null && data.version !== undefined && (
        <Export view={view} version={data.version} onError={handleExportError} />
      )}
      {data && data.rows.length > 0 && (data.version === null || data.version === undefined) && (
        <p role="status" className="fiscal-trend-status">Exports are available when a fiscal-periods version is shown for this scope.</p>
      )}
    </>
  );

  const calculation = [
    ...calculationLines(FISCAL_TREND_NOTES),
    ...(data && data.version !== null && data.version !== undefined
      ? [{ label: 'Data version', text: `Data version ${data.version}.` }]
      : []),
  ];

  return (
    <div className="fiscal-trend">
      <style>{styles}</style>
      <ReportFrame
        ariaLabel="Fiscal period trend"
        eyebrow="Group finance / report"
        definition={FISCAL_TREND_NOTES.definition}
        calculation={calculation}
        scopeBar={<AppliedScope view={view} data={data} />}
        headline={(
          <span className="txt">
            <span className="cap">Fiscal Trend</span>
            <span className="big">—</span>
            <span className="cap">Exact fiscal-period totals stay separate by company, basis, currency and origin; no combined total is calculated here.</span>
          </span>
        )}
        tab={tab}
        onTabChange={setTab}
        filterBar={filterBar}
        overview={overview}
        rows={rowsPanel}
        exports={exportsPanel}
        footNote={data?.version !== null && data?.version !== undefined
          ? <>Source: FiscalPeriodService · Data version {data.version} · Read only · subject to reconciliation</>
          : 'Source: FiscalPeriodService · Read only · subject to reconciliation'}
      />
    </div>
  );
}

export default { id: 'fiscal-trend', title: 'Fiscal Trend', order: 21, area: 'group-finance', kind: 'report', Page };
