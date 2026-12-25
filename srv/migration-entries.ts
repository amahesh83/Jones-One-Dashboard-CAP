// Old items taken over from the former system are booked in SAP as document type ZZ. They are part of Invoiced (the
// owner's decision of 24 December 2026), so that it agrees with SAP's plain total, and Invoiced says how many lines and
// how much they are, for each company.
import cds from '@sap/cds';
import type { RateType } from './group-currency.ts';
import { asText, eurCell } from './eur-figures.ts';
import { COLUMN } from './eur.ts';
import { formatAmount } from './invoiced.ts';
import { MIGRATION_DOCUMENT_TYPES } from './migration-types.ts';
import { money } from './summary.ts';

// The migration lines of the chosen stored lines that are in the totals (lines of unknown origin are in none).
const migrated = (lines: object) => ({
  ...lines, document_type: { in: MIGRATION_DOCUMENT_TYPES }, origin: { in: ['PO', 'NON_PO'] },
});
const counted = { func: 'count', args: [{ val: 1 }], as: 'lines' };

/** In company and document currency. `lines` chooses the stored lines: load, companies and posting dates. */
export async function migrationEntries(db: any, lines: object, decimals: Record<string, number>) {
  const { SELECT } = (cds as any).ql;
  const entries = [];
  for (const [basis, currency, amount] of [
    ['DOCUMENT', 'currency_document', 'net_document'],
    ['LOCAL', 'currency_local', 'net_local'],
  ]) {
    const found = await db.run(SELECT.from('jod.core.InvoiceLines').where(migrated(lines))
      .columns('company_code', { ref: [currency], as: 'currency' },
        { func: 'sum', args: [{ ref: [amount] }], as: 'total', cast: money }, counted)
      .groupBy('company_code', currency)
      .orderBy('company_code', currency));
    entries.push(...found.map((row: any) => ({
      company_code: row.company_code, basis, currency: row.currency, lines: Number(row.lines),
      total: formatAmount(String(row.total), row.currency, decimals),
    })));
  }
  return entries;
}

/** In group currency EUR at `rate_type`. A company whose migration lines have no rate has no amount. */
export async function migrationEntriesEur(db: any, lines: object, rate_type: RateType) {
  const { SELECT } = (cds as any).ql;
  const column = COLUMN[rate_type];
  const found = await db.run(SELECT.from('jod.core.InvoiceLines').where(migrated(lines))
    .columns('company_code', { func: 'sum', args: [{ ref: [column] }], as: 'total', cast: money }, counted,
      { func: 'count', args: [{ ref: [column] }], as: 'converted' })
    .groupBy('company_code')
    .orderBy('company_code'));
  return found.map((row: any) => {
    const { total, lines_without_rate } = eurCell([{ company_code: row.company_code, total: asText(row.total),
      lines: Number(row.lines), converted: Number(row.converted) }]);
    return { company_code: row.company_code, basis: 'EUR', currency: 'EUR', lines: Number(row.lines), total,
      lines_without_rate };
  });
}
