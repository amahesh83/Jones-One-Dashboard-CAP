using { jod.mart } from '../db/mart';

@path    : 'lifecycle'
@requires: 'DASH_Viewer'
@impl    : './lifecycle-service.ts'
service LifecycleService {
  @readonly entity Statuses as projection on mart.LifecycleStatusGroups;
  @readonly entity DownPayments as projection on mart.LifecycleDownPayments;

  function exportStatuses(companies : String, format : String, expected_version : Integer)
    returns @Core.MediaType: 'application/octet-stream' LargeBinary;
  function exportDownPayments(companies : String, format : String, expected_version : Integer)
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
