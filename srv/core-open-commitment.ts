import cds from '@sap/cds';
import { calculateOpenCommitment, type OpenCommitmentOptions, type OpenCommitmentRow } from './measures/openCommitment.ts';

export async function buildOpenCommitment(
  db: any, load_id: string, rows: OpenCommitmentRow[], options: OpenCommitmentOptions,
): Promise<void> {
  const { SELECT, INSERT } = (cds as any).ql;
  const [load] = await db.run(SELECT.from('jod.raw.Loads').where({ load_id }));
  if (!load) throw new Error('Unknown load');
  if (load.source !== 'synthetic') throw new Error('Open Commitment currently accepts a synthetic canonical ledger only');

  // This adapter accepts canonical ledger v2 rows as-is. SAP source mapping is a separate step;
  // the measure validates the full ledger and independent net/progress controls before filtering.
  const groups = calculateOpenCommitment(rows, options);
  const entries = groups.map((group) => ({ load_id, basis: group.basis, company_code: group.company_code,
    currency: group.currency, category: group.category, open_commitment: group.total, line_count: group.row_keys.length }));
  await db.tx(async (tx: any) => {
    if (entries.length) await tx.run(INSERT.into('jod.core.OpenCommitmentGroups').entries(entries));
  });
}
