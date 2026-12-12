import cds from '@sap/cds';
import { recordQuery } from './audit.ts';
import { exportRows } from './export.ts';
import { chosenCompanies, refuse } from './scope.ts';
import { scopeReads } from './scoped-service.ts';
import { calculateSupplierClasses } from './measures/supplier-classes.ts';
import { checkDates, checkVersion, liveVersion, summarise } from './summary.ts';

const MAX_SUPPLIER_ROWS = 100_000;

async function supplierSpend(db: any, user: any, data: Record<string, unknown>) {
  const { SELECT } = (cds as any).ql;
  const { companies: choice, date_from, date_to, expected_version } = data;
  checkDates(date_from as string | undefined, date_to as string | undefined);
  if (!Number.isInteger(expected_version) || Number(expected_version) < 1) {
    refuse(400, 'expected_version is required: the version shown on screen');
  }
  const companies = await chosenCompanies(db, user.id, choice);
  const live = await liveVersion(db, companies);
  checkVersion(live, expected_version);
  const where: Record<string, unknown> = {
    load_id: live.load_id,
    company_code: { in: live.published },
  };
  if (date_from) where.posting_date = { between: date_from, and: date_to };
  const rows = await db.run(SELECT.from('jod.core.InvoiceLines').where(where)
    .columns('company_code', 'document_key', 'line_key', 'posting_date', 'net_document', 'currency_document',
      'net_local', 'currency_local', 'supplier_key')
    .limit(MAX_SUPPLIER_ROWS + 1));
  if (rows.length > MAX_SUPPLIER_ROWS) refuse(422, 'Narrow the filter: more than 100,000 Invoiced rows', 'TooManyRows');
  const inputs = rows.flatMap((row: any) => [
    { basis: 'DOCUMENT' as const, company_code: row.company_code, currency: row.currency_document,
      supplier_key: row.supplier_key ?? null, amount: String(row.net_document), row_key: `${row.document_key}/${row.line_key}` },
    { basis: 'LOCAL' as const, company_code: row.company_code, currency: row.currency_local,
      supplier_key: row.supplier_key ?? null, amount: String(row.net_local), row_key: `${row.document_key}/${row.line_key}` },
  ]);
  const groups = calculateSupplierClasses(inputs).groups.map(({ basis, company_code, currency, invoiced, buckets }) => ({
    basis, company_code, currency, invoiced,
    buckets: buckets.map(({ bucket, amount }) => ({ bucket, amount })),
  }));
  await recordQuery(db, user.id, 'InvoicedService.supplierSpend', JSON.stringify(data));
  return { version: live.version, not_published: live.missing, groups };
}

export default class InvoicedService extends (cds as any).ApplicationService {
  init(): Promise<void> {
    scopeReads(this, 'invoiced', 'Lines');
    (this as any).on('summary', async (req: any) => {
      const db = (cds as any).db;
      const companies = await chosenCompanies(db, req.user.id, req.data.companies);
      const answer = await summarise(db, companies, req.data.date_from, req.data.date_to);
      await recordQuery(db, req.user.id, 'InvoicedService.summary', JSON.stringify(req.data));
      return answer;
    });
    (this as any).on('supplierSpend', async (req: any) =>
      supplierSpend((cds as any).db, req.user, req.data));
    (this as any).on('exportLines', (req: any) => exportRows((cds as any).db, req.user, req.data, 'InvoicedService.Lines', this as any));
    return super.init();
  }
}
