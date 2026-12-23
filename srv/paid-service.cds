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
