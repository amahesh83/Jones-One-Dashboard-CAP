using { jod.mart } from '../db/mart';

@path    : 'payables-ageing'
@requires: 'DASH_Viewer'
@impl    : './payables-ageing-service.ts'
service PayablesAgeingService {
  @readonly entity Coverage as projection on mart.PayablesAgeCoverage;
  @readonly entity Groups as projection on mart.PayablesAgeGroups;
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
