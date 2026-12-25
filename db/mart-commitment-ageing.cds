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

// The age bands in group currency EUR. A reader is held to the administrator's rate type (srv/scoped-service.ts).
@jod.measure: 'commitment-ageing'
view CommitmentAgeingGroupsEur as select from core.CommitmentAgeingGroupsEur as aggregate
  inner join Versions as batch on batch.load_id = aggregate.load_id and batch.measure = 'commitment-ageing' and batch.status = 'checked'
  inner join Loads as load on load.load_id = aggregate.load_id
  inner join T001 as company on company.load_id = aggregate.load_id and company.MANDT = load.client and company.BUKRS = aggregate.company_code
{
  key batch.version,
  key aggregate.company_code,
  key aggregate.category,
  key aggregate.bucket,
  key aggregate.rate_type,
      company.BUTXT as company_name,
      aggregate.open_commitment as amount_eur,
      'EUR' as currency : String(3),
      aggregate.lines,
      aggregate.lines_without_rate,
      case when aggregate.lines_without_rate = 0 then 'ready' when aggregate.open_commitment is null then 'none'
        else 'incomplete' end as eur_status : String(12)
};

// The same lines in EUR, one row for each rate type.
@jod.measure: 'commitment-ageing'
view CommitmentAgeingLinesEur as
  select from core.CommitmentAgeingLines as line
  inner join Versions as batch on batch.load_id = line.load_id and batch.measure = 'commitment-ageing' and batch.status = 'checked'
  inner join Loads as load on load.load_id = line.load_id
  inner join T001 as company on company.load_id = line.load_id and company.MANDT = load.client and company.BUKRS = line.company_code
  left join core.EurRatesUsed as used
    on used.load_id = line.load_id and used.measure = 'commitment-ageing' and used.rate_type = 'EURX'
    and used.currency = line.eur_original_currency and used.rate_date = line.eur_date
    and line.eur_eurx_reason is null
{
  key batch.version,
  key line.company_code,
  key line.document_key,
  key line.line_key,
  key 'EURX' as rate_type : String(4),
      company.BUTXT as company_name,
      line.category,
      line.document_date,
      line.age_days,
      line.bucket,
      line.eur_eurx as amount_eur,
      'EUR' as currency : String(3),
      case when line.eur_eurx is null then 'missing_rate' when line.eur_eurx_reason = 'no_rate_needed' then 'no_rate_needed'
        else 'converted' end as eur_status : String(14),
      case when line.eur_eurx is null then line.eur_eurx_reason end as missing_reason : String(20),
      line.eur_original as original_amount,
      line.eur_original_currency as original_currency,
      line.eur_date,
      line.eur_date_source,
      used.rate,
      used.valid_from as rate_valid_from,
      used.used_type as rate_type_used,
      used.direction as rate_direction,
      used.factor_from as rate_factor_from,
      used.factor_to as rate_factor_to
}
  union all
  select from core.CommitmentAgeingLines as line
  inner join Versions as batch on batch.load_id = line.load_id and batch.measure = 'commitment-ageing' and batch.status = 'checked'
  inner join Loads as load on load.load_id = line.load_id
  inner join T001 as company on company.load_id = line.load_id and company.MANDT = load.client and company.BUKRS = line.company_code
  left join core.EurRatesUsed as used
    on used.load_id = line.load_id and used.measure = 'commitment-ageing' and used.rate_type = 'M'
    and used.currency = line.eur_original_currency and used.rate_date = line.eur_date
    and line.eur_m_reason is null
{
  key batch.version,
  key line.company_code,
  key line.document_key,
  key line.line_key,
  key 'M' as rate_type : String(4),
      company.BUTXT as company_name,
      line.category,
      line.document_date,
      line.age_days,
      line.bucket,
      line.eur_m as amount_eur,
      'EUR' as currency : String(3),
      case when line.eur_m is null then 'missing_rate' when line.eur_m_reason = 'no_rate_needed' then 'no_rate_needed'
        else 'converted' end as eur_status : String(14),
      case when line.eur_m is null then line.eur_m_reason end as missing_reason : String(20),
      line.eur_original as original_amount,
      line.eur_original_currency as original_currency,
      line.eur_date,
      line.eur_date_source,
      used.rate,
      used.valid_from as rate_valid_from,
      used.used_type as rate_type_used,
      used.direction as rate_direction,
      used.factor_from as rate_factor_from,
      used.factor_to as rate_factor_to
}
  union all
  select from core.CommitmentAgeingLines as line
  inner join Versions as batch on batch.load_id = line.load_id and batch.measure = 'commitment-ageing' and batch.status = 'checked'
  inner join Loads as load on load.load_id = line.load_id
  inner join T001 as company on company.load_id = line.load_id and company.MANDT = load.client and company.BUKRS = line.company_code
  left join core.EurRatesUsed as used
    on used.load_id = line.load_id and used.measure = 'commitment-ageing' and used.rate_type = 'P'
    and used.currency = line.eur_original_currency and used.rate_date = line.eur_date
    and line.eur_p_reason is null
{
  key batch.version,
  key line.company_code,
  key line.document_key,
  key line.line_key,
  key 'P' as rate_type : String(4),
      company.BUTXT as company_name,
      line.category,
      line.document_date,
      line.age_days,
      line.bucket,
      line.eur_p as amount_eur,
      'EUR' as currency : String(3),
      case when line.eur_p is null then 'missing_rate' when line.eur_p_reason = 'no_rate_needed' then 'no_rate_needed'
        else 'converted' end as eur_status : String(14),
      case when line.eur_p is null then line.eur_p_reason end as missing_reason : String(20),
      line.eur_original as original_amount,
      line.eur_original_currency as original_currency,
      line.eur_date,
      line.eur_date_source,
      used.rate,
      used.valid_from as rate_valid_from,
      used.used_type as rate_type_used,
      used.direction as rate_direction,
      used.factor_from as rate_factor_from,
      used.factor_to as rate_factor_to
};
