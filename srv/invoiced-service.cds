using { jod.mart } from '../db/mart';

// Every read is limited to the caller's companies (srv/scope.ts).
@path    : 'invoiced'
@requires: 'DASH_Viewer'
@impl    : './invoiced-service.ts'
service InvoicedService {
  @readonly entity Lines as projection on mart.InvoiceLines;
}
