using { jod.core } from './core-open-commitment';
using { jod.mart.Versions } from './mart';
using { jod.raw.Loads, jod.raw.T001 } from './raw';

namespace jod.mart;

@jod.measure: 'open-commitment'
view OpenCommitmentGroups as select from core.OpenCommitmentGroups as group
  inner join Versions as batch on batch.load_id = group.load_id and batch.measure = 'open-commitment' and batch.status = 'checked'
  inner join Loads as load on load.load_id = group.load_id
  inner join T001 as company on company.load_id = group.load_id and company.MANDT = load.client and company.BUKRS = group.company_code
{
  key batch.version,
  key group.basis,
  key group.company_code,
  key group.currency,
  key group.category,
      company.BUTXT as company_name,
      group.open_commitment,
      group.line_count
};

// The same in group currency EUR. A reader is held to the administrator's rate type (srv/scoped-service.ts).
@jod.measure: 'open-commitment'
view OpenCommitmentGroupsEur as select from core.OpenCommitmentGroupsEur as aggregate
  inner join Versions as batch on batch.load_id = aggregate.load_id and batch.measure = 'open-commitment' and batch.status = 'checked'
  inner join Loads as load on load.load_id = aggregate.load_id
  inner join T001 as company on company.load_id = aggregate.load_id and company.MANDT = load.client and company.BUKRS = aggregate.company_code
{
  key batch.version,
  key aggregate.company_code,
  key aggregate.category,
  key aggregate.rate_type,
      company.BUTXT as company_name,
      aggregate.open_commitment as amount_eur,
      'EUR' as currency : String(3),
      aggregate.lines,
      aggregate.lines_without_rate,
      case when aggregate.lines_without_rate = 0 then 'ready' when aggregate.open_commitment is null then 'none'
        else 'incomplete' end as eur_status : String(12)
};
