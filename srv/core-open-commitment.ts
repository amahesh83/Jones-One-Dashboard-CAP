import cds from '@sap/cds';
import { calculateOpenCommitment, type OpenCommitmentOptions, type OpenCommitmentRow } from './measures/openCommitment.ts';

export async function buildOpenCommitment(
  db: any, load_id: string, rows: OpenCommitmentRow[], options: OpenCommitmentOptions,
): Promise<void> {
  const { SELECT, INSERT } = (cds as any).ql;
  const [load] = await db.run(SELECT.from('jod.raw.Loads').where({ load_id }));
  if (!load) throw new Error('Unknown load');
  if (load.source !== 'synthetic') throw new Error('Open Commitment currently accepts a synthetic canonical ledger only');
  if (options.date_from !== undefined || options.date_to !== undefined) {
    throw new Error('Open Commitment publication requires a full-period canonical ledger');
  }
  const [companies, currencies] = await Promise.all([
    db.run(SELECT.from('jod.raw.T001').where({ load_id, MANDT: load.client })),
    db.run(SELECT.from('jod.raw.TCURX').where({ load_id })),
  ]);
  const localCurrencies = new Map(companies.map((row: any) => [row.BUKRS, row.WAERS]));
  const currencyPlaces = new Map(currencies.map((row: any) => [row.CURRKEY, row.CURRDEC]));
  const usedCurrencies = new Set(rows.flatMap((row) => [row.currency_document, row.currency_local]));
  for (const row of rows) {
    const actualLocal = localCurrencies.get(row.company_code);
    if (!actualLocal || actualLocal !== row.currency_local || options.company_currencies[row.company_code] !== actualLocal) {
      throw new Error('Open Commitment canonical company currency does not match this load');
    }
  }
  const effectiveDecimals: Record<string, number> = {};
  for (const currency of usedCurrencies) {
    const raw = currencyPlaces.get(currency);
    const validRaw = raw === undefined || typeof raw === 'number' || (typeof raw === 'string' && /^\d+$/.test(raw));
    const actual = raw === undefined ? 2 : validRaw ? Number(raw) : Number.NaN;
    if (!Number.isInteger(actual) || actual < 0 || actual > 6 || options.currency_decimals[currency] !== actual) {
      throw new Error('Open Commitment currency precision does not match this load');
    }
    effectiveDecimals[currency] = actual;
  }

  // This adapter accepts canonical ledger v2 rows as-is. SAP source mapping is a separate step;
  // the measure validates the full ledger and independent net/progress controls before filtering.
  const groups = calculateOpenCommitment(rows, { ...options, currency_decimals: effectiveDecimals });
  const entries = groups.map((group) => ({ load_id, basis: group.basis, company_code: group.company_code,
    currency: group.currency, category: group.category, open_commitment: group.total, line_count: group.row_keys.length }));
  await db.tx(async (tx: any) => {
    if (entries.length) await tx.run(INSERT.into('jod.core.OpenCommitmentGroups').entries(entries));
  });
}
