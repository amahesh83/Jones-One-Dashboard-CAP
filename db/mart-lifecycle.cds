using { jod.core } from './core-lifecycle';
using { jod.mart.Versions } from './mart';
using { jod.raw.Loads, jod.raw.T001 } from './raw';

namespace jod.mart;

@jod.measure: 'lifecycle'
view LifecycleStatusGroups as select from core.LifecycleStatusGroups as group
  inner join Versions as batch on batch.load_id = group.load_id and batch.measure = 'lifecycle' and batch.status = 'checked'
  inner join Loads as load on load.load_id = group.load_id
  inner join T001 as company on company.load_id = group.load_id and company.MANDT = load.client and company.BUKRS = group.company_code
{
  key batch.version,
  key group.group_kind,
  key group.company_code,
  key group.category,
  key group.dimension,
  key group.status,
  key group.currency,
      company.BUTXT as company_name,
      group.line_count,
      group.document_net
};

@jod.measure: 'lifecycle'
view LifecycleDownPayments as select from core.LifecycleDownPayments as down
  inner join Versions as batch on batch.load_id = down.load_id and batch.measure = 'lifecycle' and batch.status = 'checked'
  inner join Loads as load on load.load_id = down.load_id
  inner join T001 as company on company.load_id = down.load_id and company.MANDT = load.client and company.BUKRS = down.company_code
{
  key batch.version,
  key down.company_code,
      company.BUTXT as company_name,
      down.count
};
