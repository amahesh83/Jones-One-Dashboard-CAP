using { jod.core } from './core-payables-ageing';
using { jod.mart.Versions } from './mart';

namespace jod.mart;

@jod.measure: 'payables-ageing'
view PayablesAgeGroups as select from core.PayablesAgeGroups as ageing
  inner join Versions as batch on batch.load_id = ageing.load_id and batch.measure = 'payables-ageing' and batch.status = 'checked'
{
  key batch.version,
  key ageing.company_code,
  key ageing.basis,
  key ageing.currency,
  key ageing.bucket,
      ageing.age_basis,
      ageing.as_of,
      ageing.total_text,
      ageing.line_count
};

@jod.measure: 'payables-ageing'
view PayablesAgeCoverage as select from core.PayablesAgeCoverage as coverage
  inner join Versions as batch on batch.load_id = coverage.load_id and batch.measure = 'payables-ageing' and batch.status = 'checked'
{
  key batch.version,
  key coverage.company_code,
  key coverage.basis,
  key coverage.currency,
      coverage.age_basis,
      coverage.as_of,
      coverage.source_rows,
      coverage.open_rows,
      coverage.cleared_rows,
      coverage.eligible_rows,
      coverage.zero_open_rows
};

// The age groups in EUR. A reader is held to the administrator's rate type (srv/scoped-service.ts).
@jod.measure: 'payables-ageing'
view PayablesAgeGroupsEur as select from core.PayablesAgeGroupsEur as ageing
  inner join Versions as batch on batch.load_id = ageing.load_id and batch.measure = 'payables-ageing' and batch.status = 'checked'
{
  key batch.version,
  key ageing.company_code,
  key ageing.bucket,
  key ageing.rate_type,
      ageing.age_basis,
      ageing.as_of,
      ageing.amount as amount_eur,
      'EUR' as currency : String(3),
      ageing.line_count,
      ageing.lines_without_rate,
      case when ageing.lines_without_rate = 0 then 'ready' when ageing.amount is null then 'none' else 'incomplete' end
        as eur_status : String(12)
};
