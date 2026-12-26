// Paid in group currency EUR (decision 37): the server's total, companies and lines, with the rate type and date rule,
// and its reasons when it has none. Nothing is converted or added here, and no other currency stands under a EUR label.
import { useEffect, useState } from 'react';
import { request, save, text } from '../../api.js';
import { datedText } from '../../date-format.js';
import {
  EUR_AMOUNT_FIELDS, EUR_FIELD_TYPES, EUR_NOTHING_PUBLISHED, EurCompanies, EurFigure, eurAmountColumns, eurReason,
  eurRefused, eurTableStyles, usedTypes,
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
import EurLineDrawer from '../../eur-line-detail.jsx';
import { noStop } from '../../sentence.js';
import styles from './styles.js';

const SERVICE = 'odata/v4/paid/';
const NOTES = notesFor('paid');
const DEFINITION = 'Gross vendor payments, with reversals on their own dates, by event month, in group currency EUR.';
const VALUATION = 'Each payment line is converted to EUR by the server at the translation date of the document that paid, '
  + 'reversed or cleared it, or at the date of that event where the document has none. A line without a rate has no EUR '
  + 'amount and is not counted as zero.';
const NO_LINES = 'No payment lines in this selection.';
const BAD_RANGE = 'Choose a complete, forward-moving dashboard date range to filter Paid by month.';
const ORDER = ['company_code', 'month', 'entry_class', 'source_year', 'payment_key', 'line_key', 'event_key'];

const columns = (preferences) => [
  { key: 'company_code', label: 'Company' },
  { key: 'month', label: 'Month' },
  { key: 'entry_class', label: 'Entry class' },
  { key: 'payment_key', label: 'Payment key' },
  { key: 'line_key', label: 'Line key' },
  ...eurAmountColumns(preferences, 'month'),
];
const SORT = {
  allowed: [...ORDER, ...EUR_AMOUNT_FIELDS],
  tieBreakers: ORDER,
  defaultField: 'month',
  defaultDirection: 'desc',
  fieldTypes: { month: 'date', ...EUR_FIELD_TYPES },
  labels: { ...Object.fromEntries(columns().map(({ key, label }) => [key, label])), source_year: 'Source year', event_key: 'Event key' },
};

// The summary in EUR is also how the company-currency page learns whether EUR can be chosen. A half range is not sent.
export const eurSummaryUrl = (view) => `${SERVICE}summary(companies=${text(view.companies)}`
  + `${view.from && view.to ? `,date_from=${view.from},date_to=${view.to}` : ''},currency_view='EUR')`;

function Exports({ view, period, summary, onRateChanged, onVersionChanged }) {
  const exporting = useExportRun();
  const [failure, setFailure] = useState('');
  async function download(format) {
    setFailure('');
    try {
      const response = await request(`${SERVICE}exportLinesEur(companies=${text(view.companies)},date_from='${period.from}',`
        + `date_to='${period.to}',format='${format}',expected_version=${summary.version},`
        + `expected_rate_type=${text(summary.eur.rate_type)})`);
      await save(response, `jod_paid_eur_v${summary.version}.${format}`);
    } catch (error) {
      if (isExportBusy(error)) throw error;
      if (error.code === 'RateTypeChanged') onRateChanged();
      else if (error.code === 'VersionChanged') onVersionChanged();
      else setFailure(error.message);
    }
  }
  return (
    <section aria-label="Exports">
      <p className="paid-export-note">The file holds every payment line of the chosen companies and event months, of every entry class, with EUR amount, original amount, rate type and rate date.</p>
      <div className="paid-exports" role="group" aria-label="Export Paid rows in EUR">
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

export default function PaidEur({
  view, period, summary, reload, onReload, rateChanged, onRateChanged, slice, preferences, onGroupEurChange,
  onRows, onExports, frame,
}) {
  const [sort, setSort] = useState(() => normalizeSort(null, SORT));
  const [selectedRow, setSelectedRow] = useState(null);
  // A version that changed under the page withholds the EUR figures until the report is refreshed.
  const [stale, setStale] = useState(null);
  const invalid = Boolean(period?.invalid);
  const versionChanged = Boolean(stale) && stale === summary.data;
  const data = invalid || versionChanged ? null : summary.data;
  // Nothing published for the selection is said as such, not as a failed check.
  const error = summary.error?.code === 'SourceNotPublished' ? EUR_NOTHING_PUBLISHED : summary.error;
  const eur = data?.eur;
  useEffect(() => { setSelectedRow(null); }, [reload, eur?.rate_type, view.companies, view.from, view.to]);
  const onVersionChanged = () => { setSelectedRow(null); setStale(summary.data); };
  const outside = data?.readiness === 'wrong-period';
  const companies = eur?.companies ?? [];
  const figured = Boolean(data) && !outside && companies.length > 0;
  const downOnly = data?.down_payments_only ?? [];
  const predicates = [];
  if (period && !invalid) predicates.push(`month ge ${odataLiteral(period.from)}`, `month le ${odataLiteral(period.to)}`);
  if (slice?.company_code) predicates.push(`company_code eq ${odataLiteral(slice.company_code)}`);
  if (slice?.entry_class) predicates.push(`entry_class eq ${odataLiteral(slice.entry_class)}`);

  const status = invalid ? <ReportStatePanel state="error" title="Invalid date range" reason={BAD_RANGE} />
    : versionChanged ? (
      <ReportStatePanel state="error" title="Version changed"
        reason="The publication version changed while exporting. Previous figures are withheld. Refresh the report before exporting again."
        onRetry={onReload} retryLabel="Refresh report" />
    ) : error ? (eurRefused(error) ? (
      <ReportStatePanel state="unsupported" title={eurReason(error)}
        reason="No figure is shown in Group EUR. Choose Company currency to see the figures of this report." />
    ) : (
      <ReportStatePanel state="error" reason={`Paid in EUR could not be loaded: ${noStop(error.message)}.`}
        onRetry={onReload} retryLabel="Refresh" />
    )) : !data ? <ReportStatePanel state="loading" skeleton="panel" />
      : outside ? (
        <ReportStatePanel state="empty" title="No data for these months"
          reason="The selected months are outside the published months, so no Paid is shown." />
      ) : null;

  // Said wherever a figure or a company is shown: who has no Paid figure, and why.
  const without = data && !outside ? (
    <>
      {downOnly.length > 0 && <p role="note">Down payments only, so no Paid figure: {downOnly.join(', ')}.</p>}
      {data.not_published.length > 0 && <p role="note">Not published: {data.not_published.join(', ')}.</p>}
      {data.readiness === 'partial' && <p role="note">Only part of the selected months is published.</p>}
    </>
  ) : null;

  const rows = (paged) => (data && !outside ? (
    <ReportRows
      key={reload}
      ariaLabel="Rows"
      heading="Rows"
      tableLabel="Paid rows table"
      tableClassName="plain-table paid-rows-table"
      columns={columns(preferences)}
      numberPreferences={preferences}
      rowKey={(row) => ORDER.map((key) => row[key]).join('|')}
      service={SERVICE}
      entity="LinesEur"
      params={[['companies', view.companies], ['expected_version', data.version], ['expected_rate_type', eur.rate_type]]}
      basePredicates={predicates}
      filterFields={[]}
      showFilters={false}
      sortSpec={SORT}
      sort={sort}
      onSortChange={setSort}
      paged={paged}
      emptyMessage={NO_LINES}
      onRefresh={onReload}
      drillLabel="Details"
      drillAriaLabel={(row) => `View details for payment ${row.payment_key} line ${row.line_key}`}
      drillIdentifier={(row) => `${row.payment_key} line ${row.line_key}`}
      onOpenRow={setSelectedRow}
      onError={(failure) => {
        setSelectedRow(null);
        if (failure.code === 'RateTypeChanged') onRateChanged();
        else if (failure.code === 'VersionChanged') onVersionChanged();
      }}
      onShowAllRows={paged ? undefined : onRows}
    />
  ) : null);

  const exportable = Boolean(data && !outside && period);
  const calculation = calculationLines(NOTES).map((line, index) => (index === 0 ? { ...line, text: VALUATION } : line));

  return (
    <>
      <style>{styles}{eurPartStyles}{eurTableStyles}</style>
      <ReportFrame
        {...frame}
        definition={DEFINITION}
        calculation={calculation}
        dataVersion={data?.version}
        exportAction={exportable ? <button type="button" className="btn primary sm" onClick={onExports}>Export</button> : null}
        scopeBar={(
          <div className="eur-scope">
            <p>Event months: <strong>{period && !invalid ? `${datedText(period.from)} to ${datedText(period.to)}` : invalid ? 'Invalid date range' : 'All months'}</strong></p>
            <EurSwitch value="eur" available={Boolean(summary.data)} reason={summary.loading ? 'Checking whether EUR is available' : eurReason(error)}
              onChange={(next) => onGroupEurChange(next === 'eur')} />
            {/* The switch is off without EUR figures, so the way back has its own button. */}
            {!summary.data && !summary.loading && (
              <button type="button" className="btn sm" onClick={() => onGroupEurChange(false)}>Show company currency</button>
            )}
            {eur && <EurLabelLine reportId="paid" rateType={eur.rate_type} postingDateLines={eur.posting_date_lines} usedTypes={usedTypes(eur)} />}
            {companies.length > 1 && <p className="eur-label">{EUR_SUM_NOTE}</p>}
            {rateChanged && eur && <p role="status">{eurRateTypeChanged(eur.rate_type)}</p>}
          </div>
        )}
        figure={figured ? (
          <div className="paid-figure">
            <p className="eyebrow">Paid, group currency EUR</p>
            <p className="paid-figure-big"><EurFigure eur={eur} cell={eur} preferences={preferences} /></p>
            {without}
          </div>
        ) : null}
        overview={(
          <>
            {status}
            {!figured && without}
            {figured && (
              <section className="panel eur-panel" aria-label="Companies in EUR">
                <h2>Companies</h2>
                <EurCompanies eur={eur} preferences={preferences} measure="Paid" />
                <p className="muted">Lines are vendor payment lines.</p>
              </section>
            )}
            {rows(false)}
          </>
        )}
        rows={<>{status}{rows(true)}</>}
        exports={(
          <>
            {status}
            {exportable && <Exports view={view} period={period} summary={data} onRateChanged={onRateChanged}
              onVersionChanged={onVersionChanged} />}
            {data && !outside && !period && <p className="paid-export-note">Select a dashboard date range to enable month-scoped CSV and Excel exports.</p>}
          </>
        )}
        drawer={selectedRow ? (
          <EurLineDrawer
            kicker="Paid line"
            title={selectedRow.payment_key}
            facts={[
              ['Company', selectedRow.company_code ?? '—'],
              ['Month', datedText(selectedRow.month ?? '—')],
              ['Entry class', selectedRow.entry_class ?? '—'],
              ['Source year', selectedRow.source_year ?? '—'],
              ['Payment key', selectedRow.payment_key ?? '—'],
              ['Line key', selectedRow.line_key ?? '—'],
              ['Event key', selectedRow.event_key ?? '—'],
            ]}
            row={selectedRow}
            onClose={() => setSelectedRow(null)}
            note="Values are shown exactly as returned for this line in group currency EUR. The original amount, rate and rate date are shown beside the EUR amount; nothing is converted or totalled here."
          />
        ) : null}
        onCloseDrawer={() => setSelectedRow(null)}
        drawerLabel="Paid line details in EUR"
        footNote={data
          ? <>Source: published payments · version {data.version} · Read only · subject to reconciliation</>
          : 'Source: published payments · Read only · subject to reconciliation'}
      />
    </>
  );
}
