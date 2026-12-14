// The first admins (decision 29, issue 116). A fresh environment has an empty access table, and only an enabled
// admin can add anyone, so nobody could ever become the first admin. At start-up, and only while no enabled admin
// exists, this creates the ids in the deployment setting `jod.admins` as enabled admins.
//
// - Idempotent: once an enabled admin exists it changes nothing. So it never adds back a person an admin removed
//   or turned off, and a second instance starting at the same time does no harm.
// - Audited: one access row per person, written by `system:bootstrap`, in the same transaction as the change.
// - No company rows: the ids in `jod.super_admins` hold every company in the live data without any (access.ts).
// - Fails closed: an error is logged and nothing is opened up; the app still starts, and nobody can sign in.
import cds from '@sap/cds';
import { namedAdmins, superAdmins } from './access.ts';
import { recordAccessChange } from './audit.ts';

export const BOOTSTRAP_ACTOR = 'system:bootstrap';

// Returns the ids it made admin (none when an enabled admin already exists or the list is empty).
export async function bootstrapAdmins(db: any = (cds as any).db): Promise<string[]> {
  const { SELECT, INSERT, UPDATE } = (cds as any).ql;
  const log = (cds as any).log('access');
  const ids = namedAdmins();
  const loose = superAdmins().filter((id) => !ids.includes(id));
  if (loose.length) log.warn(`${loose.length} id(s) in \`jod.super_admins\` are not in \`jod.admins\` and can never be admins: add them there too`);
  const created: string[] = [];
  await db.tx(async (tx: any) => {
    const admins = await tx.run(SELECT.from('jod.access.AppUsers').columns('user_id').where({ role: 'admin', enabled: true }).forUpdate());
    if (admins.length) return;
    if (!ids.length) {
      log.warn('No enabled admin exists and `jod.admins` is empty: nobody can sign in until the owner sets it and redeploys');
      return;
    }
    for (const id of ids) {
      if (id.length > 255) { log.error('Skipped an id in `jod.admins` that is longer than 255 characters'); continue; }
      const [before] = await tx.run(SELECT.from('jod.access.AppUsers').where({ user_id: id }));
      if (before) await tx.run(UPDATE('jod.access.AppUsers').set({ role: 'admin', enabled: true }).where({ user_id: id }));
      else await tx.run(INSERT.into('jod.access.AppUsers').entries({ user_id: id, role: 'admin', enabled: true }));
      await recordAccessChange(tx, BOOTSTRAP_ACTOR, id, {
        before: before ? { role: before.role, enabled: !!before.enabled } : null,
        after: { role: 'admin', enabled: true },
        via: 'bootstrap',
      });
      created.push(id);
    }
  });
  if (created.length) log.info(`Bootstrap: made ${created.length} named admin(s) from jod.admins`);
  return created;
}
