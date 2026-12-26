// Fiscal Trend in group currency EUR (decision 37): the server's total, companies and periods over the chosen companies,
// its rows by company, the rate type and date rule, and its reasons when it has none. Nothing is converted or added here.
import { useState } from 'react';
import { request, save, text } from '../../api.js';
import {
  EurCell, EurCompanies, EurFigure, eurGroupAmount, eurReason, eurRefused, eurTableStyles, usedTypes,
} from '../../eur-figures.jsx';
import { EurLabelLine, EurSwitch, eurPartStyles } from '../../eur-parts.jsx';
import { EUR_SUM_NOTE, eurRateTypeChanged } from '../../eur-view.js';
import { isExportBusy } from '../../export-limits.js';
import { useExportRun } from '../../export-run.jsx';
import { calculationLines, notesFor } from '../../report-notes.js';
import { ReportFrame } from '../../report-frame.jsx';
import { ReportRows } from '../../report-rows.jsx';
import { normalizeSort, odataLiteral } from '../../report-rows.js';
import { ReportStatePanel } from '../../report-status.jsx';
import { noStop } from '../../sentence.js';
import styles from './styles.js';

const SERVICE = 'odata/v4/fiscal-periods/';
const DEFINITION = 'Invoiced lines by fiscal period, in group currency EUR.';
const VALUATION = 'The server converts each invoice line to EUR at the translation date of its document, or at its posting '
  + 'date where it has none, and adds the lines up by fiscal period. A period with lines without a rate is not a total.';
const NO_ROWS = 'No fiscal period rows were returned for this selection. Amounts are unknown, not zero.';
const ORDER = ['company_code', 'fiscal_year', 'fiscal_period', 'origin'];
const originLabel = (origin) => (origin === 'NON_PO' ? 'No PO' : origin);
const periodText = (value) => String(value).padStart(2, '0');

const columns = (preferences) => [
  { key: 'company_code', label: 'Company' },
  { key: 'fiscal_year', label: 'Fiscal year' },
  { key: 'fiscal_period', label: 'Period' },
  { key: 'origin', label: 'Origin', render: (row) => originLabel(row.origin) },
  {
    key: 'amount_eur',
    label: 'EUR amount',
    amount: true,
    // The view gives no state of its own: lines without a rate make the amount incomplete.
    render: (row) => eurGroupAmount({ ...row, eur_status: Number(row.lines_without_rate) ? 'incomplete' : 'ready' }, preferences),
  },
  { key: 'lines', label: 'Lines', amount: true },
];
const SORT = {
  allowed: columns().map(({ key }) => key),
  tieBreakers: ORDER,
  defaultField: 'fiscal_year',
  defaultDirection: 'desc',
  fieldTypes: { fiscal_year: 'date', fiscal_period: 'numeric', amount_eur: 'amount', lines: 'count' },
  labels: Object.fromEntries(columns().map(({ key, label }) => [key, label])),
};

// The history in EUR is also how the company-currency page learns whether EUR can be chosen.
export const eurTrendUrl = (view) => `${SERVICE}trend(companies=${text(view.companies)},currency_view='EUR')`;

function Periods({ rows, preferences }) {
  const newest = [...rows].sort((a, b) => b.fiscal_year.localeCompare(a.fiscal_year) || b.fiscal_period - a.fiscal_period
    || a.origin.localeCompare(b.origin));
  return (
    <div className="eur-table-wrap" role="region" aria-label="Fiscal periods in EUR" tabIndex={0}>
      <table className="plain-table eur-table">
        <thead><tr><th scope="col">Fiscal period</th><th scope="col">Origin</th><th scope="col" className="amount">Invoiced, EUR</th><th scope="col" className="amount">Lines</th></tr></thead>
        <tbody>
          {newest.map((row) => (
            <tr key={`${row.fiscal_year}|${row.fiscal_period}|${row.origin}`}>
              <th scope="row">{row.fiscal_year} / {periodText(row.fiscal_period)}</th>
              <td>{originLabel(row.origin)}</td>
              <td className="amount"><EurCell cell={row} preferences={preferences} /></td>
              <td className="amount">{row.lines}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Exports({ view, trend, onRateChanged, onVersionChanged }) {
  const exporting = useExportRun();
  const [failure, setFailure] = useState('');
  async function download(format) {
    setFailure('');
    try {
      const response = await request(`${SERVICE}exportPeriodsEur(companies=${text(view.companies)},format='${format}',`
        + `expected_version=${trend.version},expected_rate_type=${text(trend.eur.rate_type)})`);
      await save(response, `jod_fiscal-periods_eur_v${trend.version}.${format}`);
    } catch (error) {
      if (isExportBusy(error)) throw error;
      if (error.code === 'RateTypeChanged') onRateChanged();
      else if (error.code === 'VersionChanged') onVersionChanged();
      else setFailure(error.message);
    }
  }
  return (
    <section aria-label="Exports">
      <p className="fiscal-trend-export-note">The file holds the EUR amount of each company, fiscal period and origin, over all fiscal years.</p>
      <p role="group" aria-label="Export fiscal periods in EUR">
        {[['csv', 'Export CSV'], ['xlsx', 'Export Excel']].map(([format, label]) => (
          <button type="button" key={format} disabled={exporting.running(format)}
            onClick={() => exporting.run(format, () => download(format))}>{label}</button>
        ))}
      </p>
      {exporting.status}
      {failure && <p role="alert">The file could not be created: {noStop(failure)}.</p>}
    </section>
  );
}

export default function FiscalTrendEur({
  view, trend, reload, onReload, rateChanged, onRateChanged, year, preferences, onGroupEurChange, onExports, frame,
}) {
  const [sort, setSort] = useState(() => normalizeSort(null, SORT));
  // A version that changed under the page withholds the figures until the report is refreshed. It is remembered with
  // the answer it was found on, so the next answer is shown again.
  const [stale, setStale] = useState(null);
  const versionChanged = Boolean(stale) && stale === trend.data;
  const data = versionChanged ? null : trend.data;
  const onVersionChanged = () => setStale(trend.data);
  const eur = data?.eur;
  const figured = Boolean(data) && (eur.companies?.length ?? 0) > 0;
  const periods = (data?.rows ?? []).filter((row) => !year || row.fiscal_year === year);
  const none = data?.no_activity ?? [];

  const status = versionChanged ? (
    <ReportStatePanel state="error" reason="The fiscal-period version changed while this report was open. Previous figures are withheld."
      onRetry={onReload} retryLabel="Refresh report" />
  ) : trend.error ? (eurRefused(trend.error) ? (
    <ReportStatePanel state="unsupported" title={eurReason(trend.error)}
      reason="No figure is shown in Group EUR. Choose Company currency to see the figures of this report." />
  ) : (
    <ReportStatePanel state="error" reason={`Fiscal periods in EUR could not be loaded: ${noStop(trend.error.message)}.`}
      onRetry={onReload} retryLabel="Refresh" />
  )) : !data ? <ReportStatePanel state="loading" skeleton="panel" />
    : !figured ? <ReportStatePanel state="no-activity" reason={NO_ROWS} /> : null;

  // Said wherever a figure or a company is shown.
  const without = data ? (
    <>
      {data.not_published.length > 0 && <p role="note">Not published: {data.not_published.join(', ')}.</p>}
      {none.length > 0 && <p role="note">Of these, the load found no invoices for: {none.join(', ')} (not checked against SAP).</p>}
    </>
  ) : null;

  const rows = figured ? (
    <ReportRows
      key={reload}
      ariaLabel="Rows"
      heading="Rows"
      tableLabel="Fiscal period rows in EUR"
      tableClassName="plain-table fiscal-trend-table"
      columns={columns(preferences)}
      numberPreferences={preferences}
      rowKey={(row) => ORDER.map((key) => row[key]).join('|')}
      service={SERVICE}
      entity="PeriodsEur"
      params={[['companies', view.companies], ['expected_version', data.version], ['expected_rate_type', eur.rate_type]]}
      basePredicates={year ? [`fiscal_year eq ${odataLiteral(year)}`] : []}
      filterFields={[]}
      showFilters={false}
      sortSpec={SORT}
      sort={sort}
      onSortChange={setSort}
      paged
      emptyMessage={NO_ROWS}
      onRefresh={onReload}
      onError={(failure) => {
        if (failure.code === 'RateTypeChanged') onRateChanged();
        if (failure.code === 'VersionChanged') onVersionChanged();
      }}
    />
  ) : null;

  const calculation = [...calculationLines(notesFor('fiscal-trend')), { label: 'Group currency EUR', text: VALUATION }];

  return (
    <div className="fiscal-trend">
      <style>{styles}{eurPartStyles}{eurTableStyles}</style>
      <ReportFrame
        {...frame}
        definition={DEFINITION}
        calculation={calculation}
        dataVersion={data?.version}
        exportAction={figured ? <button type="button" className="btn primary sm" onClick={onExports}>Export</button> : null}
        scopeBar={(
          <div className="eur-scope">
            <p><strong>Posting dates:</strong> Not applied — fiscal period totals are not filtered by posting date.</p>
            <EurSwitch value="eur" available={Boolean(trend.data)} reason={trend.loading ? 'Checking whether EUR is available' : eurReason(trend.error)}
              onChange={(next) => onGroupEurChange(next === 'eur')} />
            {/* The switch is off without EUR figures, so the way back has its own button. */}
            {!trend.data && !trend.loading && (
              <button type="button" className="btn sm" onClick={() => onGroupEurChange(false)}>Show company currency</button>
            )}
            {eur && <EurLabelLine reportId="fiscal-trend" rateType={eur.rate_type} postingDateLines={eur.posting_date_lines} usedTypes={usedTypes(eur)} />}
            {(eur?.companies?.length ?? 0) > 1 && <p className="eur-label">{EUR_SUM_NOTE}</p>}
            {rateChanged && eur && <p role="status">{eurRateTypeChanged(eur.rate_type)}</p>}
          </div>
        )}
        figure={figured ? (
          <div className="fiscal-trend-figure">
            <p className="eyebrow">All fiscal periods, group currency EUR</p>
            <p className="fiscal-trend-figure-big"><EurFigure eur={eur} cell={eur} preferences={preferences} /></p>
            <p className="muted">Over all returned fiscal years{year ? ', not only the chosen year' : ''}.</p>
            {without}
          </div>
        ) : null}
        overview={(
          <>
            {status}
            {!figured && without}
            {figured && (
              <>
                <section className="panel eur-panel" aria-label="Companies in EUR">
                  <h2>Companies</h2>
                  <EurCompanies eur={eur} preferences={preferences} measure="Invoiced" />
                  <p className="muted">All returned fiscal years.</p>
                </section>
                <section className="panel eur-panel" aria-label="Periods in EUR">
                  <h2>Fiscal periods{year ? ` of ${year}` : ''}</h2>
                  {periods.length > 0 ? <Periods rows={periods} preferences={preferences} /> : <p>{NO_ROWS}</p>}
                  <p className="muted">Periods 13–16 are special periods without dates. A period without a row is unknown, not zero.</p>
                </section>
              </>
            )}
          </>
        )}
        rows={<>{status}{rows}</>}
        exports={(
          <>
            {status}
            {figured && <Exports view={view} trend={data} onRateChanged={onRateChanged} onVersionChanged={onVersionChanged} />}
          </>
        )}
        footNote={data
          ? <>Source: published fiscal periods · Data version {data.version} · Read only · subject to reconciliation</>
          : 'Source: published fiscal periods · Read only · subject to reconciliation'}
      />
    </div>
  );
}
