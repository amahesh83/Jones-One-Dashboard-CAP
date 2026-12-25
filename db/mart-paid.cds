using { jod.core } from './core-paid';
using { jod.mart.Versions } from './mart';

namespace jod.mart;

@jod.measure: 'paid'
view PaidLines as select from core.PaidLines as paid
  inner join Versions as batch on batch.load_id = paid.load_id and batch.measure = 'paid' and batch.status = 'checked'
{
  key batch.version,
  key paid.company_code,
  key paid.basis,
  key paid.currency,
  key paid.month,
  key paid.entry_class,
  key paid.source_year,
  key paid.payment_key,
  key paid.line_key,
  key paid.event_key,
      paid.amount
};

// The same lines in group currency EUR, one for each payment line. A reader is held to the administrator's rate type
// (srv/scoped-service.ts).
@jod.measure: 'paid'
view PaidLinesEur as
  select from core.PaidLines as line
  inner join Versions as batch on batch.load_id = line.load_id and batch.measure = 'paid' and batch.status = 'checked'
  left join core.EurRatesUsed as used
    on used.load_id = line.load_id and used.measure = 'paid' and used.rate_type = 'EURX'
    and used.currency = line.eur_original_currency and used.rate_date = line.eur_date
    and line.eur_eurx_reason is null
{
  key batch.version,
  key line.company_code,
  key line.month,
  key line.entry_class,
  key line.source_year,
  key line.payment_key,
  key line.line_key,
  key line.event_key,
  key 'EURX' as rate_type : String(4),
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
} where line.basis = 'LOCAL'
  union all
  select from core.PaidLines as line
  inner join Versions as batch on batch.load_id = line.load_id and batch.measure = 'paid' and batch.status = 'checked'
  left join core.EurRatesUsed as used
    on used.load_id = line.load_id and used.measure = 'paid' and used.rate_type = 'M'
    and used.currency = line.eur_original_currency and used.rate_date = line.eur_date
    and line.eur_m_reason is null
{
  key batch.version,
  key line.company_code,
  key line.month,
  key line.entry_class,
  key line.source_year,
  key line.payment_key,
  key line.line_key,
  key line.event_key,
  key 'M' as rate_type : String(4),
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
} where line.basis = 'LOCAL'
  union all
  select from core.PaidLines as line
  inner join Versions as batch on batch.load_id = line.load_id and batch.measure = 'paid' and batch.status = 'checked'
  left join core.EurRatesUsed as used
    on used.load_id = line.load_id and used.measure = 'paid' and used.rate_type = 'P'
    and used.currency = line.eur_original_currency and used.rate_date = line.eur_date
    and line.eur_p_reason is null
{
  key batch.version,
  key line.company_code,
  key line.month,
  key line.entry_class,
  key line.source_year,
  key line.payment_key,
  key line.line_key,
  key line.event_key,
  key 'P' as rate_type : String(4),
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
} where line.basis = 'LOCAL';
