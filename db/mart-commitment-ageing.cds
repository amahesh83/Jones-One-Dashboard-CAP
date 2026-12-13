using { jod.core } from './core-commitment-ageing';
using { jod.mart.Versions } from './mart';
using { jod.raw.Loads, jod.raw.T001 } from './raw';

namespace jod.mart;

@jod.measure: 'commitment-ageing'
view CommitmentAgeingCoverage as select from core.CommitmentAgeingCoverage as coverage
  inner join Versions as batch on batch.load_id = coverage.load_id and batch.measure = 'commitment-ageing' and batch.status = 'checked'
  inner join Loads as load on load.load_id = coverage.load_id
  inner join T001 as company on company.load_id = coverage.load_id and company.MANDT = load.client and company.BUKRS = coverage.company_code
{
  key batch.version,
  key coverage.company_code,
      company.BUTXT as company_name,
      coverage.business_date,
      coverage.time_zone,
      coverage.metric_revision,
      coverage.max_lookback_days,
      coverage.categories,
      coverage.included_states,
      coverage.included_lines,
      coverage.lines_outside_window,
      coverage.lines_truncated
};

@jod.measure: 'commitment-ageing'
view CommitmentAgeingGroups as select from core.CommitmentAgeingGroups as group
  inner join Versions as batch on batch.load_id = group.load_id and batch.measure = 'commitment-ageing' and batch.status = 'checked'
  inner join Loads as load on load.load_id = group.load_id
  inner join T001 as company on company.load_id = group.load_id and company.MANDT = load.client and company.BUKRS = group.company_code
{
  key batch.version,
  key group.basis,
  key group.company_code,
  key group.currency,
  key group.category,
  key group.bucket,
      company.BUTXT as company_name,
      group.open_commitment,
      group.lines
};

@jod.measure: 'commitment-ageing'
view CommitmentAgeingLines as select from core.CommitmentAgeingLines as line
  inner join Versions as batch on batch.load_id = line.load_id and batch.measure = 'commitment-ageing' and batch.status = 'checked'
  inner join Loads as load on load.load_id = line.load_id
  inner join T001 as company on company.load_id = line.load_id and company.MANDT = load.client and company.BUKRS = line.company_code
{
  key batch.version,
  key line.company_code,
  key line.document_key,
  key line.line_key,
      company.BUTXT as company_name,
      line.currency_document,
      line.currency_local,
      line.category,
      line.document_date,
      line.age_days,
      line.bucket,
      line.open_document,
      line.open_local
};
