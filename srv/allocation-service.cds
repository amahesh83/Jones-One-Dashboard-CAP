using { jod.mart } from '../db/mart';
using { EurFigures } from './eur-types';

@path    : 'allocation'
@requires: 'DASH_Viewer'
@impl    : './allocation-service.ts'
service AllocationService {
  @readonly entity Coverage as projection on mart.AllocationCoverage;
  @readonly entity Groups as projection on mart.AllocationGroups;
  @readonly entity Lines as projection on mart.AllocationLines;
  // The same in group currency EUR, at the administrator's rate type (srv/eur-read.ts). Coverage holds no amounts.
  @readonly entity GroupsEur as projection on mart.AllocationGroupsEur;
  @readonly entity LinesEur as projection on mart.AllocationLinesEur;

  type Total {
    company_code : String(4);
    basis        : String(8); // DOCUMENT or LOCAL currency
    currency     : String(3);
    source_line_count : Integer;
    allocated_share_count : Integer;
    unassigned_line_count : Integer;
    source_total : String; // exact decimal text as published
    allocated_total : String; // exact decimal text as published
    // In EUR only (srv/eur-types.cds).
    state : String(10);
    lines_without_rate : Integer;
  }

  type Summary {
    readiness     : String; // ready or no-data
    version       : Integer;
    not_published : many String; // chosen companies the live version does not hold
    totals        : many Total; // one row per company, basis and currency; categories summed only inside that group
    eur           : EurFigures; // in EUR only
  }

  type FilterOptions {
    version    : Integer;
    companies  : many String;
    bases      : many String;
    currencies : many String;
    categories : many String;
  }

  // `currency_view` EUR gives group currency EUR, each line at its order date; `expected_rate_type` is the type on
  // screen: another one is 409.
  function summary(companies : String, currency_view : String, expected_rate_type : String) returns Summary;
  function filterOptions(companies : String) returns FilterOptions;

  function exportCoverage(companies : String, format : String, expected_version : Integer)
    returns @Core.MediaType: 'application/octet-stream' LargeBinary;
  function exportGroups(companies : String, format : String, expected_version : Integer)
    returns @Core.MediaType: 'application/octet-stream' LargeBinary;
  function exportLines(companies : String, format : String, expected_version : Integer)
    returns @Core.MediaType: 'application/octet-stream' LargeBinary;
  // The groups and share lines in EUR.
  function exportGroupsEur(companies : String, format : String, expected_version : Integer, expected_rate_type : String)
    returns @Core.MediaType: 'application/octet-stream' LargeBinary;
  function exportLinesEur(companies : String, format : String, expected_version : Integer, expected_rate_type : String)
    returns @Core.MediaType: 'application/octet-stream' LargeBinary;
}

annotate AllocationService.Coverage with @(
  jod.export.measure   : 'allocation',
  jod.export.view      : 'Allocation coverage by company',
  jod.export.definition: 'Selected planned PO lines and EKKN account rows counted per company. No amounts are inferred.',
  jod.export.file      : 'allocation-coverage',
  jod.export.order     : ['company_code'],
  jod.export.columns   : ['company_code', 'source_line_count', 'account_row_count']
) {
  version @jod.number: true;
  source_line_count @jod.number: true;
  account_row_count @jod.number: true;
};

annotate AllocationService.Groups with @(
  jod.export.measure   : 'allocation',
  jod.export.view      : 'Allocation groups by company, basis, currency and category',
  jod.export.definition: 'Planned PO-line amounts split once over planned account lines. Amounts stay exact and separate by company, basis, currency and category.',
  jod.export.file      : 'allocation-groups',
  jod.export.order     : ['company_code', 'basis', 'currency', 'category'],
  jod.export.columns   : ['company_code', 'basis', 'currency', 'category', 'source_line_count', 'allocated_share_count',
    'unassigned_line_count', 'source_total', 'allocated_total']
) {
  version @jod.number: true;
  source_line_count @jod.number: true;
  allocated_share_count @jod.number: true;
  unassigned_line_count @jod.number: true;
  source_total @jod.currency: 'currency';
  allocated_total @jod.currency: 'currency';
};

annotate AllocationService.Lines with @(
  jod.export.measure   : 'allocation',
  jod.export.view      : 'Allocation shares with account-assignment fields',
  jod.export.definition: 'Planned PO-line shares with carried account-assignment keys and exact amounts. Unassigned shares stay visible and are never moved or inferred.',
  jod.export.file      : 'allocation-lines',
  jod.export.order     : ['company_code', 'document_key', 'line_key', 'basis', 'account_line'],
  jod.export.columns   : ['company_code', 'document_key', 'line_key', 'basis', 'account_line', 'category', 'currency',
    'cost_center', 'wbs_element', 'gl_account', 'anln1', 'anln2', 'aufnr', 'nplnr', 'prctr', 'kokrs', 'kblnr', 'kblpos',
    'projn', 'kstrg', 'fipos', 'fistl', 'geber', 'grant_nbr', 'fkber', 'lstar', 'vbeln', 'vbelp', 'prznr', 'amount']
) {
  version @jod.number: true;
  amount @jod.currency: 'currency';
};

annotate AllocationService.GroupsEur with @(
  jod.export.measure   : 'allocation',
  jod.export.view      : 'Allocation groups in EUR',
  jod.export.definition: 'Planned PO-line amounts converted to EUR at the order date and split once over planned account lines, by company and category. Lines without a rate are counted and left out of the amount.',
  jod.export.date_rule : 'order date',
  jod.export.file      : 'allocation-groups-eur',
  jod.export.order     : ['company_code', 'category'],
  jod.export.columns   : ['company_code', 'category', 'amount_eur', 'currency', 'source_line_count',
    'allocated_share_count', 'unassigned_line_count', 'lines_without_rate', 'eur_status', 'rate_type']
) {
  version @jod.number: true;
  amount_eur @jod.currency: 'currency';
  source_line_count @jod.number: true;
  allocated_share_count @jod.number: true;
  unassigned_line_count @jod.number: true;
  lines_without_rate @jod.number: true;
};

annotate AllocationService.LinesEur with @(
  jod.export.measure   : 'allocation',
  jod.export.view      : 'Allocation shares in EUR',
  jod.export.definition: 'Planned PO-line shares in EUR: the line is converted at its order date and split as the line itself is. A line without a rate has no EUR amount.',
  jod.export.date_rule : 'order date',
  jod.export.file      : 'allocation-lines-eur',
  jod.export.order     : ['company_code', 'document_key', 'line_key', 'account_line'],
  jod.export.columns   : ['company_code', 'document_key', 'line_key', 'account_line', 'category',
    'cost_center', 'wbs_element', 'gl_account', 'anln1', 'anln2', 'aufnr', 'nplnr', 'prctr', 'kokrs', 'kblnr', 'kblpos',
    'projn', 'kstrg', 'fipos', 'fistl', 'geber', 'grant_nbr', 'fkber', 'lstar', 'vbeln', 'vbelp', 'prznr',
    'amount_eur', 'currency', 'eur_status', 'original_amount', 'original_currency', 'rate_type', 'eur_date',
    'rate', 'rate_valid_from', 'rate_type_used', 'rate_direction', 'rate_factor_from', 'rate_factor_to']
) {
  version @jod.number: true;
  amount_eur @jod.currency: 'currency';
  original_amount @jod.currency: 'original_currency';
  rate @jod.number: true;
  rate_factor_from @jod.number: true;
  rate_factor_to @jod.number: true;
};
