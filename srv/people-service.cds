using { jod.mart } from '../db/mart';

@path    : 'people'
@requires: 'DASH_Viewer'
@impl    : './people-service.ts'
service PeopleService {
  @readonly entity Coverage as projection on mart.PeopleCoverage;
  @readonly entity Groups as projection on mart.PeopleGroups;
  // Refused while creator display is off.
  @readonly entity Creators as projection on mart.PeopleCreators;

  // A person's name goes only to the roles that may see names, as company names do.
  annotate Creators with { creator_name @jod.name: true; };
}
