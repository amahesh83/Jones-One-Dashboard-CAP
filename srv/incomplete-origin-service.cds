using { jod.mart } from '../db/mart';

@path    : 'incomplete-origin'
@requires: 'DASH_Viewer'
@impl    : './incomplete-origin-service.ts'
service IncompleteOriginService {
  @readonly entity Coverage as projection on mart.IncompleteOriginCoverage;
  @readonly entity Groups as projection on mart.IncompleteOriginGroups;
}
