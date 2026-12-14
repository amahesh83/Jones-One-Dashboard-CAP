using { jod.core } from './core-po-counts';
using { jod.mart.Versions } from './mart';
using { jod.raw.Loads, jod.raw.T001, jod.raw.LFA1 } from './raw';

namespace jod.mart;

@jod.measure: 'po-counts'
view PoCountGroups as select from core.PoCountGroups as counts
  inner join core.PoCountCoverage as coverage on coverage.load_id = counts.load_id and coverage.company_code = counts.company_code
  inner join Versions as batch on batch.load_id = counts.load_id and batch.measure = 'po-counts' and batch.status = 'checked'
  inner join Loads as load on load.load_id = counts.load_id
  inner join T001 as company on company.load_id = counts.load_id and company.MANDT = load.client and company.BUKRS = counts.company_code
{
  key batch.version,
  key counts.company_code,
      company.BUTXT as company_name,
      coverage.date_from,
      coverage.date_to,
      counts.po_headers,
      counts.po_lines
};

@jod.measure: 'po-counts'
view VendorPoCountGroups as select from core.VendorPoCountGroups as counts
  inner join core.PoCountCoverage as coverage on coverage.load_id = counts.load_id and coverage.company_code = counts.company_code
  inner join Versions as batch on batch.load_id = counts.load_id and batch.measure = 'po-counts' and batch.status = 'checked'
  inner join Loads as load on load.load_id = counts.load_id
  inner join T001 as company on company.load_id = counts.load_id and company.MANDT = load.client and company.BUKRS = counts.company_code
  left join LFA1 as supplier on supplier.load_id = counts.load_id and supplier.MANDT = load.client and supplier.LIFNR = counts.vendor_code
{
  key batch.version,
  key counts.company_code,
  key counts.vendor_code,
  key counts.currency,
      company.BUTXT as company_name,
      supplier.NAME1 as vendor_name,
      coverage.date_from,
      coverage.date_to,
      counts.po_count
};
