using { jod.core } from './core-incomplete-origin';
using { jod.mart.Versions } from './mart';

namespace jod.mart;

@jod.measure: 'incomplete-origin'
view IncompleteOriginGroups as select from core.IncompleteOriginGroups as result
  inner join Versions as batch on batch.load_id = result.load_id and batch.measure = 'incomplete-origin' and batch.status = 'checked'
{
  key batch.version,
  key result.company_code,
  key result.basis,
  key result.currency,
      result.metric_revision,
      result.expected_origins,
      result.po_total,
      result.non_po_total,
      result.total_text,
      result.missing_origins
};

@jod.measure: 'incomplete-origin'
view IncompleteOriginDetails as select from core.IncompleteOriginDetails as detail
  inner join Versions as batch on batch.load_id = detail.load_id and batch.measure = 'incomplete-origin' and batch.status = 'checked'
{
  key batch.version,
  key detail.company_code,
  key detail.basis,
  key detail.currency,
  key detail.origin,
  key detail.row_key
};

@jod.measure: 'incomplete-origin'
view IncompleteOriginCoverage as select from core.IncompleteOriginCoverage as coverage
  inner join Versions as batch on batch.load_id = coverage.load_id and batch.measure = 'incomplete-origin' and batch.status = 'checked'
{
  key batch.version,
  key coverage.company_code,
  key coverage.basis,
  key coverage.currency,
      coverage.metric_revision,
      coverage.expected_origins,
      coverage.source_rows,
      coverage.source_total_text
};

@jod.measure: 'incomplete-origin'
view IncompleteOriginScope as select from core.IncompleteOriginScope as scope
  inner join Versions as batch on batch.load_id = scope.load_id and batch.measure = 'incomplete-origin' and batch.status = 'checked'
{
  key batch.version,
  key scope.company_code
};

// A reader is held to the administrator's rate type (srv/scoped-service.ts).
@jod.measure: 'incomplete-origin'
view IncompleteOriginGroupsEur as select from core.IncompleteOriginGroupsEur as result
  inner join Versions as batch on batch.load_id = result.load_id and batch.measure = 'incomplete-origin' and batch.status = 'checked'
{
  key batch.version,
  key result.company_code,
  key result.rate_type,
      result.metric_revision,
      result.expected_origins,
      result.missing_origins,
      result.po_total,
      result.non_po_total,
      'EUR' as currency : String(3),
      result.lines,
      result.lines_without_rate,
      case when result.lines_without_rate = 0 then 'ready'
        when result.po_total is null and result.non_po_total is null then 'none' else 'incomplete' end as eur_status : String(12)
};
