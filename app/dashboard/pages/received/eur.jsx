// Received in group currency EUR (decision 37): the server's totals by company, its receipt lines, the rate type and date
// rule, and its reasons when it has none. Nothing is converted or added here, and no other currency stands under a EUR
// label.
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
import { receivedEventKind } from '../po-overview/procurement-cf.js';
import styles from './styles.js';

const SERVICE = 'odata/v4/received/';
const NOTES = notesFor('received');
const DEFINITION = 'Goods receipt events valued at the current purchase order price, in group currency EUR.';
const VALUATION = 'Each goods receipt event is valued at the current PO price (quantity times PO net price divided by price '
  + 'unit), not the SAP-posted receipt value. The server converts it to EUR at its posting date. A line without a rate has '
  + 'no EUR amount and is not counted as zero.';
const NO_LINES = 'No receipt events in this selection.';
const ORDER = [
  'company_code', 'posting_date', 'document_key', 'line_key', 'year_key', 'receipt_key', 'receipt_line', 'account_assignment',
];

const columns = (preferences) => [
  { key: 'company_code', label: 'Company' },
  { key: 'posting_date', label: 'Posting date' },
  {
    key: 'event_type',
    label: 'Event type',
    sortable: false,
    render: (row) => receivedEventKind({ amount_document: row.original_amount }).label,
  },
  { key: 'document_key', label: 'PO document' },
  { key: 'line_key', label: 'PO line' },
  { key: 'receipt_key', label: 'Receipt document' },
  { key: 'receipt_line', label: 'Receipt line' },
  ...eurAmountColumns(preferences, 'posting_date'),
];
const SORT = {
  allowed: [...ORDER, ...EUR_AMOUNT_FIELDS],
  tieBreakers: ORDER,
  defaultField: 'posting_date',
  defaultDirection: 'desc',
  fieldTypes: { posting_date: 'date', ...EUR_FIELD_TYPES },
  labels: {
    ...Object.fromEntries(columns().map(({ key, label }) => [key, label])),
    year_key: 'Year', account_assignment: 'Account assignment',
  },
};

const dates = (view) => (view.from && view.to ? `,date_from=${view.from},date_to=${view.to}` : '');

// The totals in EUR are also how the company-currency page learns whether EUR can be chosen.
export const eurTotalsUrl = (view) => `${SERVICE}totalsEur(companies=${text(view.companies)}${dates(view)})`;

function Exports({ view, totals, onRateChanged, onVersionChanged }) {
  const exporting = useExportRun();
  const [failure, setFailure] = useState('');
  async function download(format) {
    setFailure('');
    try {
      const response = await request(`${SERVICE}exportLinesEur(companies=${text(view.companies)}${dates(view)},`
        + `format='${format}',expected_version=${totals.version},expected_rate_type=${text(totals.eur.rate_type)})`);
      await save(response, `jod_received_eur_v${totals.version}.${format}`);
    } catch (error) {
      if (isExportBusy(error)) throw error;
      if (error.code === 'RateTypeChanged') onRateChanged();
      else if (error.code === 'VersionChanged') onVersionChanged();
      else setFailure(error.message);
    }
  }
  return (
    <section aria-label="Exports">
      <p className="received-exports-note">The file holds every receipt event of the chosen companies and posting dates, with EUR amount, original amount, rate type and rate date.</p>
      <div className="received-exports" role="group" aria-label="Export received events in EUR">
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

export default function ReceivedEur({
  view, totals, reload, onReload, rateChanged, onRateChanged, slice, preferences, onGroupEurChange, onRows, onExports,
  frame,
}) {
  const [sort, setSort] = useState(() => normalizeSort(null, SORT));
  const [selectedRow, setSelectedRow] = useState(null);
  // A version that changed under the page withholds the EUR figures until the report is refreshed.
  const [stale, setStale] = useState(null);
  const versionChanged = Boolean(stale) && stale === totals.data;
  const data = versionChanged ? null : totals.data;
  // Nothing published for the selection is said as such, not as a failed check.
  const error = totals.error?.code === 'SourceNotPublished' ? EUR_NOTHING_PUBLISHED : totals.error;
  const eur = data?.eur;
  useEffect(() => { setSelectedRow(null); }, [reload, eur?.rate_type, view.companies, view.from, view.to]);
  const outside = data?.readiness === 'wrong-period';
  const figured = Boolean(data) && !outside;
  const onVersionChanged = () => { setSelectedRow(null); setStale(totals.data); };
  const predicates = view.from && view.to ? [`posting_date ge ${view.from}`, `posting_date le ${view.to}`] : [];
  if (slice?.company_code) predicates.push(`company_code eq ${odataLiteral(slice.company_code)}`);

  const status = versionChanged ? (
    <ReportStatePanel state="error" title="Version changed"
      reason="The publication version changed while exporting. Previous figures are withheld. Refresh the report before exporting again."
      onRetry={onReload} retryLabel="Refresh report" />
  ) : error ? (eurRefused(error) ? (
    <ReportStatePanel state="unsupported" title={eurReason(error)}
      reason="No figure is shown in Group EUR. Choose Company currency to see the figures of this report." />
  ) : (
    <ReportStatePanel state="error" reason={`Received in EUR could not be loaded: ${noStop(error.message)}.`}
      onRetry={onReload} retryLabel="Refresh" />
  )) : !data ? <ReportStatePanel state="loading" skeleton="panel" />
    : outside ? (
      <ReportStatePanel state="empty" title="No data for these dates"
        reason="The selected dates are outside the published posting dates, so no Received is shown." />
    ) : null;

  // Said wherever a figure or a company is shown.
  const without = figured ? (
    <>
      {data.not_published.length > 0 && <p role="note">Not published: {data.not_published.join(', ')}.</p>}
      {data.readiness === 'partial' && <p role="note">Only part of the selected dates is published.</p>}
    </>
  ) : null;

  const rows = (paged) => (figured ? (
    <ReportRows
      key={reload}
      ariaLabel="Rows"
      heading="Rows"
      tableLabel="Received events table"
      tableClassName="plain-table received-table"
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
      drillAriaLabel={(row) => `View details for PO document ${row.document_key} receipt ${row.receipt_key}`}
      drillIdentifier={(row) => `${row.document_key} receipt ${row.receipt_key}`}
      onOpenRow={setSelectedRow}
      onError={(failure) => {
        setSelectedRow(null);
        if (failure.code === 'RateTypeChanged') onRateChanged();
        else if (failure.code === 'VersionChanged') onVersionChanged();
      }}
      onShowAllRows={paged ? undefined : onRows}
    />
  ) : null);

  const calculation = calculationLines(NOTES).map((line, index) => (index === 0 ? { ...line, text: VALUATION } : line));

  return (
    <>
      <style>{styles}{eurPartStyles}{eurTableStyles}</style>
      <ReportFrame
        {...frame}
        definition={DEFINITION}
        calculation={calculation}
        dataVersion={data?.version}
        exportAction={figured ? <button type="button" className="btn primary sm" onClick={onExports}>Export</button> : null}
        scopeBar={(
          <div className="eur-scope">
            <p>Posting dates: <strong>{view.from && view.to ? `${datedText(view.from)} to ${datedText(view.to)}` : 'All dates'}</strong></p>
            <EurSwitch value="eur" available={Boolean(totals.data)} reason={totals.loading ? 'Checking whether EUR is available' : eurReason(error)}
              onChange={(next) => onGroupEurChange(next === 'eur')} />
            {/* The switch is off without EUR figures, so the way back has its own button. */}
            {!totals.data && !totals.loading && (
              <button type="button" className="btn sm" onClick={() => onGroupEurChange(false)}>Show company currency</button>
            )}
            {eur && <EurLabelLine reportId="received" rateType={eur.rate_type} usedTypes={usedTypes(eur)} />}
            {(eur?.companies?.length ?? 0) > 1 && <p className="eur-label">{EUR_SUM_NOTE}</p>}
            {rateChanged && eur && <p role="status">{eurRateTypeChanged(eur.rate_type)}</p>}
          </div>
        )}
        figure={figured ? (
          <div className="received-figure">
            <p className="received-figure-title">Received, group currency EUR</p>
            <p className="received-figure-big"><EurFigure eur={eur} cell={eur} preferences={preferences} /></p>
            {without}
          </div>
        ) : null}
        overview={(
          <>
            {status}
            {figured && (
              <section className="panel eur-panel" aria-label="Companies in EUR">
                <h2>Companies</h2>
                <EurCompanies eur={eur} preferences={preferences} measure="Received" />
                <p className="muted">Lines are goods receipt events.</p>
              </section>
            )}
            {rows(false)}
          </>
        )}
        rows={<>{status}{rows(true)}</>}
        exports={(
          <>
            {status}
            {figured && <Exports view={view} totals={data} onRateChanged={onRateChanged}
              onVersionChanged={onVersionChanged} />}
          </>
        )}
        drawer={selectedRow ? (
          <EurLineDrawer
            kicker="Received event"
            title={selectedRow.document_key}
            facts={[
              ['Company', selectedRow.company_code ?? '—'],
              ['Posting date', datedText(selectedRow.posting_date ?? '—')],
              ['Event type', receivedEventKind({ amount_document: selectedRow.original_amount }).label],
              ['PO document', selectedRow.document_key ?? '—'],
              ['PO line', selectedRow.line_key ?? '—'],
              ['Year', selectedRow.year_key ?? '—'],
              ['Receipt document', selectedRow.receipt_key ?? '—'],
              ['Receipt line', selectedRow.receipt_line ?? '—'],
              ['Account assignment', selectedRow.account_assignment ?? '—'],
            ]}
            row={selectedRow}
            onClose={() => setSelectedRow(null)}
            note="Values are shown exactly as returned for this receipt event in group currency EUR. The original amount, rate and rate date are shown beside the EUR amount; nothing is converted or totalled here."
          />
        ) : null}
        onCloseDrawer={() => setSelectedRow(null)}
        drawerLabel="Received event details in EUR"
        footNote={data
          ? <>Source: published receipts · version {data.version} · Read only · subject to reconciliation</>
          : 'Source: published receipts · Read only · subject to reconciliation'}
      />
    </>
  );
}
