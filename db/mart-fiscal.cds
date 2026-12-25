using { jod.core } from './core-fiscal';
using { jod.mart.Versions } from './mart';

namespace jod.mart;

@jod.measure: 'fiscal-periods'
view FiscalPeriodTotals as select from core.FiscalPeriodTotals as line
  inner join Versions as batch on batch.load_id = line.load_id and batch.measure = 'fiscal-periods' and batch.status = 'checked'
{
  key batch.version,
  key line.company_code,
  key line.fiscal_year,
  key line.fiscal_period,
  key line.basis,
  key line.currency,
  key line.origin,
      line.total,
      line.lines
};

// A reader is held to the administrator's rate type (srv/scoped-service.ts, srv/export.ts).
@jod.measure: 'fiscal-periods'
view FiscalPeriodTotalsEur as select from core.FiscalPeriodTotalsEur as line
  inner join Versions as batch on batch.load_id = line.load_id and batch.measure = 'fiscal-periods' and batch.status = 'checked'
{
  key batch.version,
  key line.company_code,
  key line.fiscal_year,
  key line.fiscal_period,
  key line.rate_type,
  key line.origin,
      line.amount as amount_eur,
      'EUR' as currency : String(3),
      line.lines,
      line.lines_without_rate
};
