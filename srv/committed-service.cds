using { jod.mart } from '../db/mart';

@path    : 'committed'
@requires: 'DASH_Viewer'
@impl    : './committed-service.ts'
service CommittedService {
  @readonly entity Lines as projection on mart.CommittedLines;

  type Total {
    company_code : String(4);
    basis        : String(8); // DOCUMENT or LOCAL currency
    currency     : String(3);
    total        : String;    // exact decimal text in the currency's own places
    lines        : Integer;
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
  }

  function summary(companies : String, date_from : Date, date_to : Date) returns Summary;

  function exportLines(companies : String, date_from : Date, date_to : Date, format : String, expected_version : Integer)
    returns @Core.MediaType: 'application/octet-stream' LargeBinary;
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
