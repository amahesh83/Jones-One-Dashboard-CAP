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
      group.contributing_row_keys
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
      chain.contributing_row_keys
};
