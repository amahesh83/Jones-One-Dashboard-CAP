using { CurrencyTotal } from './currency-totals';
using { jod.mart } from '../db/mart';
using { EurFigures } from './eur-types';

@path    : 'open-commitment'
@requires: 'DASH_Viewer'
@impl    : './open-commitment-service.ts'
service OpenCommitmentService {
  @readonly entity Groups as projection on mart.OpenCommitmentGroups;
  // The same in group currency EUR, at the administrator's rate type (srv/eur-read.ts).
  @readonly entity GroupsEur as projection on mart.OpenCommitmentGroupsEur;

  type Total {
    company_code : String(4);
    basis        : String(8); // DOCUMENT or LOCAL currency
    currency     : String(3);
    total        : String;    // exact decimal text in the currency's own places
    lines        : Integer;   // PO lines contributing to the open commitment total
    // In EUR only (srv/eur-types.cds).
    state        : String(10);
    lines_without_rate : Integer;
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
    key_date      : Date;   // the day the open amounts stand at, 31 December of the ledger year
    totals        : many Total;
    currency_totals : many CurrencyTotal; // over the chosen companies
    eur           : EurFigures; // in EUR only
  }

  // `currency_view` EUR gives group currency EUR, at the rate of the key date; `expected_rate_type` is the type on
  // screen: another one is 409.
  function summary(
    companies : String, expected_version : Integer, currency_view : String, expected_rate_type : String
  ) returns Summary;

  function exportGroups(companies : String, format : String, expected_version : Integer)
    returns @Core.MediaType: 'application/octet-stream' LargeBinary;
  // The same file in EUR.
  function exportGroupsEur(companies : String, format : String, expected_version : Integer, expected_rate_type : String)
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

annotate OpenCommitmentService.GroupsEur with @(
  jod.export.measure   : 'open-commitment',
  jod.export.view      : 'Open commitment by company and category in EUR',
  jod.export.definition: 'Remaining PO obligation, floored per line, converted to EUR at the rate of the key date. A group with lines without a rate holds the converted part only and says how many lines are missing.',
  jod.export.date_rule : 'rate at key date',
  jod.export.file      : 'open-commitment-eur',
  jod.export.order     : ['company_code', 'category'],
  jod.export.columns   : ['company_code', 'category', 'amount_eur', 'currency', 'eur_status', 'lines', 'lines_without_rate', 'rate_type']
) {
  version @jod.number: true;
  company_name @jod.name: true;
  amount_eur @jod.currency: 'currency';
  lines @jod.number: true;
  lines_without_rate @jod.number: true;
};
