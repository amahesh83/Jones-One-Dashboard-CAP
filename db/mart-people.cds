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
        coverage.reason,
        coverage.ruleset
  };
