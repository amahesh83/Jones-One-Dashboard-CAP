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
