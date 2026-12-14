// The rules for changing who may use the app (plan step 7.1). Each change and its audit row are written in the
// caller's transaction. The very first admins are not created here: srv/bootstrap.ts makes them at start-up from `jod.admins` (decision 29).
import cds from '@sap/cds';
import { recordAccessChange } from './audit.ts';
import { accessMode, heldCompanies, isNamedAdmin, isSuperAdmin, namedAdmins, normalizeId, ROLES } from './access.ts';
import { refuse } from './scope.ts';

const COMPANY = /^[A-Z0-9]{1,4}$/; // SAP company codes are upper case; a lower-case one would never match
const PER_ROW = 100; // company codes added or removed per audit row, well inside its 2000 characters

// Decision 26: the named admins of decision 14 are a deployment setting, and only they can be made admin here.
// Kept here as well, because other code imports it from this file.
export { namedAdmins };

const text = (value: unknown, what: string): string => {
  if (typeof value !== 'string' || !value || value !== value.trim() || value.length > 255) {
    refuse(400, `${what} is required, without surrounding spaces`);
  }
  return value;
};

// Holds the enabled admins' rows until the request ends, then reads them again: a second change waits for the
// first, and its new read sees what the first one saved. So two admins cannot demote each other side by side.
const lockedAdmins = async (db: any): Promise<string[]> => {
  const { SELECT } = (cds as any).ql;
  const admins = () => SELECT.from('jod.access.AppUsers').columns('user_id').where({ role: 'admin', enabled: true });
  await db.run(admins().forUpdate());
  const rows = await db.run(admins());
  return rows.map((row: { user_id: string }) => row.user_id);
};

// A person's own company rows, nothing added: what the table says.
export const companiesOf = async(db: any, user_id: string): Promise<string[]> => {
  const rows = await db.run((cds as any).ql.SELECT.from('jod.access.UserCompanies').where({ user_id: normalizeId(user_id) }));
  return rows.map((row: { company_code: string }) => row.company_code).sort();
};

// As in the old app: an admin hands out only companies they hold themselves. A super admin (decision 29) holds
// every company, so there is nothing a super admin cannot hand out.
const holdsAll = async (db: any, actor: string, codes: string[]): Promise<boolean> => {
  if (await isSuperAdmin(db, actor)) return true;
  const own = new Set(await companiesOf(db, actor));
  return codes.every((code) => own.has(code));
};

export async function setUser(db: any, actor: string, data: { user_id?: unknown; role?: unknown; enabled?: unknown }): Promise<void> {
  const { SELECT, INSERT, UPDATE } = (cds as any).ql;
  const user_id = normalizeId(text(data.user_id, 'user_id'));
  if (typeof data.role !== 'string' || !ROLES.includes(data.role)) refuse(400, `role must be one of ${ROLES.join(', ')}`);
  if (data.enabled !== undefined && data.enabled !== null && typeof data.enabled !== 'boolean') refuse(400, 'enabled must be true or false');
  const role = data.role as string;
  actor = normalizeId(actor);
  if (user_id === actor) refuse(403, 'Nobody changes their own entry');
  const admins = await lockedAdmins(db);
  // The caller's role was read before this change started: look again now that the admins are held.
  if (accessMode() === 'table' && !admins.includes(actor)) refuse(403, 'Only an enabled admin changes access');
  const [before] = await db.run(SELECT.from('jod.access.AppUsers').where({ user_id }));
  const enabled: boolean = (data.enabled as boolean | null | undefined) ?? (before ? !!before.enabled : true); // omitted: unchanged
  if (before?.role === 'admin' && before.enabled && (role !== 'admin' || !enabled) && !admins.some((id) => id !== user_id)) {
    refuse(409, 'At least one enabled admin must remain');
  }
  // Giving someone the admin role, or turning a turned-off admin on again, needs their id on that list.
  const adminAlready = before?.role === 'admin' && (before.enabled || !enabled);
  if (role === 'admin' && !adminAlready && !isNamedAdmin(user_id)) {
    refuse(403, 'Only a named admin can be given the admin role: the owner sets that list');
  }
  // Turning someone on again, or raising their role, widens what they see in their companies (an admin also sees
  // names), so the caller must hold every one of those companies.
  const widens = enabled && (!before?.enabled || ROLES.indexOf(role) > ROLES.indexOf(before.role));
  if (widens && !(await holdsAll(db, actor, await companiesOf(db, user_id)))) {
    refuse(403, 'This person has companies you do not have: an admin who has them must do this');
  }
  if (before) await db.run(UPDATE('jod.access.AppUsers').set({ role, enabled }).where({ user_id }));
  else await db.run(INSERT.into('jod.access.AppUsers').entries({ user_id, role, enabled }));
  await recordAccessChange(db, actor, user_id, {
    before: before ? { role: before.role, enabled: !!before.enabled } : null, after: { role, enabled },
  });
}

export async function setCompanies(db: any, actor: string, user_id: unknown, companies: unknown): Promise<void> {
  const { SELECT, INSERT, DELETE } = (cds as any).ql;
  const id = normalizeId(text(user_id, 'user_id'));
  actor = normalizeId(actor);
  if (!Array.isArray(companies) || !companies.every((code) => typeof code === 'string' && COMPANY.test(code))) {
    refuse(400, 'companies must be a list of company codes of up to 4 letters or digits');
  }
  const after = [...new Set(companies as string[])].sort();
  // Holding the admins also makes company changes take turns, so the "before" in the audit is the one replaced.
  const admins = await lockedAdmins(db);
  if (accessMode() === 'table' && !admins.includes(actor)) refuse(403, 'Only an enabled admin changes access');
  // A super admin (decision 29) grants any company that is in the live data or that they hold as a row: a code
  // nobody holds and no load has (a typo) is still refused. Everyone else grants only what they hold.
  const superAdmin = await isSuperAdmin(db, actor);
  const own = new Set(superAdmin ? await heldCompanies(db, actor) : await companiesOf(db, actor));
  if (!after.every((code) => own.has(code))) refuse(403, 'An admin can grant only companies they have themselves');
  const [person] = await db.run(SELECT.from('jod.access.AppUsers').where({ user_id: id }));
  if (!person) refuse(404, 'No such user: add the person first');
  // The admin sees and changes only companies they hold; the rest of the person's list stays as it is.
  const before = await companiesOf(db, id);
  const added = after.filter((code) => !before.includes(code));
  const removed = before.filter((code) => (superAdmin || own.has(code)) && !after.includes(code));
  if (removed.length) await db.run(DELETE.from('jod.access.UserCompanies').where({ user_id: id, company_code: { in: removed } }));
  if (added.length) await db.run(INSERT.into('jod.access.UserCompanies').entries(added.map((company_code) => ({ user_id: id, company_code }))));
  // What was added and removed, in as many audit rows as it takes: no change is too large to record in full.
  for (let at = 0; at === 0 || at < Math.max(added.length, removed.length); at += PER_ROW) {
    await recordAccessChange(db, actor, id, { added: added.slice(at, at + PER_ROW), removed: removed.slice(at, at + PER_ROW) });
  }
}
