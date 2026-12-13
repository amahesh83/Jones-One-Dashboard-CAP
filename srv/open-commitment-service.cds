using { jod.mart } from '../db/mart';

@path    : 'open-commitment'
@requires: 'DASH_Viewer'
@impl    : './open-commitment-service.ts'
service OpenCommitmentService {
  @readonly entity Groups as projection on mart.OpenCommitmentGroups;

  function exportGroups(companies : String, format : String, expected_version : Integer)
    returns @Core.MediaType: 'application/octet-stream' LargeBinary;
}

annotate OpenCommitmentService.Groups with @(
  jod.export.measure   : 'open-commitment',
  jod.export.view      : 'Open commitment by company, currency and category',
  jod.export.definition: 'Remaining PO obligation after received and invoiced progress, floored per line before grouping. Currency bases stay separate.',
  jod.export.file      : 'open-commitment',
  jod.export.order     : ['company_code', 'basis', 'currency', 'category'],
  jod.export.columns   : ['company_code', 'basis', 'currency', 'category', 'open_commitment', 'line_count']
) {
  version @jod.number: true;
  company_name @jod.name: true;
  open_commitment @jod.currency: 'currency';
  line_count @jod.number: true;
};
