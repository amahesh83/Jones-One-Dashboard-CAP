import cds from '@sap/cds';
import { calculateLifecycle, type LifecycleResult, type PaymentStatusOptions, type PaymentStatusRow } from './measures/lifecycle.ts';
import type { OpenCommitmentOptions, OpenCommitmentRow } from './measures/openCommitment.ts';
import type { InvoiceOptions, InvoiceRow } from './invoiced.ts';

export async function buildLifecycle(
  db: any, load_id: string, poRows: OpenCommitmentRow[], poOptions: OpenCommitmentOptions,
  invoiceRows: InvoiceRow[], invoiceOptions: InvoiceOptions,
  paymentRows: PaymentStatusRow[], paymentOptions: PaymentStatusOptions,
): Promise<LifecycleResult> {
  const { SELECT, INSERT } = (cds as any).ql;
  const [load] = await db.run(SELECT.from('jod.raw.Loads').where({ load_id }));
  if (!load) throw new Error('Unknown load');
  if (load.source !== 'synthetic') throw new Error('Lifecycle currently accepts synthetic canonical ledgers only');
  if ([poOptions.date_from, poOptions.date_to, invoiceOptions.date_from, invoiceOptions.date_to].some((value) => value !== undefined)) {
    throw new Error('Lifecycle publication requires full-period canonical ledgers');
  }

  const [companies, currencies] = await Promise.all([
    db.run(SELECT.from('jod.raw.T001').where({ load_id, source: load.source, MANDT: load.client })),
    db.run(SELECT.from('jod.raw.TCURX').where({ load_id, source: load.source })),
  ]);
  const localCurrencies = new Map(companies.map((row: any) => [row.BUKRS, row.WAERS]));
  const placesByCurrency = new Map(currencies.map((row: any) => [row.CURRKEY, row.CURRDEC]));
  const requiredPrecision = new Map<string, number>();
  const checkPrecision = (currency: string, options: Record<string, number>): void => {
    const declared = options[currency] ?? 2;
    const raw = placesByCurrency.get(currency);
    const validRaw = raw === undefined || typeof raw === 'number' || (typeof raw === 'string' && /^\d+$/.test(raw));
    const actual = raw === undefined ? 2 : validRaw ? Number(raw) : Number.NaN;
    if (!Number.isInteger(actual) || actual < 0 || actual > 6 || declared !== actual ||
      requiredPrecision.has(currency) && requiredPrecision.get(currency) !== actual) {
      throw new Error('Lifecycle currency precision does not match this load');
    }
    requiredPrecision.set(currency, actual);
  };
  const checkCompany = (company: string, local: string, declared: Record<string, string>): void => {
    const master = localCurrencies.get(company);
    if (!master || master !== local || declared[company] !== master) {
      throw new Error('Lifecycle canonical company currency does not match this load');
    }
  };
  for (const row of poRows) {
    checkCompany(row.company_code, row.currency_local, poOptions.company_currencies);
    for (const currency of [row.currency_document, row.currency_local]) checkPrecision(currency, poOptions.currency_decimals);
  }
  for (const row of invoiceRows) {
    checkCompany(row.company_code, row.currency_local, invoiceOptions.company_currencies);
    for (const currency of [row.currency_document, row.currency_local]) checkPrecision(currency, invoiceOptions.currency_decimals);
  }
  for (const row of paymentRows) {
    checkCompany(row.company_code, row.currency_local, paymentOptions.company_currencies);
    for (const currency of [row.currency_document, row.currency_local]) checkPrecision(currency, paymentOptions.currency_decimals);
  }

  const result = calculateLifecycle(poRows, poOptions, invoiceRows, invoiceOptions, paymentRows, paymentOptions);
  const statuses = [
    ...result.po_line_statuses.map((group) => ({ load_id, group_kind: 'PO_LINE', company_code: group.company_code,
      category: group.category, dimension: group.dimension, status: group.status, currency: group.currency,
      line_count: group.line_count, document_net: group.document_net })),
    ...result.payment_statuses.map((group) => ({ load_id, group_kind: 'PAYMENT', company_code: group.company_code,
      category: group.origin, dimension: 'PAYMENT', status: group.status, currency: group.currency,
      line_count: group.invoice_count, document_net: group.document_net })),
  ];
  await db.tx(async (tx: any) => {
    if (statuses.length) await tx.run(INSERT.into('jod.core.LifecycleStatusGroups').entries(statuses));
    if (result.down_payments.length) await tx.run(INSERT.into('jod.core.LifecycleDownPayments').entries(
      result.down_payments.map((group) => ({ load_id, ...group }))));
  });
  return result;
}
