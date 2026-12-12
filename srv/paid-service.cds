using { jod.mart } from '../db/mart';

@path    : 'paid'
@requires: 'DASH_Viewer'
@impl    : './paid-service.ts'
service PaidService {
  @readonly entity Lines as projection on mart.PaidLines;

  function exportLines(companies : String, date_from : String, date_to : String, format : String, expected_version : Integer)
    returns @Core.MediaType: 'application/octet-stream' LargeBinary;
}

annotate PaidService.Lines with @(
  jod.export.measure   : 'paid',
  jod.export.view      : 'Paid rows by month',
  jod.export.definition: 'Gross vendor payment by posting month. Reversals and settlement classes follow the paid measure rules; currencies stay separate.',
  jod.export.file      : 'paid',
  jod.export.period    : 'month',
  jod.export.order     : ['company_code', 'month', 'basis', 'currency', 'entry_class', 'payment_key', 'line_key'],
  jod.export.columns   : ['company_code', 'month', 'basis', 'currency', 'entry_class', 'payment_key', 'line_key', 'amount']
) {
  amount @jod.currency: 'currency';
};
