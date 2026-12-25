using { CurrencyTotal } from './currency-totals';
using { jod.mart } from '../db/mart';
using { EurFigures } from './eur-types';

@path    : 'paid'
@requires: 'DASH_Viewer'
@impl    : './paid-service.ts'
service PaidService {
  @readonly entity Lines as projection on mart.PaidLines;
  // The same lines in group currency EUR, at the administrator's rate type (srv/eur-read.ts).
  @readonly entity LinesEur as projection on mart.PaidLinesEur;

  type Total {
    company_code : String(4);
    basis        : String(8); // DOCUMENT or LOCAL currency
    currency     : String(3);
    total        : String;    // exact decimal text in the currency's own places
    lines        : Integer;   // VENDOR_PAYMENT rows contributing to the Paid total
    // In EUR only (srv/eur-types.cds).
    state        : String(10);
    lines_without_rate : Integer;
  }

  // The first and last dated record a company holds in the live version (AUD-47).
  type CompanyDates {
    company_code : String(4);
    covered_from : String(7);
    covered_to   : String(7);
  }

  type Summary {
    readiness     : String; // ready, partial, no-data or wrong-period
    version       : Integer;
    covered_from  : String(7); // first published event month, YYYY-MM
    covered_to    : String(7); // last published event month, YYYY-MM
    company_dates : many CompanyDates; // the same two, per company shown
    not_published : many String; // chosen companies the live version does not hold
    totals        : many Total;
    currency_totals : many CurrencyTotal; // over the chosen companies
    // Published companies with down payments only in the chosen months: no Paid figure, and no row in `totals`.
    down_payments_only : many String;
    eur           : EurFigures; // in EUR only
  }

  // `currency_view` EUR gives group currency EUR, each line at the translation date of the document that paid it;
  // `expected_rate_type` is the type on screen: another one is 409.
  function summary(
    companies : String, date_from : Date, date_to : Date, currency_view : String, expected_rate_type : String
  ) returns Summary;

  // Paid is dated by month: `date_from` and `date_to` are the first and last day of the month, and a row's Paid rows are
  // those of its company in that `month`, basis and currency.
  type MonthTotal {
    month        : String(7); // YYYY-MM
    date_from    : Date;
    date_to      : Date;
    company_code : String(4);
    basis        : String(8); // DOCUMENT or LOCAL currency
    currency     : String(3);
    total        : String;    // exact decimal text in the currency's own places
    lines        : Integer;   // VENDOR_PAYMENT rows, as in the summary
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
    covered_from  : String(7);
    covered_to    : String(7);
    company_dates : many CompanyDates;
    not_published : many String;
    months        : many MonthTotal; // a month with no rows for a company and currency is absent, not zero
    month_totals  : many MonthSum;  // in EUR, `eur.months` also gives each month's state
    eur           : EurFigures; // in EUR only
  }

  // The same counting as `summary`, month by month. Every month of the chosen dates counts in full.
  function monthly(
    companies : String, date_from : Date, date_to : Date, expected_version : Integer, currency_view : String,
    expected_rate_type : String
  ) returns Monthly;

  function exportLines(companies : String, date_from : String, date_to : String, format : String, expected_version : Integer)
    returns @Core.MediaType: 'application/octet-stream' LargeBinary;
  // The same file in EUR.
  function exportLinesEur(
    companies : String, date_from : String, date_to : String, format : String, expected_version : Integer,
    expected_rate_type : String
  ) returns @Core.MediaType: 'application/octet-stream' LargeBinary;
}

annotate PaidService.Lines with @(
  jod.export.measure   : 'paid',
  jod.export.view      : 'Paid rows by month',
  jod.export.definition: 'Payment and settlement classes by rule-defined event month. Reversals and currencies stay separate.',
  jod.export.file      : 'paid',
  jod.export.period    : 'month',
  jod.export.order     : ['company_code', 'month', 'basis', 'currency', 'entry_class', 'source_year', 'payment_key', 'line_key', 'event_key'],
  jod.export.columns   : ['company_code', 'month', 'basis', 'currency', 'entry_class', 'source_year', 'payment_key', 'line_key', 'event_key', 'amount']
) {
  amount @jod.currency: 'currency';
};

annotate PaidService.LinesEur with @(
  jod.export.measure   : 'paid',
  jod.export.view      : 'Paid rows by month in EUR',
  jod.export.definition: 'Payment and settlement classes by rule-defined event month, converted to EUR at the translation date of the document of the event. A line without a rate has no EUR amount.',
  jod.export.date_rule : 'translation date',
  jod.export.file      : 'paid-eur',
  jod.export.period    : 'month',
  jod.export.order     : ['company_code', 'month', 'entry_class', 'source_year', 'payment_key', 'line_key', 'event_key'],
  jod.export.columns   : ['company_code', 'month', 'entry_class', 'source_year', 'payment_key', 'line_key', 'event_key',
    'amount_eur', 'currency', 'eur_status', 'original_amount', 'original_currency', 'rate_type', 'eur_date',
    'rate', 'rate_valid_from', 'rate_type_used', 'rate_direction', 'rate_factor_from', 'rate_factor_to']
) {
  rate             @jod.number: true;
  rate_factor_from @jod.number: true;
  rate_factor_to   @jod.number: true;
  version @jod.number: true;
  amount_eur      @jod.currency: 'currency';
  original_amount @jod.currency: 'original_currency';
};
