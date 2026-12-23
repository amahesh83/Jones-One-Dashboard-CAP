using { jod.mart } from '../db/mart';

@path    : 'open-commitment'
@requires: 'DASH_Viewer'
@impl    : './open-commitment-service.ts'
service OpenCommitmentService {
  @readonly entity Groups as projection on mart.OpenCommitmentGroups;

  type Total {
    company_code : String(4);
    basis        : String(8); // DOCUMENT or LOCAL currency
    currency     : String(3);
    total        : String;    // exact decimal text in the currency's own places
    lines        : Integer;   // PO lines contributing to the open commitment total
  }

  // Open commitment has no date dimension: covered_from and covered_to are always null, and
  // readiness is only 'ready' or 'no-data' (never partial or wrong-period, which need a range).
  type Summary {
    readiness     : String; // ready or no-data
    version       : Integer;
    covered_from  : Date;   // always null: no date dimension
    covered_to    : Date;   // always null: no date dimension
    ledger_year   : String(4); // year of the load behind the live version: orders dated in it, receipts and invoices to its end; null when unknown
    not_published : many String; // chosen companies the live version does not hold
    totals        : many Total;
  }

  function summary(companies : String) returns Summary;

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
