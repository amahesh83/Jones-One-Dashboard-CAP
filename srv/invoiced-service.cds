using { jod.mart } from '../db/mart';

// Every read is limited to the caller's companies (srv/scope.ts) and to the live version.
// Nothing published is `424 SourceNotPublished`, never an empty or zero answer.
@path    : 'invoiced'
@requires: 'DASH_Viewer'
@impl    : './invoiced-service.ts'
service InvoicedService {
  @readonly entity Lines as projection on mart.InvoiceLines;

  type Total {
    company_code : String(4);
    basis        : String(8); // DOCUMENT or LOCAL currency
    currency     : String(3);
    origin       : String(6); // PO or NON_PO
    total        : String;    // exact decimal text in the currency's own places
    lines        : Integer;
  }

  type Summary {
    readiness     : String; // ready, no-data or wrong-period
    version       : Integer;
    covered_from  : Date;
    covered_to    : Date;
    not_published : many String; // chosen companies the live version does not hold
    totals        : many Total;
  }

  function summary(companies : String, date_from : Date, date_to : Date) returns Summary;
}
