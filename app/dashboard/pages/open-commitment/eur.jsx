// Open Commitment in group currency EUR (decision 37): the server's total, companies, chart, groups and order lines,
// converted at the rate of the key date, and its reasons when it has none. Nothing is converted or added here, and no
// other currency stands under a EUR label.
import { useState } from 'react';
import { request, save, text } from '../../api.js';
import { datedText } from '../../date-format.js';
import { EurCompanies, EurFigure, eurGroupAmount, eurReason, eurRefused, eurTableStyles, usedTypes } from '../../eur-figures.jsx';
import { EurLabelLine, EurSwitch, eurPartStyles } from '../../eur-parts.jsx';
import { EUR_SUM_NOTE, eurRateTypeChanged } from '../../eur-view.js';
import { EXPORT_LIMIT_TEXT, isExportBusy } from '../../export-limits.js';
import { useExportRun } from '../../export-run.jsx';
import { calculationLines, notesFor } from '../../report-notes.js';
import { ReportFrame } from '../../report-frame.jsx';
import { ReportRows } from '../../report-rows.jsx';
import { normalizeSort, odataLiteral } from '../../report-rows.js';
import { ReportStatePanel } from '../../report-status.jsx';
import { isVersionChangedFailure } from '../../service-state.js';
import { noStop } from '../../sentence.js';
import EurChart from './eur-chart.jsx';
import OrderItems from './items.jsx';
import styles from './styles.js';

const SERVICE = 'odata/v4/open-commitment/';
const DEFINITION = 'The remaining obligation on each purchase order line after received and invoiced progress, with returns negative, in group currency EUR.';
const VALUATION = 'The remaining obligation of each purchase order line, floored at zero and then signed for returns, converted to EUR '
  + 'by the server at the rate of the key date. A line without a rate has no EUR amount and is not counted as zero.';
const ORDER = ['company_code', 'category'];
const VERSION_MESSAGE = 'The data version changed while this report was loading, paging, or exporting. '
  + 'Previous figures are withheld. Refresh the report before exporting again.';

export const eurSummaryUrl = (companies) => `${SERVICE}summary(companies=${text(companies)},currency_view='EUR')`;

const columns = (preferences) => [
  { key: 'company_code', label: 'Company' },
  { key: 'category', label: 'Category' },
  { key: 'amount_eur', label: 'Open commitment, EUR', amount: true, render: (row) => eurGroupAmount(row, preferences) },
  { key: 'lines', label: 'Lines', amount: true },
  { key: 'lines_without_rate', label: 'Lines without a rate', amount: true },
];
const SORT = {
  allowed: columns().map(({ key }) => key),
  tieBreakers: ORDER,
  defaultField: 'amount_eur',
  defaultDirection: 'desc',
  fieldTypes: { amount_eur: 'amount', lines: 'count', lines_without_rate: 'count' },
  labels: Object.fromEntries(columns().map(({ key, label }) => [key, label])),
};

function Exports({ companies, data, onRateChanged, onVersionChanged }) {
  const exporting = useExportRun();
  const [failure, setFailure] = useState('');
  async function download(format) {
    setFailure('');
    try {
      const response = await request(`${SERVICE}exportGroupsEur(companies=${text(companies)},format='${format}',`
        + `expected_version=${data.version},expected_rate_type=${text(data.eur.rate_type)})`);
      await save(response, `jod_open-commitment_eur_v${data.version}.${format}`);
    } catch (error) {
      if (isExportBusy(error)) throw error;
      // Both refusals are a 409, so the rate type is looked for first.
      if (error.code === 'RateTypeChanged') onRateChanged();
      else if (isVersionChangedFailure(error)) onVersionChanged?.();
      else setFailure(error.message);
    }
  }
  return (
    <section aria-label="Exports">
      <p className="open-commitment-table-hint">The file holds every company and category of the company scope above, in EUR, with the lines without a rate. {EXPORT_LIMIT_TEXT}</p>
      <div className="open-commitment-exports" role="group" aria-label="Export Open Commitment groups in EUR">
        {[['csv', 'Export CSV'], ['xlsx', 'Export Excel']].map(([format, label]) => (
          <button type="button" key={format} disabled={exporting.running(format)}
            onClick={() => exporting.run(format, () => download(format))}>{label}</button>
        ))}
      </div>
      {exporting.status}
      {failure && <p role="alert">The file could not be created: {noStop(failure)}.</p>}
    </section>
  );
}

export default function OpenCommitmentEur({
  companies, covers, summary, stale = false, onReload, onVersionChanged, rateChanged, onRateChanged, slice,
  preferences, onGroupEurChange, onRows, onExports, onPick, focusItems, onAgeGroup, onBack, frame,
}) {
  const [sort, setSort] = useState(() => normalizeSort(null, SORT));
  // A version that changed under the page withholds the EUR figures, tables, companies and export actions
  // until the report is refreshed. `stale` resets when the index reads the summary again.
  const data = stale ? null : summary.data;
  const eur = data?.eur;
  const figured = Boolean(eur?.companies?.length);
  const chosen = companies === 'all' ? 'All accessible companies' : companies.split(',').join(', ');
  const predicates = [];
  if (slice?.company_code) predicates.push(`company_code eq ${odataLiteral(slice.company_code)}`);
  if (slice?.category) predicates.push(`category eq ${odataLiteral(slice.category)}`);
  // The server's total and companies are not split by this choice, so it cannot narrow them.
  const narrowed = [slice?.company_code, slice?.category].filter(Boolean).join(' · ');

  const status = stale ? (
    <ReportStatePanel state="error" title="Version changed" reason={VERSION_MESSAGE}
      onRetry={onReload} retryLabel="Refresh report" />
  ) : summary.error ? (eurRefused(summary.error) ? (
    <ReportStatePanel state="unsupported" title={eurReason(summary.error)}
      reason="No figure is shown in Group EUR. Choose Company currency to see the figures of this report." />
  ) : (
    <ReportStatePanel state="error" reason={`Open Commitment in EUR could not be loaded: ${noStop(summary.error.message)}.`}
      onRetry={onReload} retryLabel="Refresh" />
  )) : !data ? <ReportStatePanel state="loading" skeleton="panel" />
    : !figured ? <ReportStatePanel state="empty" reason="No Open Commitment lines were returned for this company scope." /> : null;
  const without = data?.not_published?.length > 0 && <p role="note">Not published: {data.not_published.join(', ')}.</p>;

  // The order lines are a company's purchase order lines, as below its PO group in company currency.
  const itemsGroup = figured && slice?.company_code && (slice.category ?? 'PO') === 'PO' ? slice : null;
  const itemsColumn = {
    key: 'items',
    label: 'Items',
    sortable: false,
    render: (row) => (row.category === 'PO' ? (
      <button type="button" className="linkish" aria-label={`View items: ${row.company_code}, EUR`}
        onClick={() => onPick(row.company_code, 'PO')}>View items</button>
    ) : null),
  };

  const rows = (paged) => (figured ? (
    <ReportRows
      key={`${companies}|${data.version}|${eur.rate_type}`}
      ariaLabel="Rows"
      heading="Rows"
      tableLabel="Open Commitment groups in EUR table"
      tableClassName="plain-table open-commitment-table"
      columns={[itemsColumn, ...columns(preferences)]}
      numberPreferences={preferences}
      rowKey={(row) => `${row.company_code}|${row.category}`}
      service={SERVICE}
      entity="GroupsEur"
      params={[['companies', companies], ['expected_version', data.version], ['expected_rate_type', eur.rate_type]]}
      basePredicates={predicates}
      filterFields={[]}
      showFilters={false}
      sortSpec={SORT}
      sort={sort}
      onSortChange={setSort}
      paged={paged}
      emptyMessage="No Open Commitment groups match this selection."
      onRefresh={onReload}
      onError={(failure) => {
        if (failure.code === 'RateTypeChanged') onRateChanged();
        else if (isVersionChangedFailure(failure)) onVersionChanged?.();
      }}
      onShowAllRows={paged ? undefined : onRows}
    />
  ) : null);

  return (
    <div className="open-commitment-page">
      <style>{styles}{eurPartStyles}{eurTableStyles}</style>
      <ReportFrame
        {...frame}
        definition={DEFINITION}
        calculation={calculationLines(notesFor('open-commitment')).map((line, index) => (index === 0 ? { ...line, text: VALUATION } : line))}
        dataVersion={data?.version}
        exportAction={figured ? <button type="button" className="btn primary sm" onClick={onExports}>Export</button> : null}
        scopeBar={(
          <section className="open-commitment-intro eur-scope" aria-label="Applied scope">
            {data && <p><strong>{covers(data)}</strong></p>}
            {data?.key_date && <p>Open amounts as they stand at {datedText(data.key_date)}, converted at the rate of that day. The dashboard date range does not filter them.</p>}
            <p>Applied company scope: <strong>{chosen}</strong></p>
            {narrowed && <p><strong>Only the rows are narrowed to {narrowed}. The total and the companies cover the whole company scope.</strong></p>}
            <EurSwitch value="eur" available={Boolean(summary.data)} reason={summary.loading ? 'Checking whether EUR is available' : eurReason(summary.error)}
              onChange={(next) => onGroupEurChange(next === 'eur')} />
            {eur && <EurLabelLine reportId="open-commitment" rateType={eur.rate_type} usedTypes={usedTypes(eur)} />}
            {eur?.companies?.length > 1 && <p className="eur-label">{EUR_SUM_NOTE}</p>}
            {rateChanged && eur && <p role="status">{eurRateTypeChanged(eur.rate_type)}</p>}
          </section>
        )}
        headline={(
          <span className="txt">
            <span className="cap">Open commitment, group currency EUR</span>
            <span className="big">{figured ? <EurFigure eur={eur} cell={eur} preferences={preferences} /> : '—'}</span>
            {without}
          </span>
        )}
        overview={(
          <>
            {status}
            {figured && (
              <section className="panel eur-panel" aria-label="Companies in EUR">
                <h2>Companies</h2>
                <EurCompanies eur={eur} preferences={preferences} measure="Open commitment" />
                <p className="muted">Lines are purchase order lines.</p>
              </section>
            )}
            {figured && (
              <EurChart key={`${companies}|${data.version}|${eur.rate_type}`} companies={companies} version={data.version}
                rateType={eur.rate_type} preferences={preferences} onReload={onReload} onRateChanged={onRateChanged}
                onVersionChanged={onVersionChanged} onPick={onPick} />
            )}
            {rows(false)}
          </>
        )}
        rows={(
          <>
            {status}
            {rows(true)}
            {itemsGroup && (
              <OrderItems
                key={[companies, itemsGroup.company_code, data.version, eur.rate_type].join('|')}
                companies={companies}
                group={itemsGroup}
                version={data.version}
                ageGroup={itemsGroup.ageGroup}
                onAgeGroup={onAgeGroup}
                onBack={onBack}
                onRefresh={() => { onBack(); onReload(); }}
                focusOnOpen={focusItems}
                eur={{ rateType: eur.rate_type, preferences, onRateChanged, onVersionChanged }}
              />
            )}
          </>
        )}
        exports={(
          <>
            {status}
            {figured && <Exports companies={companies} data={data} onRateChanged={onRateChanged}
              onVersionChanged={onVersionChanged} />}
          </>
        )}
        footNote={data
          ? <>Source: published open commitments · version {data.version} · Read only · subject to reconciliation</>
          : 'Source: published open commitments · Read only · subject to reconciliation'}
      />
    </div>
  );
}
