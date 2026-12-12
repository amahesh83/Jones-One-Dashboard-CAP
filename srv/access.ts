// App access (plan step 2.4, A34). Sign-in only proves who a person is; what they may do comes from the
// `jod.access.AppUsers` table, read on every request, so removing or disabling a person stops their access at once.
//
// Two sources of a user's roles:
//   'table': roles come from AppUsers. Whatever roles the sign-in token or a mocked user claims are ignored. No
//           row, or `enabled` false, means no role at all, so every route says 403.
//   'token': roles are the ones the sign-in gives. Only for local development and the older tests.
// The mode is 'token' only when `cds.env.jod.access` is exactly 'token' (or unset) AND this is not production.
// Production is the production profile or NODE_ENV=production. Anything else, including a typo, means 'table':
// the check fails closed.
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

export function accessMode(env: any = (cds as any).env): 'table' | 'token' {
  const production = env.production === true || env.profiles?.includes('production') || process.env.NODE_ENV === 'production';
  if (production) return 'table';
  const set = env.jod?.access;
  return set === undefined || set === 'token' ? 'token' : 'table';
}

// A person's table role, or null when they have no row or are disabled.
export async function roleOf(db: any, user_id: string): Promise<string | null> {
  const [row] = await db.run((cds as any).ql.SELECT.from('jod.access.AppUsers').where({ user_id }));
  return row?.enabled ? row.role : null;
}

// Only the four own entries count: a stored value like toString must not reach an inherited property.
export const rolesFor = (role: string | null): string[] =>
  (role && Object.hasOwn(ROLE_MAP, role) ? ROLE_MAP[role] : []);

// The same user (id, attributes, sign-in details) with the table's roles instead of the claimed ones.
export function withTableRoles(user: any, role: string | null): any {
  return new (cds as any).User({ ...user, roles: rolesFor(role) });
}

// Replaces the roles on a request's user with the table's. Not signed in (anonymous) stays refused by the routes;
// system users (privileged) are left as they are.
export async function applyTable(context: any, db: any): Promise<void> {
  const user = context?.user;
  if (accessMode() !== 'table' || !user || user._is_anonymous || user._is_privileged) return;
  const role = await roleOf(db, user.id);
  const rows = await db.run((cds as any).ql.SELECT.from('jod.access.AppUsers'));
  console.error('DIAG applyTable id=' + user.id + ' role=' + role + ' claimed=' + JSON.stringify(user.roles) + ' rows=' + JSON.stringify(rows) + ' dbKind=' + db?.kind);
  context.user = withTableRoles(user, role);
}

// Express middleware that runs right after sign-in.
function tableRoles(_req: any, _res: any, next: (error?: unknown) => void): void {
  applyTable((cds as any).context, (cds as any).db).then(() => next(), next);
}

let installed = false;
// Safe to call twice. It does nothing unless access mode is 'table' when a request arrives.
export function installAccess(): void {
  if (installed) return;
  installed = true;
  (cds as any).middlewares.add(tableRoles, { after: 'auth' });
}
