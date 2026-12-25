using { jod.core } from './core-received';
using { jod.mart.Versions } from './mart';
using { jod.raw.Loads, jod.raw.T001 } from './raw';

namespace jod.mart;

@jod.measure: 'received'
view ReceivedEvents as select from core.ReceivedEvents as event
  inner join Versions as batch on batch.load_id = event.load_id and batch.measure = 'received' and batch.status = 'checked'
  inner join Loads as load on load.load_id = event.load_id
  inner join T001 as company on company.load_id = event.load_id and company.MANDT = load.client and company.BUKRS = event.company_code
{
  key batch.version,
  key event.company_code,
  key event.document_key,
  key event.line_key,
  key event.year_key,
  key event.receipt_key,
  key event.receipt_line,
  key event.account_assignment,
      event.posting_date,
      company.BUTXT as company_name,
      event.amount_document,
      event.currency_document,
      event.amount_local,
      event.currency_local
};

// The same receipts in group currency EUR. A reader is held to the administrator's rate type
// (srv/scoped-service.ts).
@jod.measure: 'received'
view ReceivedEventsEur as
  select from core.ReceivedEvents as line
  inner join Versions as batch on batch.load_id = line.load_id and batch.measure = 'received' and batch.status = 'checked'
  inner join Loads as load on load.load_id = line.load_id
  inner join T001 as company on company.load_id = line.load_id and company.MANDT = load.client and company.BUKRS = line.company_code
  left join core.EurRatesUsed as used
    on used.load_id = line.load_id and used.measure = 'received' and used.rate_type = 'EURX'
    and used.currency = line.eur_original_currency and used.rate_date = line.eur_date
    and line.eur_eurx_reason is null
{
  key batch.version,
  key line.company_code,
  key line.document_key,
  key line.line_key,
  key line.year_key,
  key line.receipt_key,
  key line.receipt_line,
  key line.account_assignment,
  key 'EURX' as rate_type : String(4),
      line.posting_date,
      company.BUTXT as company_name,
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
  select from core.ReceivedEvents as line
  inner join Versions as batch on batch.load_id = line.load_id and batch.measure = 'received' and batch.status = 'checked'
  inner join Loads as load on load.load_id = line.load_id
  inner join T001 as company on company.load_id = line.load_id and company.MANDT = load.client and company.BUKRS = line.company_code
  left join core.EurRatesUsed as used
    on used.load_id = line.load_id and used.measure = 'received' and used.rate_type = 'M'
    and used.currency = line.eur_original_currency and used.rate_date = line.eur_date
    and line.eur_m_reason is null
{
  key batch.version,
  key line.company_code,
  key line.document_key,
  key line.line_key,
  key line.year_key,
  key line.receipt_key,
  key line.receipt_line,
  key line.account_assignment,
  key 'M' as rate_type : String(4),
      line.posting_date,
      company.BUTXT as company_name,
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
  select from core.ReceivedEvents as line
  inner join Versions as batch on batch.load_id = line.load_id and batch.measure = 'received' and batch.status = 'checked'
  inner join Loads as load on load.load_id = line.load_id
  inner join T001 as company on company.load_id = line.load_id and company.MANDT = load.client and company.BUKRS = line.company_code
  left join core.EurRatesUsed as used
    on used.load_id = line.load_id and used.measure = 'received' and used.rate_type = 'P'
    and used.currency = line.eur_original_currency and used.rate_date = line.eur_date
    and line.eur_p_reason is null
{
  key batch.version,
  key line.company_code,
  key line.document_key,
  key line.line_key,
  key line.year_key,
  key line.receipt_key,
  key line.receipt_line,
  key line.account_assignment,
  key 'P' as rate_type : String(4),
      line.posting_date,
      company.BUTXT as company_name,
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
