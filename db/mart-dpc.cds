using { jod.core } from './core-dpc';
using { jod.mart.Versions } from './mart';
using { jod.raw.Loads, jod.raw.T001, jod.raw.LFA1 } from './raw';

namespace jod.mart;

@jod.measure: 'down-payment-chains'
view DpcCoverage as select from core.DpcCoverage as coverage
  inner join Versions as batch on batch.load_id = coverage.load_id and batch.measure = 'down-payment-chains' and batch.status = 'checked'
  inner join Loads as load on load.load_id = coverage.load_id
  inner join T001 as company on company.load_id = coverage.load_id and company.MANDT = load.client and company.BUKRS = coverage.company_code
{
  key batch.version,
  key coverage.company_code,
      company.BUTXT as company_name,
      coverage.period_from,
      coverage.period_through,
      coverage.running_from,
      coverage.running_through,
      coverage.chain_rows,
      coverage.document_rows,
      coverage.segment_rows
};

@jod.measure: 'down-payment-chains'
view DpcGroups as select from core.DpcGroups as group
  inner join Versions as batch on batch.load_id = group.load_id and batch.measure = 'down-payment-chains' and batch.status = 'checked'
  inner join Loads as load on load.load_id = group.load_id
  inner join T001 as company on company.load_id = group.load_id and company.MANDT = load.client and company.BUKRS = group.company_code
{
  key batch.version,
  key group.company_code,
  key group.currency,
      company.BUTXT as company_name,
      group.certified_period,
      group.certified_running_total,
      group.awaiting_release,
      group.released,
      group.payable,
      group.retention_held,
      group.paid,
      group.still_to_pay,
      group.reconciliation_verdict,
      group.awaiting_ledger,
      group.awaiting_control,
      group.awaiting_difference,
      group.awaiting_verdict,
      group.awaiting_adjustment,
      group.awaiting_adjusted_control,
      group.awaiting_adjusted_difference,
      group.awaiting_adjusted_verdict,
      group.retention_ledger,
      group.retention_control,
      group.retention_difference,
      group.retention_verdict,
      group.retention_adjustment,
      group.retention_adjusted_control,
      group.retention_adjusted_difference,
      group.retention_adjusted_verdict,
      cast(case
        when (select count(*) from core.DpcGroupKeys as gk
          where gk.load_id = group.load_id and gk.company_code = group.company_code and gk.currency = group.currency) = 0 then '[]'
        when (select sum(length(gk.row_key)) + 3 * count(*) from core.DpcGroupKeys as gk
          where gk.load_id = group.load_id and gk.company_code = group.company_code and gk.currency = group.currency) <= 4999
          then '["' || (select string_agg(gk.row_key, '","' order by gk.row_key) from core.DpcGroupKeys as gk
            where gk.load_id = group.load_id and gk.company_code = group.company_code and gk.currency = group.currency) || '"]'
        else null
      end as String(5000)) as contributing_row_keys
};

@jod.measure: 'down-payment-chains'
view DpcGroupKeys as select from core.DpcGroupKeys as k
  inner join Versions as batch on batch.load_id = k.load_id and batch.measure = 'down-payment-chains' and batch.status = 'checked'
{
  key batch.version,
  key k.company_code,
  key k.currency,
  key k.row_key
};

@jod.measure: 'down-payment-chains'
view DpcChains as select from core.DpcChains as chain
  inner join Versions as batch on batch.load_id = chain.load_id and batch.measure = 'down-payment-chains' and batch.status = 'checked'
  inner join Loads as load on load.load_id = chain.load_id
  inner join T001 as company on company.load_id = chain.load_id and company.MANDT = load.client and company.BUKRS = chain.company_code
  left join LFA1 as supplier on supplier.load_id = chain.load_id and supplier.MANDT = load.client and supplier.LIFNR = chain.vendor_code
{
  key batch.version,
  key chain.company_code,
  key chain.currency,
  key chain.chain_id,
      company.BUTXT as company_name,
      chain.purchase_order,
      chain.purchase_order_item,
      chain.vendor_code,
      supplier.NAME1 as vendor_name,
      chain.flags,
      chain.certified_period,
      chain.certified_running_total,
      chain.awaiting_release,
      chain.released,
      chain.payable,
      chain.retention_held,
      chain.paid,
      chain.still_to_pay,
      cast(case
        when (select count(*) from core.DpcChainKeys as ck
          where ck.load_id = chain.load_id and ck.company_code = chain.company_code and ck.currency = chain.currency
            and ck.chain_id = chain.chain_id) = 0 then '[]'
        when (select sum(length(ck.row_key)) + 3 * count(*) from core.DpcChainKeys as ck
          where ck.load_id = chain.load_id and ck.company_code = chain.company_code and ck.currency = chain.currency
            and ck.chain_id = chain.chain_id) <= 4999
          then '["' || (select string_agg(ck.row_key, '","' order by ck.row_key) from core.DpcChainKeys as ck
            where ck.load_id = chain.load_id and ck.company_code = chain.company_code and ck.currency = chain.currency
              and ck.chain_id = chain.chain_id) || '"]'
        else null
      end as String(5000)) as contributing_row_keys
};

@jod.measure: 'down-payment-chains'
view DpcChainKeys as select from core.DpcChainKeys as k
  inner join Versions as batch on batch.load_id = k.load_id and batch.measure = 'down-payment-chains' and batch.status = 'checked'
{
  key batch.version,
  key k.company_code,
  key k.currency,
  key k.chain_id,
  key k.row_key
};

// Group currency EUR (decision 37). A reader is held to the administrator's rate type (srv/scoped-service.ts,
// srv/export.ts).
@jod.measure: 'down-payment-chains'
view DpcGroupsEur as select from core.DpcGroupsEur as eur
  inner join Versions as batch on batch.load_id = eur.load_id and batch.measure = 'down-payment-chains' and batch.status = 'checked'
  inner join Loads as load on load.load_id = eur.load_id
  inner join T001 as company on company.load_id = eur.load_id and company.MANDT = load.client and company.BUKRS = eur.company_code
{
  key batch.version,
  key eur.company_code,
  key eur.rate_type,
      company.BUTXT as company_name,
      eur.certified_period,
      eur.certified_running_total,
      eur.awaiting_release,
      eur.released,
      eur.payable,
      eur.retention_held,
      eur.paid,
      eur.still_to_pay,
      'EUR' as currency : String(3),
      eur.line_count,
      eur.lines_without_rate,
      case when eur.lines_without_rate = 0 then 'ready' when eur.certified_period is null then 'none'
        else 'incomplete' end as eur_status : String(12)
};

// The chains in EUR, with the rate used. `amount_eur` is the certified amount of the period.
@jod.measure: 'down-payment-chains'
view DpcChainsEur as
  select from core.DpcChains as line
  inner join Versions as batch on batch.load_id = line.load_id and batch.measure = 'down-payment-chains' and batch.status = 'checked'
  inner join Loads as load on load.load_id = line.load_id
  inner join T001 as company on company.load_id = line.load_id and company.MANDT = load.client and company.BUKRS = line.company_code
  left join LFA1 as supplier on supplier.load_id = line.load_id and supplier.MANDT = load.client and supplier.LIFNR = line.vendor_code
  left join core.DpcChainsEur as eur on eur.load_id = line.load_id and eur.company_code = line.company_code
    and eur.currency = line.currency and eur.chain_id = line.chain_id and eur.rate_type = 'EURX'
  left join core.EurRatesUsed as used on used.load_id = line.load_id and used.measure = 'down-payment-chains'
    and used.rate_type = 'EURX' and used.currency = line.eur_original_currency and used.rate_date = line.eur_date
    and eur.missing_reason is null
{
  key batch.version,
  key line.company_code,
  key line.chain_id,
  key line.currency as original_currency,
  key 'EURX' as rate_type : String(4),
      company.BUTXT as company_name,
      line.purchase_order,
      line.purchase_order_item,
      line.vendor_code,
      supplier.NAME1 as vendor_name,
      line.flags,
      eur.certified_period,
      eur.certified_running_total,
      eur.awaiting_release,
      eur.released,
      eur.payable,
      eur.retention_held,
      eur.paid,
      eur.still_to_pay,
      eur.certified_period as amount_eur,
      'EUR' as currency : String(3),
      line.certified_period as original_amount,
      case when eur.certified_period is null then 'missing_rate' when eur.missing_reason = 'no_rate_needed'
        then 'no_rate_needed' else 'converted' end as eur_status : String(14),
      case when eur.certified_period is null then eur.missing_reason end as missing_reason : String(20),
      line.eur_date,
      'period_end' as eur_date_source : String(12),
      used.rate,
      used.valid_from as rate_valid_from,
      used.used_type as rate_type_used,
      used.direction as rate_direction,
      used.factor_from as rate_factor_from,
      used.factor_to as rate_factor_to
}
  union all
  select from core.DpcChains as line
  inner join Versions as batch on batch.load_id = line.load_id and batch.measure = 'down-payment-chains' and batch.status = 'checked'
  inner join Loads as load on load.load_id = line.load_id
  inner join T001 as company on company.load_id = line.load_id and company.MANDT = load.client and company.BUKRS = line.company_code
  left join LFA1 as supplier on supplier.load_id = line.load_id and supplier.MANDT = load.client and supplier.LIFNR = line.vendor_code
  left join core.DpcChainsEur as eur on eur.load_id = line.load_id and eur.company_code = line.company_code
    and eur.currency = line.currency and eur.chain_id = line.chain_id and eur.rate_type = 'M'
  left join core.EurRatesUsed as used on used.load_id = line.load_id and used.measure = 'down-payment-chains'
    and used.rate_type = 'M' and used.currency = line.eur_original_currency and used.rate_date = line.eur_date
    and eur.missing_reason is null
{
  key batch.version,
  key line.company_code,
  key line.chain_id,
  key line.currency as original_currency,
  key 'M' as rate_type : String(4),
      company.BUTXT as company_name,
      line.purchase_order,
      line.purchase_order_item,
      line.vendor_code,
      supplier.NAME1 as vendor_name,
      line.flags,
      eur.certified_period,
      eur.certified_running_total,
      eur.awaiting_release,
      eur.released,
      eur.payable,
      eur.retention_held,
      eur.paid,
      eur.still_to_pay,
      eur.certified_period as amount_eur,
      'EUR' as currency : String(3),
      line.certified_period as original_amount,
      case when eur.certified_period is null then 'missing_rate' when eur.missing_reason = 'no_rate_needed'
        then 'no_rate_needed' else 'converted' end as eur_status : String(14),
      case when eur.certified_period is null then eur.missing_reason end as missing_reason : String(20),
      line.eur_date,
      'period_end' as eur_date_source : String(12),
      used.rate,
      used.valid_from as rate_valid_from,
      used.used_type as rate_type_used,
      used.direction as rate_direction,
      used.factor_from as rate_factor_from,
      used.factor_to as rate_factor_to
}
  union all
  select from core.DpcChains as line
  inner join Versions as batch on batch.load_id = line.load_id and batch.measure = 'down-payment-chains' and batch.status = 'checked'
  inner join Loads as load on load.load_id = line.load_id
  inner join T001 as company on company.load_id = line.load_id and company.MANDT = load.client and company.BUKRS = line.company_code
  left join LFA1 as supplier on supplier.load_id = line.load_id and supplier.MANDT = load.client and supplier.LIFNR = line.vendor_code
  left join core.DpcChainsEur as eur on eur.load_id = line.load_id and eur.company_code = line.company_code
    and eur.currency = line.currency and eur.chain_id = line.chain_id and eur.rate_type = 'P'
  left join core.EurRatesUsed as used on used.load_id = line.load_id and used.measure = 'down-payment-chains'
    and used.rate_type = 'P' and used.currency = line.eur_original_currency and used.rate_date = line.eur_date
    and eur.missing_reason is null
{
  key batch.version,
  key line.company_code,
  key line.chain_id,
  key line.currency as original_currency,
  key 'P' as rate_type : String(4),
      company.BUTXT as company_name,
      line.purchase_order,
      line.purchase_order_item,
      line.vendor_code,
      supplier.NAME1 as vendor_name,
      line.flags,
      eur.certified_period,
      eur.certified_running_total,
      eur.awaiting_release,
      eur.released,
      eur.payable,
      eur.retention_held,
      eur.paid,
      eur.still_to_pay,
      eur.certified_period as amount_eur,
      'EUR' as currency : String(3),
      line.certified_period as original_amount,
      case when eur.certified_period is null then 'missing_rate' when eur.missing_reason = 'no_rate_needed'
        then 'no_rate_needed' else 'converted' end as eur_status : String(14),
      case when eur.certified_period is null then eur.missing_reason end as missing_reason : String(20),
      line.eur_date,
      'period_end' as eur_date_source : String(12),
      used.rate,
      used.valid_from as rate_valid_from,
      used.used_type as rate_type_used,
      used.direction as rate_direction,
      used.factor_from as rate_factor_from,
      used.factor_to as rate_factor_to
};
