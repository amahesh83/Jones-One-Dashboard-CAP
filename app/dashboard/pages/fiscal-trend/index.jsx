import { ReportFrame } from '../../report-frame.jsx';
import { calculationLines, notesFor } from '../../report-notes.js';
import { ReportRows } from '../../report-rows.jsx';
import { odataLiteral } from '../../report-rows.js';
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
const PERIOD_COLUMNS = [
  { key: 'company_code', label: 'Company' },
  { key: 'fiscal_year', label: 'Fiscal year' },
  { key: 'fiscal_period', label: 'Period' },
  { key: 'basis', label: 'Basis' },
  { key: 'currency', label: 'Currency' },
  { key: 'origin', label: 'Origin' },
  { key: 'total', label: 'Amount', amount: true },
  { key: 'lines', label: 'Lines', amount: true },
];
// Server-side sort allow-list for Periods rows: only columns shown in the
// table, with the full Periods key as a stable tie-break.
const PERIODS_SORT = {
  allowed: PERIOD_COLUMNS.map(({ key }) => key),
  tieBreakers: ORDER,
  defaultField: ORDER[0],
  labels: Object.fromEntries(PERIOD_COLUMNS.map(({ key, label }) => [key, label])),
};
const PERIODS_FILTER_FIELDS = [
  {
    key: 'fiscal_year',
    label: 'Fiscal year',
    test: (value) => /^\d{4}$/.test(value),
    predicate: (value) => `fiscal_year eq ${odataLiteral(value)}`,
  },
  {
    key: 'basis',
    label: 'Basis',
    options: [{ value: 'DOCUMENT', label: 'Document' }, { value: 'LOCAL', label: 'Local' }],
    predicate: (value) => `basis eq ${odataLiteral(value)}`,
  },
];

function appliedPeriodFilters(filters) {
  const applied = {};
  if (filters.year) applied.fiscal_year = filters.year;
  if (filters.basis && filters.basis !== 'ALL') applied.basis = filters.basis;
  return applied;
}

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
  const [dataState, setData] = useState(null);
  const [error, setError] = useState(null);
  const [reload, setReload] = useState(0);
  const [tab, setTab] = useState('overview');
  const controllerRef = useRef(null);
  const criteriaKey = JSON.stringify([view.companies, filters.year, filters.basis, reload]);

  useEffect(() => {
    const controller = new AbortController();
    controllerRef.current = controller;
    setData(null);
    setError(null);
    readPage(view.companies, filters, 0, null, controller.signal).then((first) => {
      if (!controller.signal.aborted) setData({ ...first, rows: first.rows, criteriaKey });
    }).catch((failure) => {
      if (!controller.signal.aborted) setError(failure);
    });
    return () => {
      controller.abort();
      if (controllerRef.current === controller) controllerRef.current = null;
    };
  }, [view.companies, filters, reload]);

  const data = dataState && dataState.criteriaKey === criteriaKey ? dataState : null;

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

  function clearFilters() {
    setYearDraft('');
    setBasisDraft('ALL');
    setError(null);
    setFilters({ year: '', basis: 'ALL' });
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
    <p className="fiscal-trend-row-note">The fiscal period series uses {data.rows.length} returned period row(s). Missing numbered periods between returned periods in the same fiscal year are shown as unknown; no fiscal-year boundary is inferred, and no total is calculated in this screen.</p>
  ) : null;
  const rowsTable = (paged) => (
    <ReportRows
      ariaLabel="Rows"
      heading="Rows"
      tableLabel="Exact fiscal period rows"
      tableClassName="fiscal-trend-table"
      columns={PERIOD_COLUMNS}
      rowKey={(row) => `${row.version}|${row.company_code}|${row.fiscal_year}|${row.fiscal_period}|${row.basis}|${row.currency}|${row.origin}`}
      service={SERVICE}
      entity="Periods"
      params={[['companies', view.companies], ['expected_version', data.version]]}
      filters={appliedPeriodFilters(filters)}
      filterFields={PERIODS_FILTER_FIELDS}
      sortSpec={PERIODS_SORT}
      paged={paged}
      emptyMessage="No fiscal period rows were returned for this selection. Amounts are unknown, not zero."
      loadingMessage="Loading fiscal period rows…"
      errorMessage="Fiscal period rows could not be loaded"
      onRefresh={() => setReload((value) => value + 1)}
      onShowAllRows={paged ? undefined : () => setTab('rows')}
    />
  );

  const filterBar = (
    <form className="fiscal-trend-filters" onSubmit={applyFilters} aria-label="Fiscal trend filters">
      <label>Fiscal year <input aria-label="Fiscal year" inputMode="numeric" maxLength="4" pattern="[0-9]{4}"
        placeholder="All years" value={yearDraft} onChange={(event) => setYearDraft(event.target.value)} /></label>
      <label>Amount basis <select aria-label="Amount basis" value={basisDraft} onChange={(event) => setBasisDraft(event.target.value)}>
        <option value="ALL">All bases</option><option value="DOCUMENT">Document</option><option value="LOCAL">Local</option>
      </select></label>
      <button className="button button-primary" type="submit">Apply filters</button>
      <button className="button" type="button" onClick={clearFilters}>Clear filters</button>
    </form>
  );

  const overview = (
    <>
      <p className="fiscal-trend-note" role="note">
        Synthetic fiscal-period totals, not certified or reconciled to SAP. The selected dashboard posting-date range does not apply.
        Periods without a returned row are unknown, never zero. Fiscal and Invoiced publications have independent versions.
        Fiscal period mapping K4: periods 1–12 map to calendar months January–December; special periods 13–16 have no dates.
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
          {rowsTable(false)}
        </>
      )}
    </>
  );

  const rowsPanel = (
    <>
      {status}
      {loadingOrEmpty}
      {data && data.rows.length > 0 && (
        <>
          {rowNote}
          {rowsTable(true)}
        </>
      )}
    </>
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
