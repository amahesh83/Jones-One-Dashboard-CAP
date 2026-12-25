using { jod.mart } from '../db/mart';

@path    : 'lifecycle'
@requires: 'DASH_Viewer'
@impl    : './lifecycle-service.ts'
service LifecycleService {
  @readonly entity Statuses as projection on mart.LifecycleStatusGroups;
  @readonly entity DownPayments as projection on mart.LifecycleDownPayments;
  // The PO-line status groups in group currency EUR, at the administrator's rate type. Payment statuses have none.
  @readonly entity StatusesEur as projection on mart.LifecycleStatusGroupsEur;

  function exportStatuses(companies : String, format : String, expected_version : Integer)
    returns @Core.MediaType: 'application/octet-stream' LargeBinary;
  function exportDownPayments(companies : String, format : String, expected_version : Integer)
    returns @Core.MediaType: 'application/octet-stream' LargeBinary;
  // The order statuses in EUR.
  function exportStatusesEur(companies : String, format : String, expected_version : Integer, expected_rate_type : String)
    returns @Core.MediaType: 'application/octet-stream' LargeBinary;
}

annotate LifecycleService.Statuses with @(
  jod.export.measure   : 'lifecycle',
  jod.export.view      : 'PO-line and invoice payment lifecycle statuses',
  jod.export.definition: 'Independent delivery, invoice and payment status groups. Amounts stay in document currency; PO-line and invoice statuses are separate from payment status.',
  jod.export.file      : 'lifecycle-statuses',
  jod.export.order     : ['company_code', 'group_kind', 'category', 'dimension', 'status', 'currency'],
  jod.export.columns   : ['company_code', 'group_kind', 'category', 'dimension', 'status', 'currency', 'line_count', 'document_net']
) {
  version @jod.number: true;
  company_name @jod.name: true;
  document_net @jod.currency: 'currency';
  line_count @jod.number: true;
};

annotate LifecycleService.DownPayments with @(
  jod.export.measure   : 'lifecycle',
  jod.export.view      : 'Down-payment counts',
  jod.export.definition: 'Down payments remain separate from invoice payment status.',
  jod.export.file      : 'lifecycle-down-payments',
  jod.export.order     : ['company_code'],
  jod.export.columns   : ['company_code', 'count']
) {
  version @jod.number: true;
  company_name @jod.name: true;
  count @jod.number: true;
};

annotate LifecycleService.StatusesEur with @(
  jod.export.measure   : 'lifecycle',
  jod.export.view      : 'PO-line lifecycle statuses in EUR',
  jod.export.definition: 'Delivery and invoice status of PO lines, each line converted to EUR at its order date. Lines without a rate are counted and left out of the amount.',
  jod.export.date_rule : 'order date',
  jod.export.file      : 'lifecycle-statuses-eur',
  jod.export.order     : ['company_code', 'group_kind', 'category', 'dimension', 'status'],
  jod.export.columns   : ['company_code', 'group_kind', 'category', 'dimension', 'status', 'amount_eur', 'currency',
    'line_count', 'lines_without_rate', 'eur_status', 'rate_type']
) {
  version @jod.number: true;
  company_name @jod.name: true;
  amount_eur @jod.currency: 'currency';
  line_count @jod.number: true;
  lines_without_rate @jod.number: true;
};
