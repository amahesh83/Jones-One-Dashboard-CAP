// App access (plan step 2.4, A34). Sign-in only proves who a person is; what they may do comes from the
// `jod.access.AppUsers` table, read on every request, so removing or disabling a person stops their access at once.
//
// Two sources of a user's roles, chosen by `cds.env.jod.access`:
//   'table' (the default in production): roles come from AppUsers. Whatever roles the sign-in token or a mocked
//           user claims are ignored. No row, or `enabled` false, means no role at all, so every route says 403.
//   'token' (the default for local development and the older tests): roles are the ones the sign-in gives.
//
// SEAM FOR THE OWNER: the real company sign-in (IAS/XSUAA, plan steps 0.8 and 2.3) is not wired here. It only has
// to give this app a user id; nothing in this file knows how that sign-in works.
import cds from '@sap/cds';

// The server-side roles a table role stands for. A higher role includes the lower ones (step 2.5 adds the
// per-route checks for the four roles).
const ROLE_MAP: Record<string, string[]> = {
  viewer: ['DASH_Viewer'],
  analyst: ['DASH_Viewer', 'DASH_Analyst'],
  technical: ['DASH_Viewer', 'DASH_Analyst', 'DASH_Technical'],
  admin: ['DASH_Viewer', 'DASH_Analyst', 'DASH_Technical', 'DASH_Admin'],
};

export const ROLES = Object.keys(ROLE_MAP);

export const accessMode = (): 'table' | 'token' =>
  ((cds as any).env.jod?.access ?? ((cds as any).env.production ? 'table' : 'token')) as 'table' | 'token';

// A person's table role, or null when they have no row or are disabled.
export async function roleOf(db: any, user_id: string): Promise<string | null> {
  const [row] = await db.run((cds as any).ql.SELECT.from('jod.access.AppUsers').where({ user_id }));
  return row?.enabled ? row.role : null;
}

export const rolesFor = (role: string | null): string[] => (role ? ROLE_MAP[role] ?? [] : []);

// Express middleware that runs right after sign-in: in table mode it replaces the user's roles with the table's.
function tableRoles(_req: any, _res: any, next: (error?: unknown) => void): void {
  const context = (cds as any).context;
  const user = context?.user;
  if (accessMode() !== 'table' || !user || user.id === 'anonymous') return next();
  roleOf((cds as any).db, user.id).then((role) => {
    context.user = new (cds as any).User({ id: user.id, tenant: user.tenant, roles: rolesFor(role) });
    next();
  }, next);
}

let installed = false;
// Safe to call twice. It does nothing unless access mode is 'table' when a request arrives.
export function installAccess(): void {
  if (installed) return;
  installed = true;
  (cds as any).middlewares.add(tableRoles, { after: 'auth' });
}
