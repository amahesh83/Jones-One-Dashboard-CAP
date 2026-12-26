// Allocation in group currency EUR (decision 37): the server's total, companies, category groups and share lines,
// with the rate type and date rule, and its reasons when it has none. Nothing is converted or added here, and no
// other currency stands under a EUR label.
import { text } from '../../api.js';
import {
  EUR_AMOUNT_FIELDS, EUR_FIELD_TYPES, EurCompanies, EurFigure, eurAmountColumns, eurGroupAmount, eurReason, eurRefused,
} from '../../eur-figures.jsx';
import { calculationLines } from '../../report-notes.js';
import { ReportRows } from '../../report-rows.jsx';
import { ReportStatePanel } from '../../report-status.jsx';
import { ReportNumber } from '../../report-values.jsx';
import { UnpublishedState } from '../../report-unpublished.jsx';
import { failureMessageFor, isUnpublishedFailure } from '../../service-state.js';
import { ACCOUNT_ASSIGNMENT_FIELDS } from './logic.js';

const SERVICE = 'odata/v4/allocation/';
export const EUR_DEFINITION = 'Planned purchase order line amounts split once across their planned account lines, in group currency EUR; not reconciled to SAP.';
export const EUR_EXPLANATION = 'Each selected planned purchase order line is converted to EUR by the server at its order date and split as the line itself is. The browser converts and totals nothing.';
const VALUATION = 'Each planned order line is converted to EUR by the server at the rate of its order date, then split once across its account lines. A line without a rate has no EUR amount and is not counted as zero.';

const GROUP_SELECT = ['version', 'rate_type', 'company_code', 'category', 'source_line_count', 'allocated_share_count',
  'unassigned_line_count', 'lines_without_rate', 'eur_status', 'amount_eur'];
const LINE_SELECT = ['version', 'company_code', 'document_key', 'line_key', 'account_line', 'category', 'cost_center',
  'wbs_element', 'gl_account', ...ACCOUNT_ASSIGNMENT_FIELDS, 'eur_status', ...EUR_AMOUNT_FIELDS, 'rate_type_used',
  'rate_direction', 'rate_factor_from', 'rate_factor_to'];
// Basis, currency and the company currency amount belong to the other view.
const NOT_IN_EUR = new Set(['basis', 'currency', 'amount']);
const EUR_FILTERS = new Set(['company_code', 'category']);

export const eurSummaryUrl = (companies) => `${SERVICE}summary(companies=${text(companies)},currency_view='EUR')`;

export const eurCalculation = (notes) => calculationLines(notes)
  .map((line, index) => (index === 0 ? { ...line, text: VALUATION } : line));

const count = (key, label) => ({
  key,
  label,
  amount: true,
  render: (row) => <ReportNumber value={String(row[key])} role="count" company={row.company_code} label={label} />,
});

const groupColumns = (preferences) => [
  { key: 'company_code', label: 'Company' },
  { key: 'category', label: 'Category' },
  count('source_line_count', 'Source lines'),
  count('allocated_share_count', 'Allocated shares'),
  count('unassigned_line_count', 'Unassigned lines'),
  { key: 'amount_eur', label: 'EUR amount', amount: true, render: (row) => eurGroupAmount(row, preferences) },
];

const GROUP_SORT = {
  allowed: ['company_code', 'category', 'source_line_count', 'allocated_share_count', 'unassigned_line_count', 'amount_eur'],
  tieBreakers: ['company_code', 'category'],
  defaultField: 'company_code',
  defaultDirection: 'asc',
  fieldTypes: { source_line_count: 'count', allocated_share_count: 'count', unassigned_line_count: 'count', amount_eur: 'amount' },
  labels: {
    company_code: 'Company', category: 'Category', source_line_count: 'Source lines',
    allocated_share_count: 'Allocated shares', unassigned_line_count: 'Unassigned lines', amount_eur: 'EUR amount',
  },
};

const LINE_SORT = {
  allowed: ['company_code', 'document_key', 'line_key', 'account_line', 'category', 'amount_eur', 'eur_date'],
  tieBreakers: ['company_code', 'document_key', 'line_key', 'account_line'],
  defaultField: 'company_code',
  defaultDirection: 'asc',
  fieldTypes: EUR_FIELD_TYPES,
  labels: {
    company_code: 'Company', document_key: 'Document', line_key: 'Line', account_line: 'Account line', category: 'Category',
    amount_eur: 'EUR amount', eur_date: 'Rate date',
  },
};

export function EurFigureBlock({ eur, preferences }) {
  if (!eur) return null;
  return (
    <div className="allocation-figure">
      <p className="eyebrow">Allocated, group currency EUR</p>
      <p className="allocation-eur-value"><EurFigure eur={eur} cell={eur} preferences={preferences} /></p>
    </div>
  );
}

// Why there is no figure, or that it is still coming.
export function EurStatus({ summary, companies, onRetry }) {
  const { data, error } = summary;
  if (!error) return data ? null : <ReportStatePanel state="loading" skeleton="panel" />;
  if (eurRefused(error)) {
    return (
      <ReportStatePanel state="unsupported" title={eurReason(error)}
        reason="No figure is shown in Group EUR. Choose Company currency to see the figures of this report." />
    );
  }
  if (isUnpublishedFailure(error)) {
    return (
      <UnpublishedState service="Allocation" companies={companies} error={error}
        detail="Allocation has no active publication for this company scope. Missing publication is not an empty result and does not mean zero." />
    );
  }
  return (
    <p role="alert" className="allocation-error">
      {`${failureMessageFor(error, 'Allocation')} `}
      <button type="button" onClick={onRetry}>Retry report</button>
    </p>
  );
}

function Groups({ companies, summary, reload, preferences, filterFields, paged, onRefresh, onRateChanged }) {
  const { version, eur } = summary;
  return (
    <section className="allocation-section" aria-label="Allocation groups in EUR">
      <h2>Groups by company and category</h2>
      <ReportRows
        key={reload}
        ariaLabel="Allocation EUR groups rows"
        heading=""
        tableLabel="Allocation EUR groups table"
        tableClassName="allocation-table"
        columns={groupColumns(preferences)}
        numberPreferences={preferences}
        rowKey={(row) => `${row.company_code}|${row.category}`}
        service={SERVICE}
        entity="GroupsEur"
        params={[['companies', companies], ['$select', GROUP_SELECT.join(',')], ['expected_version', version],
          ['expected_rate_type', eur.rate_type]]}
        filterFields={paged ? filterFields.filter((field) => EUR_FILTERS.has(field.key)) : []}
        showFilters={paged}
        sortSpec={GROUP_SORT}
        paged={paged}
        defaultPageSize={50}
        pageSizes={[25, 50, 100]}
        emptyMessage="No Allocation groups were returned for this company scope. Empty does not mean zero."
        loadingMessage="Loading Allocation groups…"
        errorMessage="Allocation groups could not be loaded"
        onRefresh={onRefresh}
        onError={(failure) => { if (failure.code === 'RateTypeChanged') onRateChanged(); }}
      />
    </section>
  );
}

export function EurOverview({ companies, summary, preferences, ...rows }) {
  if (!summary) return null;
  return (
    <>
      <section className="allocation-section" aria-label="Companies in EUR">
        <h2>Companies</h2>
        <EurCompanies eur={summary.eur} preferences={preferences} measure="Allocated" />
      </section>
      <Groups companies={companies} summary={summary} preferences={preferences} paged={false} {...rows} />
    </>
  );
}

// `lineColumns` are the page's own columns of a share line; the EUR amount, the original and the rate take the place of
// its basis, currency and amount.
export function EurRows({ companies, summary, preferences, filterFields, lineColumns, reload, onRefresh, onRateChanged }) {
  if (!summary) return null;
  const { version, eur } = summary;
  return (
    <>
      <Groups companies={companies} summary={summary} preferences={preferences} filterFields={filterFields} paged
        reload={reload} onRefresh={onRefresh} onRateChanged={onRateChanged} />
      <section className="allocation-section" aria-label="Allocation share lines in EUR">
        <h2>Share lines and account-assignment fields</h2>
        <ReportRows
          key={reload}
          ariaLabel="Allocation EUR share lines rows"
          heading=""
          tableLabel="Allocation EUR share lines table"
          tableClassName="allocation-table"
          columns={[...lineColumns.filter((column) => !NOT_IN_EUR.has(column.key)), ...eurAmountColumns(preferences, 'eur_date')]}
          numberPreferences={preferences}
          rowKey={(row) => `${row.company_code}|${row.document_key}|${row.line_key}|${row.account_line}`}
          service={SERVICE}
          entity="LinesEur"
          params={[['companies', companies], ['$select', LINE_SELECT.join(',')], ['expected_version', version],
            ['expected_rate_type', eur.rate_type]]}
          filterFields={filterFields.filter((field) => EUR_FILTERS.has(field.key))}
          showFilters
          sortSpec={LINE_SORT}
          paged
          defaultPageSize={50}
          pageSizes={[25, 50, 100]}
          loadedSearch
          searchPlaceholder="Search loaded share rows"
          emptyMessage="No Allocation share lines were returned for this company scope. Empty does not mean zero."
          loadingMessage="Loading Allocation share lines…"
          errorMessage="Allocation share lines could not be loaded"
          onRefresh={onRefresh}
          onError={(failure) => { if (failure.code === 'RateTypeChanged') onRateChanged(); }}
        />
      </section>
    </>
  );
}
