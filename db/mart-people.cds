using { jod.core } from './core-people';
using { jod.mart.Versions } from './mart';

namespace jod.mart;

@jod.measure: 'people'
view PeopleGroups as
  select from core.PeopleGroups as aggregate
  inner join Versions as batch
    on batch.load_id = aggregate.load_id and batch.measure = 'people' and batch.status = 'checked'
  {
    key batch.version,
    key aggregate.company_code,
    key aggregate.document_kind,
    key aggregate.currency_code,
    key aggregate.classification,
        cast(null as String(12)) as creator_id,
        aggregate.amount_text,
        aggregate.documents,
        aggregate.basis,
        aggregate.label,
        aggregate.ruleset
  };

// One row per creator and group. Written only by a build made while creator display is on.
@jod.measure: 'people'
view PeopleCreators as
  select from core.PeopleCreatorGroups as detail
  inner join Versions as batch
    on batch.load_id = detail.load_id and batch.measure = 'people' and batch.status = 'checked'
  left join core.PeopleCreatorNames as named
    on named.load_id = detail.load_id and named.creator_id = detail.creator_id
  {
    key batch.version,
    key detail.company_code,
    key detail.document_kind,
    key detail.currency_code,
    key detail.classification,
    key detail.creator_id,
        named.creator_name,
        detail.amount_text,
        detail.documents,
        detail.basis,
        detail.label,
        detail.ruleset
  };

@jod.measure: 'people'
view PeopleCoverage as
  select from core.PeopleCoverage as coverage
  inner join Versions as batch
    on batch.load_id = coverage.load_id and batch.measure = 'people' and batch.status = 'checked'
  {
    key batch.version,
    key coverage.company_code,
        coverage.date_from,
        coverage.date_to,
        coverage.state,
        coverage.documents,
        coverage.unclassified_documents,
        coverage.unvalued_documents,
        coverage.reason,
        coverage.ruleset,
        // Filled by the service at read time: whether creator display is on now.
        cast(null as Boolean) as ids_shown,
        // Also filled at read time: whether this reader can be shown who each ID is.
        cast(null as Boolean) as labels_shown
  };

// The class totals in group currency EUR. A reader is held to the administrator's rate type (srv/scoped-service.ts).
@jod.measure: 'people'
view PeopleGroupsEur as
  select from core.PeopleGroupsEur as aggregate
  inner join Versions as batch
    on batch.load_id = aggregate.load_id and batch.measure = 'people' and batch.status = 'checked'
  {
    key batch.version,
    key aggregate.company_code,
    key aggregate.document_kind,
    key aggregate.classification,
    key aggregate.rate_type,
        aggregate.amount as amount_eur,
        'EUR' as currency : String(3),
        aggregate.documents,
        aggregate.lines,
        aggregate.lines_without_rate,
        case when aggregate.lines_without_rate = 0 then 'ready' when aggregate.amount is null then 'none'
          else 'incomplete' end as eur_status : String(12),
        aggregate.basis,
        aggregate.label,
        aggregate.ruleset
  };

@jod.measure: 'people'
view PeopleCreatorsEur as
  select from core.PeopleCreatorGroupsEur as aggregate
  inner join Versions as batch
    on batch.load_id = aggregate.load_id and batch.measure = 'people' and batch.status = 'checked'
  left join core.PeopleCreatorNames as named
    on named.load_id = aggregate.load_id and named.creator_id = aggregate.creator_id
  {
    key batch.version,
    key aggregate.company_code,
    key aggregate.document_kind,
    key aggregate.classification,
    key aggregate.creator_id,
    key aggregate.rate_type,
        named.creator_name,
        aggregate.amount as amount_eur,
        'EUR' as currency : String(3),
        aggregate.documents,
        aggregate.lines,
        aggregate.lines_without_rate,
        case when aggregate.lines_without_rate = 0 then 'ready' when aggregate.amount is null then 'none'
          else 'incomplete' end as eur_status : String(12),
        aggregate.basis,
        aggregate.label,
        aggregate.ruleset
  };
