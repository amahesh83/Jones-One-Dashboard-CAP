using { jod.core } from './core-allocation';
using { jod.mart.Versions } from './mart';
using { jod.raw.Loads } from './raw';

namespace jod.mart;

@jod.measure: 'allocation'
view AllocationCoverage as select from core.AllocationCoverage as coverage
  inner join Versions as batch on batch.load_id = coverage.load_id and batch.measure = 'allocation' and batch.status = 'checked'
  inner join Loads as load on load.load_id = coverage.load_id
{
  key batch.version,
  key coverage.company_code,
      coverage.source_line_count,
      coverage.account_row_count
};

@jod.measure: 'allocation'
view AllocationGroups as select from core.AllocationGroups as allocation
  inner join Versions as batch on batch.load_id = allocation.load_id and batch.measure = 'allocation' and batch.status = 'checked'
  inner join Loads as load on load.load_id = allocation.load_id
{
  key batch.version,
  key allocation.company_code,
  key allocation.basis,
  key allocation.currency,
  key allocation.category,
      allocation.source_line_count,
      allocation.allocated_share_count,
      allocation.unassigned_line_count,
      allocation.source_total,
      allocation.allocated_total
};

@jod.measure: 'allocation'
view AllocationLines as select from core.AllocationLines as line
  inner join Versions as batch on batch.load_id = line.load_id and batch.measure = 'allocation' and batch.status = 'checked'
  inner join Loads as load on load.load_id = line.load_id
{
  key batch.version,
  key line.company_code,
  key line.document_key,
  key line.line_key,
  key line.basis,
  key line.account_line,
      line.category,
      line.currency,
      line.cost_center,
      line.wbs_element,
      line.gl_account,
      line.anln1,
      line.anln2,
      line.aufnr,
      line.nplnr,
      line.prctr,
      line.kokrs,
      line.kblnr,
      line.kblpos,
      line.projn,
      line.kstrg,
      line.fipos,
      line.fistl,
      line.geber,
      line.grant_nbr,
      line.fkber,
      line.lstar,
      line.vbeln,
      line.vbelp,
      line.prznr,
      line.amount
};

// Group currency EUR (decision 37). A reader is held to the administrator's rate type (srv/scoped-service.ts,
// srv/export.ts). An amount that is null has no rate; it is never zero.
@jod.measure: 'allocation'
view AllocationGroupsEur as select from core.AllocationGroupsEur as allocation
  inner join Versions as batch on batch.load_id = allocation.load_id and batch.measure = 'allocation' and batch.status = 'checked'
  inner join Loads as load on load.load_id = allocation.load_id
{
  key batch.version,
  key allocation.company_code,
  key allocation.category,
  key allocation.rate_type,
      allocation.amount as amount_eur,
      'EUR' as currency : String(3),
      allocation.source_line_count,
      allocation.allocated_share_count,
      allocation.unassigned_line_count,
      allocation.lines_without_rate,
      case when allocation.lines_without_rate = 0 then 'ready' when allocation.amount is null then 'none'
        else 'incomplete' end as eur_status : String(12)
};

// The share lines in EUR, one row for each rate type, with the rate that was used.
@jod.measure: 'allocation'
view AllocationLinesEur as
  select from core.AllocationLines as line
  inner join Versions as batch on batch.load_id = line.load_id and batch.measure = 'allocation' and batch.status = 'checked'
  inner join Loads as load on load.load_id = line.load_id
  left join core.EurRatesUsed as used on used.load_id = line.load_id and used.measure = 'allocation'
    and used.rate_type = 'EURX' and used.currency = line.eur_original_currency and used.rate_date = line.eur_date
    and line.eur_eurx_reason is null
{
  key batch.version,
  key line.company_code,
  key line.document_key,
  key line.line_key,
  key line.account_line,
  key 'EURX' as rate_type : String(4),
      line.category,
      line.cost_center,
      line.wbs_element,
      line.gl_account,
      line.anln1,
      line.anln2,
      line.aufnr,
      line.nplnr,
      line.prctr,
      line.kokrs,
      line.kblnr,
      line.kblpos,
      line.projn,
      line.kstrg,
      line.fipos,
      line.fistl,
      line.geber,
      line.grant_nbr,
      line.fkber,
      line.lstar,
      line.vbeln,
      line.vbelp,
      line.prznr,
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
  where line.basis = 'LOCAL'
  union all
  select from core.AllocationLines as line
  inner join Versions as batch on batch.load_id = line.load_id and batch.measure = 'allocation' and batch.status = 'checked'
  inner join Loads as load on load.load_id = line.load_id
  left join core.EurRatesUsed as used on used.load_id = line.load_id and used.measure = 'allocation'
    and used.rate_type = 'M' and used.currency = line.eur_original_currency and used.rate_date = line.eur_date
    and line.eur_m_reason is null
{
  key batch.version,
  key line.company_code,
  key line.document_key,
  key line.line_key,
  key line.account_line,
  key 'M' as rate_type : String(4),
      line.category,
      line.cost_center,
      line.wbs_element,
      line.gl_account,
      line.anln1,
      line.anln2,
      line.aufnr,
      line.nplnr,
      line.prctr,
      line.kokrs,
      line.kblnr,
      line.kblpos,
      line.projn,
      line.kstrg,
      line.fipos,
      line.fistl,
      line.geber,
      line.grant_nbr,
      line.fkber,
      line.lstar,
      line.vbeln,
      line.vbelp,
      line.prznr,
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
  where line.basis = 'LOCAL'
  union all
  select from core.AllocationLines as line
  inner join Versions as batch on batch.load_id = line.load_id and batch.measure = 'allocation' and batch.status = 'checked'
  inner join Loads as load on load.load_id = line.load_id
  left join core.EurRatesUsed as used on used.load_id = line.load_id and used.measure = 'allocation'
    and used.rate_type = 'P' and used.currency = line.eur_original_currency and used.rate_date = line.eur_date
    and line.eur_p_reason is null
{
  key batch.version,
  key line.company_code,
  key line.document_key,
  key line.line_key,
  key line.account_line,
  key 'P' as rate_type : String(4),
      line.category,
      line.cost_center,
      line.wbs_element,
      line.gl_account,
      line.anln1,
      line.anln2,
      line.aufnr,
      line.nplnr,
      line.prctr,
      line.kokrs,
      line.kblnr,
      line.kblpos,
      line.projn,
      line.kstrg,
      line.fipos,
      line.fistl,
      line.geber,
      line.grant_nbr,
      line.fkber,
      line.lstar,
      line.vbeln,
      line.vbelp,
      line.prznr,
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
}
  where line.basis = 'LOCAL';
