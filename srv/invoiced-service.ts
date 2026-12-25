import cds from '@sap/cds';
import { recordQuery } from './audit.ts';
import { currencyTotals } from './currency-totals.ts';
import { eurAsked } from './eur-read.ts';
import { exportRows } from './export.ts';
import { headlineTotals } from './invoiced.ts';
import { invoicedEurSummary, invoicedEurSupplierSpend } from './invoiced-eur.ts';
import { chosenCompanies, refuse } from './scope.ts';
import { scopeReads } from './scoped-service.ts';
import { calculateSupplierClasses } from './measures/supplier-classes.ts';
import { checkDates, checkVersion, liveVersion, money, summarise } from './summary.ts';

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
  if (eurAsked(data.currency_view)) {
    const answer = await invoicedEurSupplierSpend(db, live, where, data.expected_rate_type);
    await recordQuery(db, user.id, 'InvoicedService.supplierSpend', JSON.stringify(data));
    return answer;
  }
  // Added up in the database, one row per company, currency and supplier: memory follows the number of suppliers,
  // not of invoice lines, so no scope is too large to answer (AUD-05).
  const inputs = [];
  for (const [basis, currency, amount] of [
    ['DOCUMENT', 'currency_document', 'net_document'],
    ['LOCAL', 'currency_local', 'net_local'],
  ] as const) {
    const sums = await db.run(SELECT.from('jod.core.InvoiceLines').where(where)
      .columns('company_code', 'supplier_key', { ref: [currency], as: 'currency' },
        { func: 'sum', args: [{ ref: [amount] }], as: 'amount', cast: money })
      .groupBy('company_code', 'supplier_key', currency));
    for (const sum of sums) {
      const supplier_key = sum.supplier_key ?? null;
      inputs.push({ basis, company_code: sum.company_code, currency: sum.currency, supplier_key,
        amount: String(sum.amount), row_key: JSON.stringify(supplier_key) });
    }
  }
  const groups = calculateSupplierClasses(inputs).groups.map(({ basis, company_code, currency, invoiced, buckets }) => ({
    basis, company_code, currency, invoiced,
    buckets: buckets.map(({ bucket, amount }) => ({ bucket, amount })),
  }));
  await recordQuery(db, user.id, 'InvoicedService.supplierSpend', JSON.stringify(data));
  return { version: live.version, not_published: live.missing, no_activity: live.noActivity, groups };
}

// The summary with one sum for each basis and currency over the chosen companies, counted as the headline counts.
async function summariseByCurrency(db: any, companies: string[], data: any) {
  const summary = await summarise(db, companies, data.date_from, data.date_to);
  return { ...summary, currency_totals: currencyTotals(headlineTotals(summary.totals as any).totals) };
}

export default class InvoicedService extends (cds as any).ApplicationService {
  init(): Promise<void> {
    scopeReads(this, 'invoiced', 'Lines');
    (this as any).on('summary', async (req: any) => {
      const db = (cds as any).db;
      const companies = await chosenCompanies(db, req.user.id, req.data.companies);
      const answer = eurAsked(req.data.currency_view) ? await invoicedEurSummary(db, companies, req.data)
        : await summariseByCurrency(db, companies, req.data);
      await recordQuery(db, req.user.id, 'InvoicedService.summary', JSON.stringify(req.data));
      return answer;
    });
    (this as any).on('supplierSpend', async (req: any) =>
      supplierSpend((cds as any).db, req.user, req.data));
    (this as any).on('exportLines', (req: any) => exportRows((cds as any).db, req.user, req.data,
      'InvoicedService.Lines', this as any));
    (this as any).on('exportLinesEur', (req: any) => exportRows((cds as any).db, req.user, req.data,
      'InvoicedService.LinesEur', this as any));
    return super.init();
  }
}
