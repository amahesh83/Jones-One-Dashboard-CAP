using { jod.mart } from '../db/mart';
using { EurFigures } from './eur-types';

@path    : 'payables-ageing'
@requires: 'DASH_Viewer'
@impl    : './payables-ageing-service.ts'
service PayablesAgeingService {
  @readonly entity Coverage as projection on mart.PayablesAgeCoverage;
  @readonly entity Groups as projection on mart.PayablesAgeGroups;
  // The age groups in group currency EUR, at the administrator's rate type (srv/eur-read.ts).
  @readonly entity GroupsEur as projection on mart.PayablesAgeGroupsEur;

  // The payable in EUR of a company, or of all chosen companies (company_code empty).
  type EurTotal {
    company_code : String(4);
    state : String(10);
    total : String;
    lines : Integer;
    lines_without_rate : Integer;
  }

  type EurTotals {
    version : Integer;
    not_published : many String;
    totals : many EurTotal;
    eur : EurFigures; // what was not converted and the rates used
  }

  function totalsEur(companies : String, expected_rate_type : String) returns EurTotals;
}

annotate PayablesAgeingService.Coverage {
  version         @jod.number: true;
  source_rows     @jod.number: true;
  open_rows       @jod.number: true;
  cleared_rows    @jod.number: true;
  eligible_rows   @jod.number: true;
  zero_open_rows  @jod.number: true;
}

annotate PayablesAgeingService.Groups {
  version      @jod.number: true;
  total_text   @jod.currency: 'currency';
  line_count   @jod.number: true;
}

annotate PayablesAgeingService.GroupsEur {
  version             @jod.number: true;
  amount_eur          @jod.currency: 'currency';
  line_count          @jod.number: true;
  lines_without_rate  @jod.number: true;
}
