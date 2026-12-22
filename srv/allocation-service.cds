using { jod.mart } from '../db/mart';

@path    : 'allocation'
@requires: 'DASH_Viewer'
@impl    : './allocation-service.ts'
service AllocationService {
  @readonly entity Coverage as projection on mart.AllocationCoverage;
  @readonly entity Groups as projection on mart.AllocationGroups;
  @readonly entity Lines as projection on mart.AllocationLines;

  type Total {
    company_code : String(4);
    basis        : String(8); // DOCUMENT or LOCAL currency
    currency     : String(3);
    source_line_count : Integer;
    allocated_share_count : Integer;
    unassigned_line_count : Integer;
    source_total : String; // exact decimal text as published
    allocated_total : String; // exact decimal text as published
  }

  type Summary {
    readiness     : String; // ready or no-data
    version       : Integer;
    not_published : many String; // chosen companies the live version does not hold
    totals        : many Total; // one row per company, basis and currency; categories summed only inside that group
  }

  type FilterOptions {
    version    : Integer;
    companies  : many String;
    bases      : many String;
    currencies : many String;
    categories : many String;
  }

  function summary(companies : String) returns Summary;
  function filterOptions(companies : String) returns FilterOptions;

  function exportCoverage(companies : String, format : String, expected_version : Integer)
    returns @Core.MediaType: 'application/octet-stream' LargeBinary;
  function exportGroups(companies : String, format : String, expected_version : Integer)
    returns @Core.MediaType: 'application/octet-stream' LargeBinary;
  function exportLines(companies : String, format : String, expected_version : Integer)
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
