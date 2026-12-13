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
