// Commitment Ageing in group currency EUR (decision 37): the server's total, companies, age bands and groups, with the
// rate type and date rule, and its reasons when it has none. Nothing is converted or added here, and no other
// currency stands under a EUR label.
import { useState } from 'react';
import { request, text } from '../../api.js';
import { datedText } from '../../date-format.js';
import {
  EurCompanies, EurFigure, eurGroupAmount, eurReason, eurRefused, eurTableStyles, usedTypes,
} from '../../eur-figures.jsx';
import { EurLabelLine, EurSwitch, eurPartStyles } from '../../eur-parts.jsx';
import { EUR_SUM_NOTE, eurRateTypeChanged } from '../../eur-view.js';
import { useExportRun } from '../../export-run.jsx';
import { EXPORT_LIMIT_TEXT, isExportBusy } from '../../export-limits.js';
import { ReportFrame } from '../../report-frame.jsx';
import { calculationLines, notesFor } from '../../report-notes.js';
import { ReportRows } from '../../report-rows.jsx';
import { odataLiteral } from '../../report-rows.js';
import { ReportStatePanel } from '../../report-status.jsx';
import { ReportNumber } from '../../report-values.jsx';
import { isVersionChangedFailure } from '../../service-state.js';
import { noStop } from '../../sentence.js';
import { panelStateForFailure } from '../po-overview/procurement-cf.js';
import styles from './styles.js';

const SERVICE = 'odata/v4/commitment-ageing/';
const NOTES = notesFor('commitment-ageing');
const DEFINITION = 'Signed open commitment by whole days since the PO document date, in group currency EUR; not reconciled to SAP.';
const VALUATION = 'Each open line is converted to EUR by the server at the rate of the key date and added into its age band. A line without a rate has no EUR amount and is not counted as zero.';
const EXPLANATION = 'Open commitment is aged by whole UTC calendar days from the PO document date to the workspace business date. Each open line is converted to EUR by the server, which also adds the totals; the browser converts and totals nothing. Only lines with an amount still open are counted.';
const NO_GROUPS = 'No age-bucket groups in this selection.';
const SELECT = ['version', 'rate_type', 'company_code', 'category', 'bucket', 'amount_eur', 'lines', 'lines_without_rate', 'eur_status'];
const VERSION_MESSAGE = 'The data version changed while this report was loading, paging, or exporting. Previous values and export actions are withheld.';

// Read in company currency too: Group EUR can be chosen only when the server has it.
export const eurSummaryUrl = (companies) => `${SERVICE}summary(companies=${text(companies)},currency_view='EUR')`;

const count = (value, company, label) => <ReportNumber value={String(value)} role="count" company={company} label={label} />;

const columns = (preferences) => [
  { key: 'company_code', label: 'Company' },
  { key: 'category', label: 'Category' },
  { key: 'bucket', label: 'Age bucket' },
  { key: 'amount_eur', label: 'EUR amount', amount: true, render: (row) => eurGroupAmount(row, preferences) },
  { key: 'lines', label: 'Lines', amount: true, render: (row) => count(row.lines, row.company_code, 'Lines') },
];

const SORT = {
  allowed: ['company_code', 'category', 'bucket', 'amount_eur', 'lines'],
  tieBreakers: ['company_code', 'category', 'bucket'],
  defaultField: 'amount_eur',
  defaultDirection: 'desc',
  fieldTypes: { amount_eur: 'amount', lines: 'count' },
  labels: { company_code: 'Company', category: 'Category', bucket: 'Age bucket', amount_eur: 'EUR amount', lines: 'Lines' },
};

// The server's totals by age band, over the companies of the selection.
function Bands({ bands, preferences }) {
  return (
    <div className="eur-table-wrap" role="region" aria-label="Open commitment in EUR by age band" tabIndex={0}>
      <table className="plain-table eur-table">
        <thead><tr><th scope="col">Age band</th><th scope="col" className="amount">Open commitment, EUR</th><th scope="col" className="amount">Lines</th></tr></thead>
        <tbody>
          {bands.map((band) => (
            <tr key={band.bucket}>
              <th scope="row">{band.bucket}</th>
              <td className="amount">{eurGroupAmount({ eur_status: band.state, amount_eur: band.total, lines_without_rate: band.lines_without_rate }, preferences)}</td>
              <td className="amount">{band.lines}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// Counts only: what each company's figures include and what the look-back window leaves out.
function Coverage({ coverage }) {
  return (
    <div className="eur-table-wrap" role="region" aria-label="Lines counted by company" tabIndex={0}>
      <table className="plain-table eur-table">
        <thead><tr><th scope="col">Company</th><th scope="col" className="amount">Included lines</th><th scope="col" className="amount">Outside the look-back window</th></tr></thead>
        <tbody>
          {coverage.map((row) => (
            <tr key={row.company_code}>
              <th scope="row">{row.company_code}</th>
              <td className="amount">{count(row.included_lines, row.company_code, 'Included lines')}</td>
              <td className="amount">{count(row.lines_outside_window, row.company_code, 'Outside-window lines')}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// Coverage holds counts only and is the same file in either currency; the groups are written in EUR.
function Exports({ companies, data, onRateChanged, onVersionChanged }) {
  const exporting = useExportRun();
  const [failure, setFailure] = useState('');
  async function download(kind, format) {
    setFailure('');
    const rateType = kind === 'GroupsEur' ? `,expected_rate_type=${text(data.eur.rate_type)}` : '';
    try {
      const response = await request(`${SERVICE}export${kind}(companies=${text(companies)},format='${format}',expected_version=${data.version}${rateType})`);
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement('a');
      link.href = url;
      link.download = `jod_commitment-ageing-${kind === 'GroupsEur' ? 'groups-eur' : 'coverage'}_v${data.version}.${format}`;
      link.click();
      URL.revokeObjectURL(url);
    } catch (error) {
      if (isExportBusy(error)) throw error;
      // Both refusals are a 409, so the rate type is looked for first.
      if (error.code === 'RateTypeChanged') onRateChanged();
      else if (isVersionChangedFailure(error)) onVersionChanged();
      else setFailure(error.message);
    }
  }
  return (
    <div className="commitment-ageing-exports">
      {[['Coverage', 'Coverage', 'coverage'], ['GroupsEur', 'Age-bucket groups in EUR', 'groups in EUR']].map(([kind, label, name]) => (
        <div role="group" aria-label={`Export Commitment Ageing ${name}`} key={kind}>
          <span>{label}</span>
          {[['csv', 'CSV'], ['xlsx', 'Excel']].map(([format, button]) => (
            <button type="button" key={format} disabled={exporting.running([kind, format])}
              onClick={() => exporting.run([kind, format], () => download(kind, format))}>{button}</button>
          ))}
        </div>
      ))}
      {exporting.status}
      {failure && <p role="alert">The file could not be created: {noStop(failure)}.</p>}
    </div>
  );
}

// `companies` is what is shown, narrowed by the company filter; the files hold the whole scope, `exportCompanies`.
export default function CommitmentAgeingEur({
  companies, exportCompanies, summary, reload, stale, onReload, onVersionChanged, rateChanged, onRateChanged,
  category, bucket, preferences, onGroupEurChange, onRows, frame,
}) {
  // A version that changed under the page withholds the figures until the report is refreshed.
  const data = stale ? null : summary.data;
  const eur = data?.eur;
  const failure = stale ? { status: 409, code: 'VersionChanged' } : summary.error;
  const failed = failure && !eurRefused(failure)
    ? panelStateForFailure(failure, {
      subject: 'Commitment Ageing',
      versionMessage: VERSION_MESSAGE,
      fallback: `Commitment Ageing could not be loaded: ${noStop(failure.message)}.`,
      retryLabel: 'Refresh report',
    })
    : null;
  const status = failure ? (failed ? (
    <ReportStatePanel state={failed.state} title={failed.title} reason={failed.reason}
      onRetry={failed.retryLabel ? onReload : undefined} retryLabel={failed.retryLabel} />
  ) : (
    <ReportStatePanel state="unsupported" title={eurReason(failure)}
      reason="No figure is shown in Group EUR. Choose Company currency to see the figures of this report." />
  )) : !data ? <ReportStatePanel state="loading" skeleton="panel" /> : null;

  const filters = [
    category ? `category eq ${odataLiteral(category)}` : null,
    bucket ? `bucket eq ${odataLiteral(bucket)}` : null,
  ].filter(Boolean);
  const groups = (paged) => (data ? (
    <ReportRows
      key={reload}
      ariaLabel="Commitment Ageing EUR groups rows"
      heading=""
      tableLabel="Commitment Ageing EUR groups table"
      tableClassName="commitment-ageing-table"
      columns={columns(preferences)}
      numberPreferences={preferences}
      rowKey={(row) => `${row.company_code}|${row.category}|${row.bucket}`}
      service={SERVICE}
      entity="GroupsEur"
      params={[['companies', companies], ['$select', SELECT.join(',')], ['expected_version', data.version],
        ['expected_rate_type', eur.rate_type]]}
      basePredicates={filters}
      filterFields={[]}
      showFilters={false}
      sortSpec={SORT}
      paged={paged}
      defaultPageSize={paged ? 50 : 25}
      pageSizes={paged ? [25, 50, 100] : [25]}
      emptyMessage={`${NO_GROUPS} Empty rows do not establish a zero commitment amount.`}
      onRefresh={onReload}
      onError={(error) => {
        if (error.code === 'RateTypeChanged') onRateChanged();
        else if (isVersionChangedFailure(error)) onVersionChanged();
      }}
      onShowAllRows={paged ? undefined : onRows}
    />
  ) : null);

  const exports = data ? (
    <Exports companies={exportCompanies} data={data} onRateChanged={onRateChanged}
      onVersionChanged={onVersionChanged} />
  ) : null;
  const exportsNote = `Exports cover the full company scope. Rows filters and sort do not change them. ${EXPORT_LIMIT_TEXT}`;
  const narrowed = [category, bucket].filter(Boolean).join(' · ');

  return (
    <div className="commitment-ageing">
      <style>{styles}{eurPartStyles}{eurTableStyles}</style>
      <ReportFrame
        {...frame}
        definition={DEFINITION}
        explanation={EXPLANATION}
        calculation={calculationLines(NOTES).map((line, index) => (index === 0 ? { ...line, text: VALUATION } : line))}
        dataVersion={data?.version}
        asOf={data?.key_date ? datedText(data.key_date) : undefined}
        scopeBar={(
          <div className="eur-scope">
            <EurSwitch value="eur" available={Boolean(data)}
              reason={summary.loading ? 'Checking whether EUR is available' : eurReason(failure)}
              onChange={(next) => onGroupEurChange?.(next === 'eur')} />
            {/* The switch is off without EUR figures, so the way back has its own button. */}
            {!data && !summary.loading && (
              <button type="button" className="btn sm" onClick={() => onGroupEurChange?.(false)}>Show company currency</button>
            )}
            {eur && <EurLabelLine reportId="commitment-ageing" rateType={eur.rate_type} usedTypes={usedTypes(eur)} />}
            {(eur?.companies.length ?? 0) > 1 && <p className="eur-label">{EUR_SUM_NOTE}</p>}
            {rateChanged && eur && <p role="status">{eurRateTypeChanged(eur.rate_type)}</p>}
            {data?.not_published.length > 0 && (
              <p className="eur-label">Not published, so not in these figures: {data.not_published.join(', ')}.</p>
            )}
          </div>
        )}
        figure={eur ? (
          <div className="commitment-ageing-figure">
            <p className="eyebrow">Open commitment, group currency EUR</p>
            <p className="commitment-ageing-eur-value"><EurFigure eur={eur} cell={eur} preferences={preferences} /></p>
            {/* The server's totals are not split by these filters, so they cannot narrow them. */}
            {narrowed && <p><strong>All categories and age bands.</strong> The total, the companies and the age bands are not narrowed to {narrowed}; only the group rows are.</p>}
          </div>
        ) : null}
        exportAction={exports ? (
          <details className="report-frame-export-menu commitment-ageing-export-menu">
            <summary className="btn primary sm">Export</summary>
            <div className="commitment-ageing-export-menu-body panel">
              <p className="commitment-ageing-table-hint">{exportsNote}</p>
              {exports}
            </div>
          </details>
        ) : null}
        overview={(
          <>
            {status}
            {eur && (
              <>
                <section className="commitment-ageing-section" aria-label="Companies in EUR">
                  <div className="commitment-ageing-section-heading"><h2>Companies</h2></div>
                  <EurCompanies eur={eur} preferences={preferences} measure="Open commitment" />
                </section>
                <section className="commitment-ageing-section" aria-label="Age bands in EUR">
                  <div className="commitment-ageing-section-heading"><h2>Age bands</h2></div>
                  <Bands bands={data.band_totals} preferences={preferences} />
                </section>
                <section className="commitment-ageing-section" aria-label="Lines counted">
                  <div className="commitment-ageing-section-heading"><h2>Lines counted</h2></div>
                  <Coverage coverage={data.coverage} />
                </section>
                <section className="commitment-ageing-section" aria-label="Groups in EUR">
                  <div className="commitment-ageing-section-heading"><h2>Open commitment by company, category and age bucket</h2></div>
                  {groups(false)}
                </section>
              </>
            )}
          </>
        )}
        rows={<>{status}{groups(true)}</>}
        exports={(
          <>
            {status}
            {exports && <><p className="commitment-ageing-table-hint">{exportsNote}</p>{exports}</>}
          </>
        )}
        footNote={data
          ? <>Source: published commitment ageing · Version {data.version} · Read only · subject to reconciliation</>
          : 'Source: published commitment ageing · Read only · subject to reconciliation'}
      />
    </div>
  );
}
