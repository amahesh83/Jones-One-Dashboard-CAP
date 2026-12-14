using { jod.mart } from '../db/mart';

@path    : 'po-counts'
@requires: 'DASH_Viewer'
@impl    : './po-counts-service.ts'
service PoCountsService {
  @readonly entity Companies as projection on mart.PoCountGroups;
  @readonly entity Vendors as projection on mart.VendorPoCountGroups;

  function exportCompanies(companies : String, format : String, expected_version : Integer)
    returns @Core.MediaType: 'application/octet-stream' LargeBinary;
  function exportVendors(companies : String, format : String, expected_version : Integer)
    returns @Core.MediaType: 'application/octet-stream' LargeBinary;
}

annotate PoCountsService.Companies with @(
  jod.export.measure   : 'po-counts',
  jod.export.view      : 'PO headers and eligible lines by company',
  jod.export.definition: 'Distinct PO documents and eligible canonical PO lines from the same Committed selection; not an independent EKKO header count.',
  jod.export.file      : 'po-counts-companies',
  jod.export.order     : ['company_code'],
  jod.export.columns   : ['company_code', 'date_from', 'date_to', 'po_headers', 'po_lines']
) {
  version @jod.number: true;
  company_name @jod.name: true;
  po_headers @jod.number: true;
  po_lines @jod.number: true;
};

annotate PoCountsService.Vendors with @(
  jod.export.measure   : 'po-counts',
  jod.export.view      : 'Distinct ORDERED PO documents by company, vendor and currency',
  jod.export.definition: 'Distinct ORDERED PO document counts by company, vendor and currency; currencies remain separate.',
  jod.export.file      : 'po-counts-vendors',
  jod.export.order     : ['company_code', 'vendor_code', 'currency'],
  jod.export.columns   : ['company_code', 'date_from', 'date_to', 'vendor_code', 'vendor_name', 'currency', 'po_count']
) {
  version @jod.number: true;
  company_name @jod.name: true;
  vendor_name @jod.name: true;
  po_count @jod.number: true;
};
