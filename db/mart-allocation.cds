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
