using { jod.core } from './core-timing';
using { jod.mart.Versions } from './mart';
using { jod.raw.Loads, jod.raw.T001 } from './raw';

namespace jod.mart;

@jod.measure: 'invoice-timing'
view TimingCoverage as select from core.TimingCoverage as coverage
  inner join Versions as batch on batch.load_id = coverage.load_id and batch.measure = 'invoice-timing' and batch.status = 'checked'
  inner join Loads as load on load.load_id = coverage.load_id
  inner join T001 as company on company.load_id = coverage.load_id and company.MANDT = load.client and company.BUKRS = coverage.company_code
{
  key batch.version,
  key coverage.company_code,
      company.BUTXT as company_name,
      load.loaded_at,
      coverage.source_invoice_count,
      coverage.pair_rows,
      coverage.ambiguous_invoices
};

@jod.measure: 'invoice-timing'
view TimingGroups as select from core.TimingGroups as timing
  inner join Versions as batch on batch.load_id = timing.load_id and batch.measure = 'invoice-timing' and batch.status = 'checked'
  inner join Loads as load on load.load_id = timing.load_id
  inner join T001 as company on company.load_id = timing.load_id and company.MANDT = load.client and company.BUKRS = timing.company_code
{
  key batch.version,
  key timing.company_code,
      company.BUTXT as company_name,
      timing.metric_revision,
      timing.definition,
      timing.status,
      timing.measured,
      timing.unknown,
      timing.ambiguous_invoices,
      timing.median_days,
      timing.exception_count,
      timing.earliest_exception_days,
      timing.latest_exception_days
};
