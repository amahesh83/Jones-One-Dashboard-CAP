// The rules for snapshots and rollback (plan step 7.5, server part). The pointer move and its audit row are written
// in the caller's transaction, so they stand or fall together. The move itself is `rollbackOn` in publish.ts, which
// keeps the history of pointer moves; how many steps back an admin is offered is the setting
// `snapshots.rollback_steps`, applied here to the list `rollbackChain` gives.
import cds from '@sap/cds';
import { settingValue } from './admin-settings.ts';
import { recordAdminChange } from './audit.ts';
import { republishOn, rollbackChain, rollbackOn, rolledBack } from './publish.ts';
import { refuse } from './scope.ts';

const SHOWN = 20; // versions listed per measure: nightly loads add one a day for each measure
const NAME = /^[a-z][a-z0-9-]{0,19}$/;

// The versions an admin can go back to, nearest first: the history's chain cut to the setting.
const targets = async (db: any, measure: string): Promise<number[]> =>
  (await rollbackChain(db, measure)).slice(0, (await settingValue(db, 'snapshots.rollback_steps')) as number);

export async function snapshotOverview(db: any) {
  const rows: any[] = await db.run((cds as any).ql.SELECT.from('jod.mart.Active').orderBy('measure'));
  return Promise.all(rows.map(async (row) => {
    const rollback_targets = await targets(db, row.measure);
    const republish_version = (await rolledBack(db, row.measure)).at(-1) ?? null;
    return {
      republish_version,
      measure: row.measure, live_version: row.version, live_since: row.changed_at,
      previous_version: rollback_targets[0] ?? null, rollback_targets, can_roll_back: rollback_targets.length > 0,
    };
  }));
}

export async function snapshotVersions(db: any, measure: unknown) {
  const { SELECT } = (cds as any).ql;
  if (typeof measure !== 'string' || !NAME.test(measure)) return refuse(400, 'Name a measure, for example invoiced');
  const [active] = await db.run(SELECT.from('jod.mart.Active').where({ measure }));
  const reachable = active ? await targets(db, measure) : [];
  const versions: any[] = await db.run(SELECT.from('jod.mart.Versions').where({ measure }).orderBy('version desc').limit(SHOWN));
  const loads: any[] = await db.run(SELECT.from('jod.raw.Loads').columns('load_id', 'loaded_at'));
  const loadedAt = new Map<string, string>(loads.map((load) => [load.load_id, load.loaded_at]));
  return versions.map((v) => ({
    measure, version: v.version, status: v.status, problem: v.problem, staged_at: v.staged_at,
    loaded_at: loadedAt.get(v.load_id) ?? null,
    is_live: active?.version === v.version, is_previous: reachable[0] === v.version, is_rollback_target: reachable.includes(v.version),
  }));
}

// Both actions name a measure and the exact pair of versions the admin confirmed.
function checkPair(measure: unknown, live: unknown, target: unknown): asserts measure is string {
  if (typeof measure !== 'string' || !NAME.test(measure)) refuse(400, 'Name a measure, for example invoiced');
  if (typeof live !== 'number' || !Number.isSafeInteger(live) || live < 1
    || typeof target !== 'number' || !Number.isSafeInteger(target) || target < 1) {
    refuse(400, 'Confirm both the live version and the version to move to', 'VersionPairRequired');
  }
}

export async function rollback(db: any, actor: string, measure: unknown, live: unknown, target: unknown): Promise<void> {
  const { SELECT } = (cds as any).ql;
  checkPair(measure, live, target);
  const [active] = await db.run(SELECT.from('jod.mart.Active').where({ measure }));
  if (!active) return refuse(404, 'This measure has no published version', 'NotPublished');
  if (!(await targets(db, measure)).length) return refuse(409, 'There is no earlier version to go back to', 'NoPreviousVersion');
  let moved: { from: number; to: number };
  try {
    moved = await rollbackOn(db, measure, { live: live as number, target: target as number });
  } catch (error) {
    const message = (error as Error).message;
    if (/changed meanwhile/.test(message)) return refuse(409, 'The confirmed snapshot versions changed: refresh and confirm again', 'VersionChanged');
    if (/No previous version/.test(message)) return refuse(409, 'There is no earlier version to go back to', 'NoPreviousVersion');
    throw error;
  }
  await recordAdminChange(db, actor, `snapshot:${measure}`, { before: { live: moved.from }, after: { live: moved.to }, rollback: true });
}

// Undoes the last rollback (AUD-28). The rollback steps setting does not limit it: it only returns to where it was.
export async function republish(db: any, actor: string, measure: unknown, live: unknown, target: unknown): Promise<void> {
  const { SELECT } = (cds as any).ql;
  checkPair(measure, live, target);
  const [active] = await db.run(SELECT.from('jod.mart.Active').where({ measure }));
  if (!active) return refuse(404, 'This measure has no published version', 'NotPublished');
  let moved: { from: number; to: number };
  try {
    moved = await republishOn(db, measure, { live: live as number, target: target as number });
  } catch (error) {
    const message = (error as Error).message;
    if (/changed meanwhile/.test(message)) return refuse(409, 'The confirmed snapshot versions changed: refresh and confirm again', 'VersionChanged');
    if (/No rolled-back version/.test(message)) return refuse(409, 'There is no rolled-back version to publish again', 'NothingToRepublish');
    throw error;
  }
  await recordAdminChange(db, actor, `snapshot:${measure}`, { before: { live: moved.from }, after: { live: moved.to }, republish: true });
}
