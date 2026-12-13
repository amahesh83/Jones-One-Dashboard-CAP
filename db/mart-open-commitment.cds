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
