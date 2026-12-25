using { jod.mart } from '../db/mart';

@path    : 'incomplete-origin'
@requires: 'DASH_Viewer'
@impl    : './incomplete-origin-service.ts'
service IncompleteOriginService {
  @readonly entity Coverage as projection on mart.IncompleteOriginCoverage;
  @readonly entity Groups as projection on mart.IncompleteOriginGroups;
  // The groups in group currency EUR, at the administrator's rate type (srv/eur-read.ts). One row for each company.
  @readonly entity GroupsEur as projection on mart.IncompleteOriginGroupsEur;
}

annotate IncompleteOriginService.GroupsEur {
  version             @jod.number: true;
  po_total            @jod.currency: 'currency';
  non_po_total        @jod.currency: 'currency';
  lines               @jod.number: true;
  lines_without_rate  @jod.number: true;
}
