using { jod.mart } from '../db/mart';
using { EurCompany, EurFigures } from './eur-types';

@path    : 'received'
@requires: 'DASH_Viewer'
@impl    : './received-service.ts'
service ReceivedService {
  @readonly entity Events as projection on mart.ReceivedEvents;
  // The same receipts in group currency EUR, at the administrator's rate type (srv/eur-read.ts).
  @readonly entity LinesEur as projection on mart.ReceivedEventsEur;

  type EurTotals {
    readiness     : String; // ready, partial or wrong-period
    version       : Integer;
    covered_from  : Date;   // first and last posting date of the chosen companies in the live version
    covered_to    : Date;
    not_published : many String;
    totals        : many EurCompany; // each published company, then all of them (company_code empty)
    eur           : EurFigures; // what was not converted and the rates used
  }

  // The receipts in EUR, by company and over the chosen companies; dates are posting dates.
  function totalsEur(
    companies : String, date_from : Date, date_to : Date, expected_version : Integer, expected_rate_type : String
  ) returns EurTotals;

  function exportEvents(companies : String, date_from : Date, date_to : Date, format : String, expected_version : Integer)
    returns @Core.MediaType: 'application/octet-stream' LargeBinary;
  // The same file in EUR.
  function exportLinesEur(
    companies : String, date_from : Date, date_to : Date, format : String, expected_version : Integer,
    expected_rate_type : String
  ) returns @Core.MediaType: 'application/octet-stream' LargeBinary;
}

annotate ReceivedService.Events with @(
  jod.export.measure   : 'received',
  jod.export.view      : 'Received goods receipt events',
  jod.export.definition: 'Goods receipt quantity valued at current PO price, signed by debit and credit, in separate document and local currencies.',
  jod.export.file      : 'received',
  jod.export.date      : 'posting_date',
  jod.export.order     : ['company_code', 'posting_date', 'document_key', 'line_key', 'year_key', 'receipt_key', 'receipt_line', 'account_assignment'],
  jod.export.columns   : ['company_code', 'posting_date', 'document_key', 'line_key', 'year_key', 'receipt_key', 'receipt_line', 'account_assignment',
    'amount_document', 'currency_document', 'amount_local', 'currency_local']
) {
  version @jod.number: true;
  company_name @jod.name: true;
  amount_document @jod.currency: 'currency_document';
  amount_local @jod.currency: 'currency_local';
};

annotate ReceivedService.LinesEur with @(
  jod.export.measure   : 'received',
  jod.export.view      : 'Received goods receipt events in EUR',
  jod.export.definition: 'Goods receipt quantity valued at current PO price, signed by debit and credit, converted to EUR at the posting date of the receipt. A line without a rate has no EUR amount.',
  jod.export.date_rule : 'posting date',
  jod.export.file      : 'received-eur',
  jod.export.date      : 'posting_date',
  jod.export.order     : ['company_code', 'posting_date', 'document_key', 'line_key', 'year_key', 'receipt_key', 'receipt_line', 'account_assignment'],
  jod.export.columns   : ['company_code', 'posting_date', 'document_key', 'line_key', 'year_key', 'receipt_key', 'receipt_line', 'account_assignment',
    'amount_eur', 'currency', 'eur_status', 'original_amount', 'original_currency', 'rate_type', 'eur_date',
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
