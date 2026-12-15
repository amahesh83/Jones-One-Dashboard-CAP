using { jod.mart } from '../db/mart';

@path    : 'people'
@requires: 'DASH_Viewer'
@impl    : './people-service.ts'
service PeopleService {
  @readonly entity Coverage as projection on mart.PeopleCoverage;
  @readonly entity Groups as projection on mart.PeopleGroups;
}
