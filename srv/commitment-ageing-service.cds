using { jod.mart } from '../db/mart';
using { EurFigures } from './eur-types';

@path    : 'commitment-ageing'
@requires: 'DASH_Viewer'
@impl    : './commitment-ageing-service.ts'
service CommitmentAgeingService {
  @readonly entity Coverage as projection on mart.CommitmentAgeingCoverage;
  @readonly entity Groups as projection on mart.CommitmentAgeingGroups;
  @readonly entity Lines as projection on mart.CommitmentAgeingLines;
  // The same in group currency EUR, at the administrator's rate type (srv/eur-read.ts).
  @readonly entity GroupsEur as projection on mart.CommitmentAgeingGroupsEur;
  @readonly entity LinesEur as projection on mart.CommitmentAgeingLinesEur;

  // One sum: of a company or, with no company_code, over the chosen companies; of one age band or, with no bucket,
  // of all of them. Never over two currencies.
  type Sum {
    company_code : String(4);
    basis        : String(8); // DOCUMENT or LOCAL currency, or EUR
    currency     : String(3);
    bucket       : String(8); // 0-30, 31-60, 61-90 or 91+ days since the order date
    total        : String;    // exact decimal text in the currency's own places
    lines        : Integer;
    state        : String(10); // in EUR only
    lines_without_rate : Integer;
  }

  // What the report of a company counts, and what its look-back window leaves out.
  type CompanyCoverage {
    company_code         : String(4);
    included_lines       : Integer;
    lines_outside_window : Integer;
    lines_truncated      : Boolean;
  }

  type Summary {
    readiness       : String; // ready or no-data
    version         : Integer;
    key_date        : Date;   // the business date the ages count to, and whose rate the EUR figures take
    not_published   : many String;
    coverage        : many CompanyCoverage;
    bands           : many Sum; // per company and age band
    totals          : many Sum; // per company
    band_totals     : many Sum; // per age band over the chosen companies
    currency_totals : many Sum; // over the chosen companies
    eur             : EurFigures; // in EUR only
  }

  // `currency_view` EUR gives group currency EUR; `expected_rate_type` is the type on screen: another one is 409.
  function summary(
    companies : String, expected_version : Integer, currency_view : String, expected_rate_type : String
  ) returns Summary;

  function exportCoverage(companies : String, format : String, expected_version : Integer)
    returns @Core.MediaType: 'application/octet-stream' LargeBinary;
  function exportGroups(companies : String, format : String, expected_version : Integer)
    returns @Core.MediaType: 'application/octet-stream' LargeBinary;
  function exportLines(companies : String, format : String, expected_version : Integer)
    returns @Core.MediaType: 'application/octet-stream' LargeBinary;
  // The same files in EUR.
  function exportGroupsEur(companies : String, format : String, expected_version : Integer, expected_rate_type : String)
    returns @Core.MediaType: 'application/octet-stream' LargeBinary;
  function exportLinesEur(companies : String, format : String, expected_version : Integer, expected_rate_type : String)
    returns @Core.MediaType: 'application/octet-stream' LargeBinary;
}

annotate CommitmentAgeingService.Coverage with @(
  jod.export.measure   : 'commitment-ageing',
  jod.export.view      : 'Commitment ageing coverage by company',
  jod.export.definition: 'Business date, time zone, selected categories and states, and uncapped included/outside counts.',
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
  jod.export.view      : 'Commitment-ageing line list for one company',
  jod.export.definition: 'Complete sorted canonical line list for the selected company; bucket aggregates and coverage counts are uncapped.',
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

annotate CommitmentAgeingService.GroupsEur with @(
  jod.export.measure   : 'commitment-ageing',
  jod.export.view      : 'Open commitment by age bucket in EUR',
  jod.export.definition: 'Signed open commitment by company, category and age bucket, converted to EUR at the rate of the business date. A bucket with lines without a rate holds the converted part only and says how many lines are missing.',
  jod.export.date_rule : 'rate at key date',
  jod.export.file      : 'commitment-ageing-groups-eur',
  jod.export.order     : ['company_code', 'category', 'bucket'],
  jod.export.columns   : ['company_code', 'category', 'bucket', 'amount_eur', 'currency', 'eur_status', 'lines', 'lines_without_rate', 'rate_type']
) {
  version @jod.number: true;
  company_name @jod.name: true;
  amount_eur @jod.currency: 'currency';
  lines @jod.number: true;
  lines_without_rate @jod.number: true;
};

annotate CommitmentAgeingService.LinesEur with @(
  jod.export.measure   : 'commitment-ageing',
  jod.export.view      : 'Commitment-ageing line list in EUR for one company',
  jod.export.definition: 'The line list of the selected company, converted to EUR at the rate of the business date. A line without a rate has no EUR amount.',
  jod.export.date_rule : 'rate at key date',
  jod.export.file      : 'commitment-ageing-lines-eur',
  jod.export.date      : 'document_date',
  jod.export.order     : ['company_code', 'document_key', 'line_key'],
  jod.export.columns   : ['company_code', 'document_key', 'line_key', 'category', 'document_date', 'age_days', 'bucket', 'amount_eur', 'currency', 'eur_status', 'original_amount', 'original_currency', 'rate_type', 'eur_date',
    'rate', 'rate_valid_from', 'rate_type_used', 'rate_direction', 'rate_factor_from', 'rate_factor_to']
) {
  rate             @jod.number: true;
  rate_factor_from @jod.number: true;
  rate_factor_to   @jod.number: true;
  version @jod.number: true;
  company_name @jod.name: true;
  age_days @jod.number: true;
  amount_eur @jod.currency: 'currency';
  original_amount @jod.currency: 'original_currency';
};
