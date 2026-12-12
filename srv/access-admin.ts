// The rules for changing who may use the app (plan step 7.1). Each change and its audit row are written in the
// caller's transaction. The very first admin is not created here: it comes from the deployment's seed data.
import cds from '@sap/cds';
import { recordAccessChange } from './audit.ts';
import { accessMode, ROLES } from './access.ts';
import { refuse } from './scope.ts';

const COMPANY = /^[A-Z0-9]{1,4}$/; // SAP company codes are upper case; a lower-case one would never match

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

export async function setUser(db: any, actor: string, data: { user_id?: unknown; role?: unknown; enabled?: unknown }): Promise<void> {
  const { SELECT, INSERT, UPDATE } = (cds as any).ql;
  const user_id = text(data.user_id, 'user_id');
  if (typeof data.role !== 'string' || !ROLES.includes(data.role)) refuse(400, `role must be one of ${ROLES.join(', ')}`);
  if (data.enabled !== undefined && data.enabled !== null && typeof data.enabled !== 'boolean') refuse(400, 'enabled must be true or false');
  const role = data.role as string;
  if (user_id === actor) refuse(403, 'Nobody changes their own entry');
  const admins = await lockedAdmins(db);
  // The caller's role was read before this change started: look again now that the admins are held.
  if (accessMode() === 'table' && !admins.includes(actor)) refuse(403, 'Only an enabled admin changes access');
  const [before] = await db.run(SELECT.from('jod.access.AppUsers').where({ user_id }));
  const enabled: boolean = (data.enabled as boolean | null | undefined) ?? (before ? !!before.enabled : true); // omitted: unchanged
  if (before?.role === 'admin' && before.enabled && (role !== 'admin' || !enabled) && !admins.some((id) => id !== user_id)) {
    refuse(409, 'At least one enabled admin must remain');
  }
  if (before) await db.run(UPDATE('jod.access.AppUsers').set({ role, enabled }).where({ user_id }));
  else await db.run(INSERT.into('jod.access.AppUsers').entries({ user_id, role, enabled }));
  await recordAccessChange(db, actor, user_id, {
    before: before ? { role: before.role, enabled: !!before.enabled } : null, after: { role, enabled },
  });
}

export async function setCompanies(db: any, actor: string, user_id: unknown, companies: unknown): Promise<void> {
  const { SELECT, INSERT, DELETE } = (cds as any).ql;
  const id = text(user_id, 'user_id');
  if (!Array.isArray(companies) || !companies.every((code) => typeof code === 'string' && COMPANY.test(code))) {
    refuse(400, 'companies must be a list of company codes of up to 4 letters or digits');
  }
  const after = [...new Set(companies as string[])].sort();
  // Holding the admins also makes company changes take turns, so the "before" in the audit is the one replaced.
  const admins = await lockedAdmins(db);
  if (accessMode() === 'table' && !admins.includes(actor)) refuse(403, 'Only an enabled admin changes access');
  // As in the old app: an admin grants only companies they hold themselves, to others and to themselves.
  const held = await db.run(SELECT.from('jod.access.UserCompanies').where({ user_id: actor }));
  const own = new Set(held.map((row: { company_code: string }) => row.company_code));
  if (!after.every((code) => own.has(code))) refuse(403, 'An admin can grant only companies they have themselves');
  const [person] = await db.run(SELECT.from('jod.access.AppUsers').where({ user_id: id }));
  if (!person) refuse(404, 'No such user: add the person first');
  const rows = await db.run(SELECT.from('jod.access.UserCompanies').where({ user_id: id }));
  const before = rows.map((row: { company_code: string }) => row.company_code).sort();
  await db.run(DELETE.from('jod.access.UserCompanies').where({ user_id: id }));
  if (after.length) await db.run(INSERT.into('jod.access.UserCompanies').entries(after.map((company_code) => ({ user_id: id, company_code }))));
  await recordAccessChange(db, actor, id, { companies: { before, after } });
}
