using { jod.mart } from '../db/mart';

@path    : 'commitment-ageing'
@requires: 'DASH_Viewer'
@impl    : './commitment-ageing-service.ts'
service CommitmentAgeingService {
  @readonly entity Coverage as projection on mart.CommitmentAgeingCoverage;
  @readonly entity Groups as projection on mart.CommitmentAgeingGroups;
  @readonly entity Lines as projection on mart.CommitmentAgeingLines;

  function exportCoverage(companies : String, format : String, expected_version : Integer)
    returns @Core.MediaType: 'application/octet-stream' LargeBinary;
  function exportGroups(companies : String, format : String, expected_version : Integer)
    returns @Core.MediaType: 'application/octet-stream' LargeBinary;
  function exportLines(companies : String, format : String, expected_version : Integer)
    returns @Core.MediaType: 'application/octet-stream' LargeBinary;
}

annotate CommitmentAgeingService.Coverage with @(
  jod.export.measure   : 'commitment-ageing',
  jod.export.view      : 'Commitment ageing coverage by company',
  jod.export.definition: 'Business date, time zone, selected categories and states, and uncapped included/outside counts. Line truncation applies only to the optional single-company line list.',
  jod.export.file      : 'commitment-ageing-coverage',
  jod.export.order     : ['company_code'],
  jod.export.columns   : ['company_code', 'business_date', 'time_zone', 'metric_revision', 'max_lookback_days', 'categories', 'included_states', 'included_lines', 'lines_outside_window', 'lines_truncated']
) {
  version @jod.number: true;
  company_name @jod.name: true;
  max_lookback_days @jod.number: true;
  included_lines @jod.number: true;
  lines_outside_window @jod.number: true;
};

annotate CommitmentAgeingService.Groups with @(
  jod.export.measure   : 'commitment-ageing',
  jod.export.view      : 'Open commitment by age bucket, basis, currency and category',
  jod.export.definition: 'Exact signed open commitment by bucket. Amounts and line counts remain separate by company, document/local basis, currency, category and age bucket.',
  jod.export.file      : 'commitment-ageing-groups',
  jod.export.order     : ['company_code', 'basis', 'currency', 'category', 'bucket'],
  jod.export.columns   : ['company_code', 'basis', 'currency', 'category', 'bucket', 'open_commitment', 'lines']
) {
  version @jod.number: true;
  company_name @jod.name: true;
  open_commitment @jod.currency: 'currency';
  lines @jod.number: true;
};

annotate CommitmentAgeingService.Lines with @(
  jod.export.measure   : 'commitment-ageing',
  jod.export.view      : 'Capped commitment-ageing line list for one company',
  jod.export.definition: 'Sorted canonical line prefix capped at 5,000 rows for the selected company; bucket aggregates and coverage counts are uncapped.',
  jod.export.file      : 'commitment-ageing-lines',
  jod.export.date      : 'document_date',
  jod.export.order     : ['company_code', 'document_key', 'line_key'],
  jod.export.columns   : ['company_code', 'document_key', 'line_key', 'category', 'document_date', 'age_days', 'bucket', 'open_document', 'currency_document', 'open_local', 'currency_local']
) {
  version @jod.number: true;
  company_name @jod.name: true;
  age_days @jod.number: true;
  open_document @jod.currency: 'currency_document';
  open_local @jod.currency: 'currency_local';
};
