using { jod.mart } from '../db/mart';

@path    : 'invoice-timing'
@requires: 'DASH_Viewer'
@impl    : './timing-service.ts'
service TimingService {
  @readonly entity Coverage as projection on mart.TimingCoverage;
  @readonly entity Groups as projection on mart.TimingGroups;

  function exportCoverage(companies : String, format : String, expected_version : Integer)
    returns @Core.MediaType: 'application/octet-stream' LargeBinary;
  function exportGroups(companies : String, format : String, expected_version : Integer)
    returns @Core.MediaType: 'application/octet-stream' LargeBinary;
}

annotate TimingService.Coverage with @(
  jod.export.measure   : 'invoice-timing',
  jod.export.view      : 'Invoice timing coverage by company',
  jod.export.definition: 'Full source invoice count split into unambiguous date pairs and unscored ambiguous multi-receipt invoices.',
  jod.export.file      : 'invoice-timing-coverage',
  jod.export.order     : ['company_code'],
  jod.export.columns   : ['company_code', 'loaded_at', 'source_invoice_count', 'pair_rows', 'ambiguous_invoices']
) {
  version @jod.number: true;
  company_name @jod.name: true;
  source_invoice_count @jod.number: true;
  pair_rows @jod.number: true;
  ambiguous_invoices @jod.number: true;
};

annotate TimingService.Groups with @(
  jod.export.measure   : 'invoice-timing',
  jod.export.view      : 'Invoice timing by company',
  jod.export.definition: 'Median invoice lag in days. Multi-receipt invoices are not scored and are reported separately; negative lag exceptions remain signed.',
  jod.export.file      : 'invoice-timing-groups',
  jod.export.order     : ['company_code'],
  jod.export.columns   : ['company_code', 'metric_revision', 'definition', 'status', 'measured', 'unknown', 'ambiguous_invoices',
    'median_days', 'exception_count', 'earliest_exception_days', 'latest_exception_days']
) {
  version @jod.number: true;
  company_name @jod.name: true;
  measured @jod.number: true;
  unknown @jod.number: true;
  ambiguous_invoices @jod.number: true;
  median_days @jod.number: true;
  exception_count @jod.number: true;
  earliest_exception_days @jod.number: true;
  latest_exception_days @jod.number: true;
};
