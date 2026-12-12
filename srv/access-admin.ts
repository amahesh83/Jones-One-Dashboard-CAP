// The rules for changing who may use the app (plan step 7.1). Each change and its audit row are written in the
// caller's transaction. The very first admin is not created here: it comes from the deployment's seed data.
import cds from '@sap/cds';
import { recordAccessChange } from './audit.ts';
import { ROLES } from './access.ts';
import { refuse } from './scope.ts';

const COMPANY = /^[A-Za-z0-9]{1,4}$/;

const text = (value: unknown, what: string): string => {
  if (typeof value !== 'string' || !value.trim() || value.length > 255) refuse(400, `${what} is required`);
  return value;
};

const adminsExcept = async (db: any, user_id: string): Promise<number> => {
  const { SELECT } = (cds as any).ql;
  const rows = await db.run(SELECT.from('jod.access.AppUsers').where({ role: 'admin', enabled: true }));
  return rows.filter((row: { user_id: string }) => row.user_id !== user_id).length;
};

export async function setUser(db: any, actor: string, data: { user_id?: unknown; role?: unknown; enabled?: unknown }): Promise<void> {
  const { SELECT, INSERT, UPDATE } = (cds as any).ql;
  const user_id = text(data.user_id, 'user_id');
  if (typeof data.role !== 'string' || !ROLES.includes(data.role)) refuse(400, `role must be one of ${ROLES.join(', ')}`);
  if (data.enabled !== undefined && data.enabled !== null && typeof data.enabled !== 'boolean') refuse(400, 'enabled must be true or false');
  const role = data.role as string;
  const enabled = data.enabled === false ? false : true;
  if (user_id === actor) refuse(403, 'Nobody changes their own entry');
  const [before] = await db.run(SELECT.from('jod.access.AppUsers').where({ user_id }));
  if (before?.role === 'admin' && before.enabled && (role !== 'admin' || !enabled) && (await adminsExcept(db, user_id)) === 0) {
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
  const [person] = await db.run(SELECT.from('jod.access.AppUsers').where({ user_id: id }));
  if (!person) refuse(404, 'No such user: add the person first');
  const rows = await db.run(SELECT.from('jod.access.UserCompanies').where({ user_id: id }));
  const before = rows.map((row: { company_code: string }) => row.company_code).sort();
  await db.run(DELETE.from('jod.access.UserCompanies').where({ user_id: id }));
  if (after.length) await db.run(INSERT.into('jod.access.UserCompanies').entries(after.map((company_code) => ({ user_id: id, company_code }))));
  await recordAccessChange(db, actor, id, { companies: { before, after } });
}
