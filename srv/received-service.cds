using { jod.mart } from '../db/mart';

@path    : 'received'
@requires: 'DASH_Viewer'
@impl    : './received-service.ts'
service ReceivedService {
  @readonly entity Events as projection on mart.ReceivedEvents;

  function exportEvents(companies : String, date_from : Date, date_to : Date, format : String, expected_version : Integer)
    returns @Core.MediaType: 'application/octet-stream' LargeBinary;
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
