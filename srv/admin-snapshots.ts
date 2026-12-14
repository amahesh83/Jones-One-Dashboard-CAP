// The rules for snapshots and rollback (plan step 7.5, server part). The pointer move and its audit row are written
// in the caller's transaction, so they stand or fall together.
//
// This is the same one-step-back move as `rollbackMeasure` in publish.ts (live goes to `previous`, `previous` is
// emptied). It is written here, on the request's own transaction, because `rollbackMeasure` opens a transaction of
// its own and the audit row could not then be part of the same change. A test ties the two to the same result.
import cds from '@sap/cds';
import { recordAdminChange } from './audit.ts';
import { refuse } from './scope.ts';

const SHOWN = 20; // versions listed per measure: nightly loads add one a day for each measure
const NAME = /^[a-z][a-z0-9-]{0,19}$/;

export async function snapshotOverview(db: any) {
  const rows: any[] = await db.run((cds as any).ql.SELECT.from('jod.mart.Active').orderBy('measure'));
  return rows.map((row) => ({
    measure: row.measure, live_version: row.version, live_since: row.changed_at,
    previous_version: row.previous ?? null, can_roll_back: row.previous != null,
  }));
}

export async function snapshotVersions(db: any, measure: unknown) {
  const { SELECT } = (cds as any).ql;
  if (typeof measure !== 'string' || !NAME.test(measure)) return refuse(400, 'Name a measure, for example invoiced');
  const [active] = await db.run(SELECT.from('jod.mart.Active').where({ measure }));
  const versions: any[] = await db.run(SELECT.from('jod.mart.Versions').where({ measure }).orderBy('version desc').limit(SHOWN));
  const loads: any[] = await db.run(SELECT.from('jod.raw.Loads').columns('load_id', 'loaded_at'));
  const loadedAt = new Map<string, string>(loads.map((load) => [load.load_id, load.loaded_at]));
  return versions.map((v) => ({
    measure, version: v.version, status: v.status, problem: v.problem, staged_at: v.staged_at,
    loaded_at: loadedAt.get(v.load_id) ?? null,
    is_live: active?.version === v.version, is_previous: active?.previous != null && active.previous === v.version,
  }));
}

export async function rollback(db: any, actor: string, measure: unknown): Promise<void> {
  const { SELECT, UPDATE } = (cds as any).ql;
  if (typeof measure !== 'string' || !NAME.test(measure)) return refuse(400, 'Name a measure, for example invoiced');
  const [active] = await db.run(SELECT.from('jod.mart.Active').where({ measure }));
  if (!active) return refuse(404, 'This measure has no published version', 'NotPublished');
  if (active.previous == null) return refuse(409, 'There is no earlier version to go back to', 'NoPreviousVersion');
  // One row changes, and only if it still says what was read: readers see the old version or the new one.
  const changed = await db.run(UPDATE('jod.mart.Active')
    .set({ version: active.previous, previous: null, changed_at: new Date().toISOString() })
    .where({ measure, version: active.version }));
  if (changed !== 1) return refuse(409, 'The live version changed meanwhile: look again', 'VersionChanged');
  await recordAdminChange(db, actor, `snapshot:${measure}`, { before: { live: active.version }, after: { live: active.previous }, rollback: true });
}
