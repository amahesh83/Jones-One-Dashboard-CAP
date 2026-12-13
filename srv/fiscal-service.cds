using { jod.mart } from '../db/mart';

@path    : 'fiscal-periods'
@requires: 'DASH_Viewer'
@impl    : './fiscal-service.ts'
service FiscalPeriodService {
  @readonly entity Periods as projection on mart.FiscalPeriodTotals;

  type Comparison {
    company_code : String(4);
    fiscal_year : String(4);
    fiscal_period : Integer;
    basis : String(8);
    currency : String(3);
    origin : String(6);
    total : String;
    previous_period_amount : String;
    previous_period_change : String;
    prior_year_amount : String;
    prior_year_change : String;
  }
  type Result {
    version : Integer;
    not_published : many String;
    groups : many Comparison;
  }
  function compare(companies : String, fiscal_year : String(4), fiscal_period : Integer, basis : String(8), expected_version : Integer) returns Result;
  function exportPeriods(companies : String, format : String, expected_version : Integer)
    returns @Core.MediaType: 'application/octet-stream' LargeBinary;
}

annotate FiscalPeriodService.Periods with @(
  jod.export.measure : 'fiscal-periods',
  jod.export.view : 'Fiscal period totals',
  jod.export.definition : 'Synthetic-configured fiscal periods; company, currency, basis and origin remain separate.',
  jod.export.file : 'fiscal-periods',
  jod.export.order : ['company_code', 'fiscal_year', 'fiscal_period', 'basis', 'currency', 'origin'],
  jod.export.columns : ['company_code', 'fiscal_year', 'fiscal_period', 'basis', 'currency', 'origin', 'total', 'lines']
) {
  total @jod.currency: 'currency';
  fiscal_period @jod.number: true;
  lines @jod.number: true;
};
