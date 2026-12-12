using { jod.core } from './core-committed';
using { jod.mart.Versions } from './mart';
using { jod.raw.Loads, jod.raw.T001 } from './raw';

namespace jod.mart;

@jod.measure: 'committed'
view CommittedLines as select from core.CommittedLines as line
  inner join Versions as batch on batch.load_id = line.load_id and batch.measure = 'committed' and batch.status = 'checked'
  inner join Loads as load on load.load_id = line.load_id
  inner join T001 as company on company.load_id = line.load_id and company.MANDT = load.client and company.BUKRS = line.company_code
{
  key batch.version,
  key line.company_code,
  key line.document_key,
  key line.line_key,
  key line.category,
      line.document_date,
      company.BUTXT as company_name,
      line.amount_document,
      line.currency_document,
      line.amount_local,
      line.currency_local
};
