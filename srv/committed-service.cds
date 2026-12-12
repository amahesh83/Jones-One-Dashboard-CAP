using { jod.mart } from '../db/mart';

@path    : 'committed'
@requires: 'DASH_Viewer'
@impl    : './committed-service.ts'
service CommittedService {
  @readonly entity Lines as projection on mart.CommittedLines;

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
