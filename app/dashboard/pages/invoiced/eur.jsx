// Invoiced in group currency EUR (decision 37): the server's total, companies, months, supplier classes and lines,
// with the rate type and date rule, and its reasons when it has none. Nothing is converted or added here, and no
// other currency stands under a EUR label.
import { useEffect, useState } from 'react';
import { dated, request, save, text } from '../../api.js';
import {
  EUR_AMOUNT_FIELDS, EUR_FIELD_TYPES, EurCell, EurCompanies, EurFigure, eurAmountColumns, eurReason, eurRefused,
  eurTableStyles, money, useEurRead, usedTypes,
} from '../../eur-figures.jsx';
import { isEurVersionChanged } from '../../eur-refused-export.js';
import { EurAmount, EurLabelLine, EurSwitch, eurPartStyles } from '../../eur-parts.jsx';
import { EUR_SUM_NOTE, eurRateTypeChanged } from '../../eur-view.js';
import { EXPORT_LIMIT_TEXT, isExportBusy } from '../../export-limits.js';
import { useExportRun } from '../../export-run.jsx';
import { MigrationNote } from '../../migration-note.jsx';
import { calculationLines, notesFor, SUPPLIER_CLASS_ORIGIN_NOTE } from '../../report-notes.js';
import { ReportFrame } from '../../report-frame.jsx';
import { ReportRows } from '../../report-rows.jsx';
import { normalizeSort, odataLiteral } from '../../report-rows.js';
import { ReportStatePanel } from '../../report-status.jsx';
import { datedText } from '../../date-format.js';
import EurLineDrawer from '../../eur-line-detail.jsx';
import { noStop } from '../../sentence.js';
import styles from './styles.js';
import { isKnownOrigin, monthLabel, originLabel, readinessInfo } from './view.js';

const SERVICE = 'odata/v4/invoiced/';
const NOTES = notesFor('invoiced');
const ORDER = ['company_code', 'posting_date', 'document_key', 'line_key'];
const DEFINITION = 'Invoiced, signed and net of tax, with credits and reversals netted, by posting date, in group currency EUR.';
const VALUATION = 'Each invoice line is converted to EUR by the server at its translation date, or its posting date where it has '
  + 'none. A line without a rate has no EUR amount and is not counted as zero.';
const NO_LINES = 'No invoice lines in this selection. This does not establish a zero invoiced amount.';

const fields = ['company_code', 'posting_date', 'document_key', 'line_key', 'origin', 'event_kind'];
const columns = (preferences) => [
  { key: 'company_code', label: 'Company' },
  { key: 'posting_date', label: 'Posting date' },
  { key: 'document_key', label: 'Document key' },
  { key: 'line_key', label: 'Line key' },
  { key: 'origin', label: 'Source', render: (row) => originLabel(row.origin) },
  { key: 'event_kind', label: 'Event' },
  ...eurAmountColumns(preferences, 'posting_date'),
];
const SORT = {
  allowed: [...fields, ...EUR_AMOUNT_FIELDS],
  tieBreakers: ORDER,
  defaultField: 'posting_date',
  defaultDirection: 'desc',
  fieldTypes: { posting_date: 'date', ...EUR_FIELD_TYPES },
  labels: Object.fromEntries(columns().map(({ key, label }) => [key, label])),
};

const eurUrl = (name, view) => `${SERVICE}${name}(companies=${text(view.companies)}${dated(view)},currency_view='EUR')`;
export const eurSummaryUrl = (view) => eurUrl('summary', view);
// In company currency the page only needs to know whether EUR can be chosen: the smaller headline answers that.
export const eurProbeUrl = (view) => eurUrl('headline', view);

// The other reads of the page, held to the version and the rate type of the summary.
const pinned = (name, view, summary) => (summary ? `${SERVICE}${name}(companies=${text(view.companies)}${dated(view)},`
  + `expected_version=${summary.version},currency_view='EUR',expected_rate_type=${text(summary.eur.rate_type)})` : null);

const CLASSES = [
  ['CREDITOR', 'Creditor'], ['SUBCONTRACTOR', 'Subcontractor'], ['INTERNAL_EMPLOYEE', 'Internal employee'],
  ['INTERCOMPANY', 'Intercompany'], ['PROVISIONAL_OTHER', 'Provisional other'], ['UNCLASSIFIED', 'Unclassified'],
];

function Part({ label, read, onReload, children }) {
  return (
    <section className="panel eur-panel" aria-label={label}>
      <h2>{label}</h2>
      {read.loading && <ReportStatePanel state="loading" skeleton="panel" />}
      {read.error && (
        <ReportStatePanel state="error" reason={`${label} could not be loaded: ${noStop(read.error.message)}.`}
          onRetry={onReload} retryLabel="Refresh" />
      )}
      {read.data && children(read.data)}
    </section>
  );
}

function Months({ data, preferences, onMonth }) {
  const months = data.eur.months ?? [];
  if (!months.length) return <p className="muted">{NO_LINES}</p>;
  return (
    <div className="eur-table-wrap" role="region" aria-label="Monthly EUR amounts" tabIndex={0}>
      <table className="plain-table eur-table">
        <thead><tr><th scope="col">Month</th><th scope="col" className="amount">Invoiced, EUR</th><th scope="col" className="amount">Lines</th></tr></thead>
        <tbody>
          {months.map((row) => (
            <tr key={row.month}>
              <th scope="row"><button type="button" className="linkish" onClick={() => onMonth(row.month)}>{monthLabel(row.month)}</button></th>
              <td className="amount"><EurCell cell={row} preferences={preferences} /></td>
              <td className="amount">{row.lines}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function classAmount(bucket, preferences) {
  if (!bucket) return '—';
  if (bucket.amount === null || bucket.amount === undefined) return <EurAmount state="no-rate" />;
  return <EurAmount state={bucket.lines_without_rate ? 'incomplete' : 'ready'} amount={money(bucket.amount, 'EUR', preferences)} />;
}

function Classes({ data, preferences }) {
  if (!data.groups.length) return <p className="muted">{NO_LINES}</p>;
  return (
    <>
      <p className="muted">{SUPPLIER_CLASS_ORIGIN_NOTE} Supplier-key mapping is not certified or reconciled to SAP.</p>
      <div className="eur-table-wrap" role="region" aria-label="EUR amounts by supplier class" tabIndex={0}>
        <table className="plain-table eur-table">
          <thead><tr><th scope="col">Company</th>{CLASSES.map(([key, label]) => <th scope="col" className="amount" key={key}>{label}, EUR</th>)}</tr></thead>
          <tbody>
            {data.groups.map((group) => (
              <tr key={group.company_code}>
                <th scope="row">{group.company_code}</th>
                {CLASSES.map(([key]) => (
                  <td className="amount" key={key}>{classAmount(group.buckets.find((item) => item.bucket === key), preferences)}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

// PO and No PO of each company, as the summary gives them; an origin outside the two is shown and not counted.
function Origins({ data, preferences }) {
  if (!data.totals.length) return null;
  const unresolved = data.totals.some((row) => !isKnownOrigin(row.origin));
  return (
    <section className="panel eur-panel" aria-label="PO and No PO in EUR">
      <h2>PO and No PO</h2>
      <div className="eur-table-wrap" role="region" aria-label="EUR amounts by source" tabIndex={0}>
        <table className="plain-table eur-table">
          <thead><tr><th scope="col">Company</th><th scope="col">Source</th><th scope="col" className="amount">Invoiced, EUR</th><th scope="col" className="amount">Lines</th></tr></thead>
          <tbody>
            {data.totals.map((row) => (
              <tr key={`${row.company_code} ${row.origin}`}>
                <th scope="row">{row.company_code}</th>
                <td>{originLabel(row.origin)}</td>
                <td className="amount"><EurCell cell={row} preferences={preferences} /></td>
                <td className="amount">{row.lines}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {unresolved && <p className="muted">Lines of unresolved origin are shown here and are not in the Invoiced total.</p>}
    </section>
  );
}

function Exports({ view, summary, onRateChanged, onVersionChanged }) {
  const exporting = useExportRun();
  const [failure, setFailure] = useState('');
  async function download(format) {
    setFailure('');
    try {
      const response = await request(`${SERVICE}exportLinesEur(companies=${text(view.companies)}${dated(view)},format='${format}',`
        + `expected_version=${summary.version},expected_rate_type=${text(summary.eur.rate_type)})`);
      await save(response, `jod_invoiced_eur_v${summary.version}.${format}`);
    } catch (error) {
      if (isExportBusy(error)) throw error;
      if (error.code === 'RateTypeChanged') onRateChanged();
      else if (isEurVersionChanged(error)) onVersionChanged();
      else setFailure(error.message);
    }
  }
  return (
    <section aria-label="Exports">
      <p className="muted">The file holds every invoice line of the chosen companies and posting dates, with EUR amount, original amount, rate type and rate date. A Rows filter does not change it. {EXPORT_LIMIT_TEXT}</p>
      <div className="eur-exports" role="group" aria-label="Export Invoiced rows in EUR">
        {[['csv', 'Export CSV'], ['xlsx', 'Export Excel']].map(([format, label]) => (
          <button type="button" className="btn" key={format} disabled={exporting.running(format)}
            onClick={() => exporting.run(format, () => download(format))}>{label}</button>
        ))}
      </div>
      {exporting.status}
      {failure && <p role="alert">The file could not be created: {noStop(failure)}.</p>}
    </section>
  );
}

export default function InvoicedEur({
  view, summary, reload, onReload, rateChanged, onRateChanged, bounds, outsideMessage, slice, preferences,
  onGroupEurChange, onMonth, onRows, onExports, frame, stale = false, onVersionChanged, drill = null,
}) {
  const [sort, setSort] = useState(() => normalizeSort(null, SORT));
  const [selectedRow, setSelectedRow] = useState(null);
  // A version that changed under the page withholds the EUR figures until the report is refreshed.
  const staleVersion = Boolean(stale);
  // A Home month drill is held to the version and rate type it was opened from; another one withholds everything
  // until the reader refreshes, as a version change already does.
  const drillChanged = Boolean(drill && summary.data && (
    (Number.isInteger(drill.version) && summary.data.version !== drill.version)
    || (drill.rateType && summary.data.eur?.rate_type !== drill.rateType)));
  const initialData = staleVersion || drillChanged ? null : summary.data;
  const months = useEurRead(pinned('monthly', view, initialData), reload);
  const classes = useEurRead(pinned('supplierSpend', view, initialData), reload);
  const partVersionChanged = isEurVersionChanged(months.error) || isEurVersionChanged(classes.error);
  useEffect(() => {
    if (partVersionChanged) onVersionChanged?.();
  }, [partVersionChanged, onVersionChanged]);
  const versionChanged = staleVersion || partVersionChanged || isEurVersionChanged(summary.error) || drillChanged;
  const data = versionChanged ? null : summary.data;
  const eur = data?.eur;
  useEffect(() => { setSelectedRow(null); }, [reload, eur?.rate_type, view.companies, view.from, view.to]);
  const several = (eur?.companies.length ?? 0) > 1;
  const readiness = data ? readinessInfo(data, view) : null;
  const hasLines = Boolean(eur && eur.lines > 0);
  const predicates = [];
  if (bounds.from) predicates.push(`posting_date ge ${bounds.from}`);
  if (bounds.to) predicates.push(`posting_date le ${bounds.to}`);
  if (slice?.company_code) predicates.push(`company_code eq ${odataLiteral(slice.company_code)}`);
  if (slice?.origin) predicates.push(`origin eq ${odataLiteral(slice.origin)}`);

  const status = versionChanged ? (
    <ReportStatePanel state="error" title="Version changed"
      reason="The data version changed while this report was loading, paging, or exporting. Previous figures and exports are withheld. Refresh the report before exporting again."
      onRetry={onReload} retryLabel="Refresh report" />
  ) : summary.error ? (eurRefused(summary.error) ? (
    <ReportStatePanel state="unsupported" title={eurReason(summary.error)}
      reason="No figure is shown in Group EUR. Choose Company currency to see the figures of this report." />
  ) : (
    <ReportStatePanel state="error" reason={`Invoiced in EUR could not be loaded: ${noStop(summary.error.message)}.`}
      onRetry={onReload} retryLabel="Refresh" />
  )) : !data ? <ReportStatePanel state="loading" skeleton="panel" /> : null;

  const rows = (paged) => (hasLines ? (
    <ReportRows
      key={reload}
      ariaLabel="Rows"
      heading="Rows"
      tableLabel="Invoiced rows table"
      tableClassName="plain-table invoiced-rows-table"
      columns={columns(preferences)}
      numberPreferences={preferences}
      rowKey={(row) => `${row.company_code} ${row.document_key} ${row.line_key}`}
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
      blocked={bounds.noOverlap}
      blockedMessage={outsideMessage}
      emptyMessage={NO_LINES}
      onRefresh={onReload}
      drillLabel="Details"
      drillAriaLabel={(row) => `View details for document ${row.document_key} line ${row.line_key}`}
      drillIdentifier={(row) => `${row.document_key} line ${row.line_key}`}
      onOpenRow={setSelectedRow}
      onError={(failure) => {
        setSelectedRow(null);
        if (failure.code === 'RateTypeChanged') onRateChanged();
        else if (isEurVersionChanged(failure)) onVersionChanged?.();
      }}
      onShowAllRows={paged ? undefined : onRows}
    />
  ) : data ? <ReportStatePanel state="empty" title="No matching data" reason={NO_LINES} /> : null);

  const calculation = calculationLines(NOTES).map((line, index) => (index === 0 ? { ...line, text: VALUATION } : line));

  return (
    <>
      <style>{styles}{eurPartStyles}{eurTableStyles}</style>
      <ReportFrame
        {...frame}
        definition={DEFINITION}
        calculation={calculation}
        dataVersion={data?.version}
        exportAction={hasLines ? <button type="button" className="btn primary sm" onClick={onExports}>Export</button> : null}
        scopeBar={(
          <div className="eur-scope">
            <p>Posting dates: <strong>{view.from && view.to ? `${datedText(view.from)} to ${datedText(view.to)}` : 'All dates'}</strong></p>
            <EurSwitch value="eur" available={Boolean(summary.data)} reason={summary.loading ? 'Checking whether EUR is available' : eurReason(summary.error)}
              onChange={(next) => onGroupEurChange(next === 'eur')} />
            {/* The switch is off without EUR figures, so the way back has its own button. */}
            {!summary.data && !summary.loading && (
              <button type="button" className="btn sm" onClick={() => onGroupEurChange(false)}>Show company currency</button>
            )}
            {eur && <EurLabelLine reportId="invoiced" rateType={eur.rate_type} postingDateLines={eur.posting_date_lines} usedTypes={usedTypes(eur)} />}
            {several && <p className="eur-label">{EUR_SUM_NOTE}</p>}
            {rateChanged && eur && <p role="status">{eurRateTypeChanged(eur.rate_type)}</p>}
          </div>
        )}
        figure={hasLines ? (
          <div className="invoiced-figure">
            <p className="eyebrow">Invoiced, group currency EUR</p>
            <p className="invoiced-figure-big"><EurFigure eur={eur} cell={eur} preferences={preferences} /></p>
            <MigrationNote entries={data.migration_entries} basis="EUR" />
          </div>
        ) : null}
        overview={(
          <>
            {status}
            {readiness && <ReportStatePanel {...readiness} />}
            {eur && eur.companies.length > 0 && (
              <section className="panel eur-panel" aria-label="Companies in EUR">
                <h2>Companies</h2>
                <EurCompanies eur={eur} preferences={preferences} measure="Invoiced" />
              </section>
            )}
            {data && <Origins data={data} preferences={preferences} />}
            {data && <Part label="By month" read={months} onReload={onReload}>{(answer) => <Months data={answer} preferences={preferences} onMonth={onMonth} />}</Part>}
            {data && <Part label="Supplier classes" read={classes} onReload={onReload}>{(answer) => <Classes data={answer} preferences={preferences} />}</Part>}
            {rows(false)}
          </>
        )}
        rows={<>{status}{rows(true)}</>}
        exports={(
          <>
            {status}
            {hasLines && <Exports view={view} summary={data} onRateChanged={onRateChanged} onVersionChanged={onVersionChanged} />}
            {data && !hasLines && <ReportStatePanel state="unsupported" title="Export not available" reason={NO_LINES} />}
          </>
        )}
        drawer={selectedRow ? (
          <EurLineDrawer
            kicker="Invoiced line"
            title={selectedRow.document_key}
            facts={[
              ['Company', selectedRow.company_code ?? '—'],
              ['Posting date', datedText(selectedRow.posting_date ?? '—')],
              ['Document', selectedRow.document_key ?? '—'],
              ['Line', selectedRow.line_key ?? '—'],
              ['Source', selectedRow.origin ? originLabel(selectedRow.origin) : '—'],
              ['Event kind', selectedRow.event_kind ?? '—'],
            ]}
            row={selectedRow}
            onClose={() => setSelectedRow(null)}
            note="Values are shown exactly as returned for this line in group currency EUR. The original amount, rate and rate date are shown beside the EUR amount; nothing is converted or totalled here."
          />
        ) : null}
        onCloseDrawer={() => setSelectedRow(null)}
        drawerLabel="Invoice line details in EUR"
        footNote={data
          ? <>Source: published invoices · Data version {data.version} · Read only · subject to reconciliation</>
          : 'Source: published invoices · Read only · subject to reconciliation'}
      />
    </>
  );
}
