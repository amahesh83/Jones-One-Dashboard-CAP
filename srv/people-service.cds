using { jod.mart } from '../db/mart';

@path    : 'people'
@requires: 'DASH_Viewer'
@impl    : './people-service.ts'
service PeopleService {
  @readonly entity Coverage as projection on mart.PeopleCoverage;
  @readonly entity Groups as projection on mart.PeopleGroups;
  // Refused while creator display is off.
  @readonly entity Creators as projection on mart.PeopleCreators;
  // The same in group currency EUR, at the administrator's rate type.
  @readonly entity GroupsEur as projection on mart.PeopleGroupsEur;
  @readonly entity CreatorsEur as projection on mart.PeopleCreatorsEur;

  // A person's name goes only to the roles that may see names, as company names do.
  annotate Creators with { creator_name @jod.name: true; };
  annotate CreatorsEur with { creator_name @jod.name: true; };
}
