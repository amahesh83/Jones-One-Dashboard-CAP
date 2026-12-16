// Building a measure again on a load that is already kept (a measure failed or was refused, the code was fixed, the data is fine).
// A load can be staged once per measure (jod.mart.Versions is unique on measure + load_id), so before a measure is built again
// what its earlier attempt left behind must go: the CORE rows of that load and the failed or never-live version. A version that is
// live, or was ever live, is never touched: that measure is left as it is and not built again.
import cds from '@sap/cds';

/** The CORE tables each measure fills for a load (all keyed by load_id). A test checks that every CORE table is listed once. */
export const CORE_TABLES: Record<string, string[]> = {
  'invoiced': ['InvoiceLines', 'InvoiceNotes'],
  'fiscal-periods': ['FiscalPeriodCalendar', 'FiscalPeriodTotals'],
  'committed': ['CommittedLines', 'CommittedCoverage'],
  'received': ['ReceivedEvents'],
  'open-commitment': ['OpenCommitmentGroups'],
  'commitment-ageing': ['CommitmentAgeingCoverage', 'CommitmentAgeingGroups', 'CommitmentAgeingLines'],
  'po-counts': ['PoCountCoverage', 'PoCountGroups', 'VendorPoCountGroups'],
  'allocation': ['AllocationCoverage', 'AllocationGroups', 'AllocationLines'],
  'lifecycle': ['LifecycleStatusGroups', 'LifecycleDownPayments'],
  'invoice-timing': ['TimingCoverage', 'TimingGroups'],
  'down-payment-chains': ['DpcCoverage', 'DpcGroups', 'DpcChains'],
  'paid': ['PaidLines'],
  'incomplete-origin': ['IncompleteOriginGroups', 'IncompleteOriginDetails', 'IncompleteOriginCoverage', 'IncompleteOriginScope'],
  'payables-ageing': ['PayablesAgeGroups', 'PayablesAgeCoverage'],
  'people': ['PeopleGroups', 'PeopleCoverage'],
};
/** Tables shared by several measures, whose rows carry the measure name (cleared by measure, not by table). */
export const SHARED_CORE_TABLES = ['LedgerNotes'];

export interface Cleared { cleared: boolean; reason: string }

/**
 * Removes what an earlier, unpublished attempt of `measure` left for `load_id`. Returns cleared false (and does nothing) when that
 * measure has a version on this load that is live or ever was: it stays as it is.
 */
export async function clearUnpublished(db: any, load_id: string, measure: string): Promise<Cleared> {
  const { SELECT, DELETE } = (cds as any).ql;
  if (!/^[0-9a-f-]{36}$/.test(load_id)) throw new Error('Not a load id');
  const tables = CORE_TABLES[measure];
  if (!tables) throw new Error(`Unknown measure: ${measure}`);
  return db.tx(async (tx: any) => {
    const [staged] = await tx.run(SELECT.from('jod.mart.Versions').where({ measure, load_id }));
    if (staged) {
      const [active] = await tx.run(SELECT.from('jod.mart.Active').where({ measure }));
      const [moved] = await tx.run(SELECT.from('jod.mart.ActiveHistory').columns('seq').where({ measure, version: staged.version }));
      if (active?.version === staged.version || active?.previous === staged.version || moved) {
        return { cleared: false, reason: `Version ${staged.version} on this load is live or was live` };
      }
      await tx.run(DELETE.from('jod.mart.ControlTotals').where({ measure, version: staged.version }));
      await tx.run(DELETE.from('jod.mart.Versions').where({ measure, version: staged.version }));
    }
    for (const table of tables) await tx.run(DELETE.from(`jod.core.${table}`).where({ load_id }));
    for (const table of SHARED_CORE_TABLES) await tx.run(DELETE.from(`jod.core.${table}`).where({ load_id, measure }));
    return { cleared: true, reason: staged ? `Removed ${staged.status} version ${staged.version}` : 'No earlier version' };
  });
}
