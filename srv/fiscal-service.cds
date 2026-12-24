using { jod.mart } from '../db/mart';
using { EurFigures } from './eur-types';

@path    : 'fiscal-periods'
@requires: 'DASH_Viewer'
@impl    : './fiscal-service.ts'
service FiscalPeriodService {
  @readonly entity Periods as projection on mart.FiscalPeriodTotals;
  // The same periods in group currency EUR, at the administrator's rate type (srv/eur-read.ts).
  @readonly entity PeriodsEur as projection on mart.FiscalPeriodTotalsEur;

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

  type TrendRow {
    fiscal_year   : String(4);
    fiscal_period : Integer;   // 13 to 16 are special periods, not months
    basis         : String(8); // DOCUMENT or LOCAL currency
    currency      : String(3);
    origin        : String(6); // PO or NON_PO
    total         : String;    // exact decimal text in the currency's own places
    lines         : Integer;
    state         : String(10); // in EUR only
    lines_without_rate : Integer;
  }
  type Trend {
    version       : Integer;
    not_published : many String;
    no_activity   : many String; // of not_published: the load read them and found no invoices (not checked against SAP)
    rows          : many TrendRow;
    eur           : EurFigures; // in EUR only
  }
  // The whole period history of the chosen companies in one answer, never a page of it: companies are added up
  // within one currency, and currencies are never added together (AUD-04).
  // `currency_view` EUR adds up all companies in EUR, with basis `EUR`; `expected_rate_type` is the type on screen.
  function trend(companies : String, expected_version : Integer, currency_view : String, expected_rate_type : String)
    returns Trend;
  function exportPeriods(companies : String, format : String, expected_version : Integer)
    returns @Core.MediaType: 'application/octet-stream' LargeBinary;
  function exportPeriodsEur(companies : String, format : String, expected_version : Integer, expected_rate_type : String)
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

annotate FiscalPeriodService.PeriodsEur with @(
  jod.export.measure : 'fiscal-periods',
  jod.export.view : 'Fiscal period totals in EUR',
  jod.export.definition : 'The Invoiced lines in EUR added up by fiscal period. A period with lines without a rate is not a total.',
  jod.export.date_rule : 'translation date; the posting date where a line has none',
  jod.export.file : 'fiscal-periods-eur',
  jod.export.order : ['company_code', 'fiscal_year', 'fiscal_period', 'origin'],
  jod.export.columns : ['company_code', 'fiscal_year', 'fiscal_period', 'origin', 'amount_eur', 'currency', 'lines',
    'lines_without_rate', 'rate_type']
) {
  amount_eur @jod.currency: 'currency';
  fiscal_period @jod.number: true;
  lines @jod.number: true;
  lines_without_rate @jod.number: true;
};
