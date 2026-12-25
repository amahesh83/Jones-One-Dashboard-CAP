using { CurrencyTotal } from './currency-totals';
using { jod.mart } from '../db/mart';
using { EurFigures } from './eur-types';

@path    : 'committed'
@requires: 'DASH_Viewer'
@impl    : './committed-service.ts'
service CommittedService {
  @readonly entity Lines as projection on mart.CommittedLines;
  // The same lines in group currency EUR, at the administrator's rate type (srv/eur-read.ts).
  @readonly entity LinesEur as projection on mart.CommittedLinesEur;

  type Total {
    company_code : String(4);
    basis        : String(8); // DOCUMENT or LOCAL currency
    currency     : String(3);
    total        : String;    // exact decimal text in the currency's own places
    lines        : Integer;
    // In EUR only (srv/eur-types.cds).
    state        : String(10);
    lines_without_rate : Integer;
  }

  // The first and last dated record a company holds in the live version (AUD-47).
  type CompanyDates {
    company_code : String(4);
    covered_from : Date;
    covered_to   : Date;
  }

  type Summary {
    readiness     : String; // ready, partial, no-data or wrong-period
    version       : Integer;
    covered_from  : Date;
    covered_to    : Date;
    company_dates : many CompanyDates; // the same two, per company shown
    not_published : many String; // chosen companies the live version does not hold
    totals        : many Total;
    currency_totals : many CurrencyTotal; // over the chosen companies
    eur           : EurFigures; // in EUR only
  }

  // Calendar months by order date (PO document date). A row's Committed rows are those of its company dated from
  // `date_from` to `date_to` in its currency.
  type MonthTotal {
    month        : String(7); // YYYY-MM
    date_from    : Date;
    date_to      : Date;
    company_code : String(4);
    basis        : String(8); // DOCUMENT or LOCAL currency
    currency     : String(3);
    total        : String;    // exact decimal text in the currency's own places
    lines        : Integer;
    state        : String(10); // in EUR only
    lines_without_rate : Integer;
  }

  // One month over the chosen companies, within one basis and currency.
  type MonthSum {
    month    : String(7);
    basis    : String(8);
    currency : String(3);
    total    : String;
    lines    : Integer;
  }

  type Monthly {
    readiness     : String; // ready, partial, no-data or wrong-period
    version       : Integer;
    covered_from  : Date;
    covered_to    : Date;
    company_dates : many CompanyDates;
    not_published : many String;
    months        : many MonthTotal; // a month with no rows for a company and currency is absent, not zero
    month_totals  : many MonthSum;   // in EUR, `eur.months` also gives each month's state
    eur           : EurFigures; // in EUR only
  }

  // `currency_view` EUR gives group currency EUR, each line at its order date; `expected_rate_type` is the type on
  // screen: another one is 409.
  function summary(
    companies : String, date_from : Date, date_to : Date, currency_view : String, expected_rate_type : String
  ) returns Summary;

  function monthly(
    companies : String, date_from : Date, date_to : Date, expected_version : Integer, currency_view : String,
    expected_rate_type : String
  ) returns Monthly;

  function exportLines(companies : String, date_from : Date, date_to : Date, format : String, expected_version : Integer)
    returns @Core.MediaType: 'application/octet-stream' LargeBinary;
  // The same file in EUR.
  function exportLinesEur(
    companies : String, date_from : Date, date_to : Date, format : String, expected_version : Integer,
    expected_rate_type : String
  ) returns @Core.MediaType: 'application/octet-stream' LargeBinary;
}

annotate CommittedService.Lines with @(
  jod.export.measure   : 'committed',
  jod.export.view      : 'Committed rows',
  jod.export.definition: 'Signed PO commitment by document date; returns are deducted and deleted rows show consumed value only. Currencies stay separate.',
  jod.export.file      : 'committed',
  jod.export.date      : 'document_date',
  jod.export.order     : ['company_code', 'document_date', 'document_key', 'line_key'],
  jod.export.columns   : ['company_code', 'document_date', 'document_key', 'line_key', 'category',
    'amount_document', 'currency_document', 'amount_local', 'currency_local']
) {
  version @jod.number: true;
  company_name @jod.name: true;
  amount_document @jod.currency: 'currency_document';
  amount_local @jod.currency: 'currency_local';
};

annotate CommittedService.LinesEur with @(
  jod.export.measure   : 'committed',
  jod.export.view      : 'Committed rows in EUR',
  jod.export.definition: 'Signed PO commitment by document date, converted to EUR at the order date; returns are deducted and deleted rows show consumed value only. A line without a rate has no EUR amount.',
  jod.export.date_rule : 'order date',
  jod.export.file      : 'committed-eur',
  jod.export.date      : 'document_date',
  jod.export.order     : ['company_code', 'document_date', 'document_key', 'line_key'],
  jod.export.columns   : ['company_code', 'document_date', 'document_key', 'line_key', 'category', 'amount_eur',
    'currency', 'eur_status', 'original_amount', 'original_currency', 'rate_type', 'eur_date',
    'rate', 'rate_valid_from', 'rate_type_used', 'rate_direction', 'rate_factor_from', 'rate_factor_to']
) {
  rate             @jod.number: true;
  rate_factor_from @jod.number: true;
  rate_factor_to   @jod.number: true;
  version @jod.number: true;
  company_name @jod.name: true;
  amount_eur      @jod.currency: 'currency';
  original_amount @jod.currency: 'original_currency';
};
