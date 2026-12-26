// Order statuses in group currency EUR (decision 37): the server's PO-line status groups, each line at its order date,
// with their export. Payment statuses have no EUR figure and stay in document currency. Nothing is added here.
import { useState } from 'react';
import { request, save, text } from '../../api.js';
import { eurGroupAmount, eurReason, eurRefused } from '../../eur-figures.jsx';
import { EurLabelLine } from '../../eur-parts.jsx';
import { eurRateTypeChanged } from '../../eur-view.js';
import { useExportRun } from '../../export-run.jsx';
import { isExportBusy } from '../../export-limits.js';
import { ReportRows } from '../../report-rows.jsx';
import { normalizeSort } from '../../report-rows.js';
import { ReportStatePanel } from '../../report-status.jsx';
import { noStop } from '../../sentence.js';

export const LIFECYCLE_SERVICE = 'odata/v4/lifecycle/';
export const PAYMENT_ONLY = ["group_kind eq 'PAYMENT'"];

const SELECT = ['version', 'rate_type', 'company_code', 'category', 'dimension', 'status', 'amount_eur', 'line_count',
  'lines_without_rate', 'eur_status'];
const columns = (preferences) => [
  { key: 'company_code', label: 'Company' },
  { key: 'category', label: 'Category' },
  { key: 'dimension', label: 'Dimension' },
  { key: 'status', label: 'Status' },
  { key: 'amount_eur', label: 'EUR amount', amount: true, render: (row) => eurGroupAmount(row, preferences) },
  { key: 'line_count', label: 'Lines', amount: true },
];
const SORT = {
  allowed: columns().map(({ key }) => key),
  tieBreakers: ['company_code', 'category', 'dimension', 'status'],
  defaultField: 'line_count',
  defaultDirection: 'desc',
  fieldTypes: { line_count: 'count', amount_eur: 'amount' },
  labels: Object.fromEntries(columns().map(({ key, label }) => [key, label])),
};

export function OrderStatusesEur({ eur, companies, version, filters, filterFields, paged, preferences, onRefresh, onShowAllRows, onVersionChanged }) {
  const [sort, setSort] = useState(() => normalizeSort(null, SORT));
  return (
    <>
      <h3>Order statuses, in EUR</h3>
      {!eur.ready && !eur.error && <ReportStatePanel state="loading" skeleton="table" />}
      {eur.error && (eurRefused(eur.error)
        ? <ReportStatePanel state="unsupported" title={eurReason(eur.error)}
            reason="No order status amount is shown in Group EUR. Choose Document currency to see them." />
        : <ReportStatePanel state="error" reason={`Order statuses in EUR could not be loaded: ${noStop(eur.error.message)}.`}
            onRetry={onRefresh} retryLabel="Refresh report" />)}
      {eur.ready && <>
        {eur.rateType && <EurLabelLine reportId="lifecycle" rateType={eur.rateType} />}
        {eur.rateChanged && eur.rateType && <p role="status">{eurRateTypeChanged(eur.rateType)}</p>}
        <ReportRows
          key={eur.run}
          ariaLabel="Order statuses in EUR rows"
          heading=""
          tableLabel="Order statuses in EUR"
          tableClassName="plain-table po-overview-rows-table"
          columns={columns(preferences)}
          numberPreferences={preferences}
          rowKey={(row) => `${row.company_code}|${row.category}|${row.dimension}|${row.status}`}
          service={LIFECYCLE_SERVICE}
          entity="StatusesEur"
          params={[['companies', companies], ['$select', SELECT.join(',')], ['expected_version', version],
            ...(eur.rateType ? [['expected_rate_type', eur.rateType]] : [])]}
          filters={filters}
          filterFields={filterFields}
          sortSpec={SORT}
          sort={sort}
          onSortChange={(next) => setSort(normalizeSort(next, SORT))}
          paged={paged}
          blocked={version === null}
          blockedMessage="No rows were returned. Publication status and measures are unknown; an empty result does not mean zero."
          emptyMessage="No order status rows were returned. An empty result does not mean zero."
          loadingMessage="Loading order statuses in EUR…"
          onRefresh={onRefresh}
          onError={(failure) => {
            if (failure.code === 'RateTypeChanged') eur.onRateChanged();
            else if (failure.code === 'VersionChanged') onVersionChanged?.();
          }}
          onShowAllRows={paged ? undefined : onShowAllRows}
        />
      </>}
    </>
  );
}

// The same file the service makes of the order statuses in EUR; the document-currency file stays beside it.
export function OrderStatusesEurExport({ eur, companies, version, onVersionChanged }) {
  const exporting = useExportRun();
  const [failure, setFailure] = useState('');
  async function download(format) {
    setFailure('');
    try {
      const response = await request(`${LIFECYCLE_SERVICE}exportStatusesEur(companies=${text(companies)},format='${format}',`
        + `expected_version=${version},expected_rate_type=${text(eur.rateType)})`);
      await save(response, `jod_po-overview-order-statuses-eur_v${version}.${format}`);
    } catch (error) {
      if (isExportBusy(error)) throw error;
      if (error.code === 'RateTypeChanged') eur.onRateChanged();
      else if (error.code === 'VersionChanged') onVersionChanged();
      else setFailure(error.message);
    }
  }
  return (
    <div className="po-overview-export-menu-row">
      <span>Order statuses in EUR · version {version}</span>
      <div className="po-overview-exports" role="group" aria-label="Export order statuses in EUR">
        {[['csv', 'CSV'], ['xlsx', 'Excel']].map(([format, label]) => (
          <button type="button" key={format} aria-label={`Export order statuses in EUR ${label}`} disabled={exporting.running(format)}
            onClick={() => exporting.run(format, () => download(format))}>{label}</button>
        ))}
        {exporting.status}
      </div>
      {failure && <p role="alert" className="po-overview-error">The file could not be created: {noStop(failure)}.</p>}
    </div>
  );
}
