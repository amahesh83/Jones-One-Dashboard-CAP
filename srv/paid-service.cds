using { jod.mart } from '../db/mart';

@path    : 'paid'
@requires: 'DASH_Viewer'
@impl    : './paid-service.ts'
service PaidService {
  @readonly entity Lines as projection on mart.PaidLines;

  type Total {
    company_code : String(4);
    basis        : String(8); // DOCUMENT or LOCAL currency
    currency     : String(3);
    total        : String;    // exact decimal text in the currency's own places
    lines        : Integer;   // VENDOR_PAYMENT rows contributing to the Paid total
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
  }

  function summary(companies : String, date_from : Date, date_to : Date) returns Summary;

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
    month_totals  : many MonthSum;
  }

  // The same counting as `summary`, month by month. Every month of the chosen dates counts in full.
  function monthly(companies : String, date_from : Date, date_to : Date, expected_version : Integer) returns Monthly;

  function exportLines(companies : String, date_from : String, date_to : String, format : String, expected_version : Integer)
    returns @Core.MediaType: 'application/octet-stream' LargeBinary;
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
