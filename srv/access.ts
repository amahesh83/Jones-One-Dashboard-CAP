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
  const [row] = await db.run((cds as any).ql.SELECT.from('jod.access.AppUsers').where({ user_id: normalizeId(user_id) }));
  return row?.enabled ? row.role : null;
}

// Only the four own entries count: a stored value like toString must not reach an inherited property.
export const rolesFor = (role: string | null): string[] =>
  (role && Object.hasOwn(ROLE_MAP, role) ? ROLE_MAP[role] : []);

// User ids are matched ignoring letter case (decision 29): the table, the audit trail and the named-admin list all
// hold the lower-case form, so a sign-in id that only differs in case still finds its row. Only the ASCII letters
// A to Z are folded, and a sign-in id is never trimmed: full Unicode lower-casing turns the Kelvin sign (U+212A)
// into "k", and trimming drops no-break spaces, so a different person's id could become a named admin's.
export const normalizeId = (id: unknown): string => String(id).replace(/[A-Z]/g, (letter) => letter.toLowerCase());

// An id from a deployment list: blanks around it are typing slips, so they go, then it is folded as above.
const listId = (id: string): string => normalizeId(id.trim());

// The same user (id, attributes, sign-in details) with the table's roles instead of the claimed ones.
export function withTableRoles(user: any, role: string | null): any {
  return new (cds as any).User({ ...user, id: normalizeId(user.id), roles: rolesFor(role) });
}

// Replaces the roles on a request's user with the table's. Not signed in (anonymous) stays refused by the routes;
// system users (privileged) are left as they are.
export async function applyTable(context: any, db: any): Promise<void> {
  const user = context?.user;
  if (accessMode() !== 'table' || !user || user._is_anonymous || user._is_privileged) return;
  context.user = withTableRoles(user, await roleOf(db, user.id));
}

// Express middleware that runs right after sign-in.
function tableRoles(_req: any, _res: any, next: (error?: unknown) => void): void {
  applyTable((cds as any).context, (cds as any).db).then(() => next(), next);
}

// Decision 26: the named admins of decision 14 are a deployment setting (`jod.admins`). Lower case, no blanks, no
// repeats. Only the owner sets it, in the deployment's own extension file.
export const namedAdmins = (env: any = (cds as any).env): string[] =>
  [...new Set([env.jod?.admins ?? []].flat().filter((id: unknown) => typeof id === 'string').map(listId).filter(Boolean))];

export const isNamedAdmin = (user_id: unknown, env: any = (cds as any).env): boolean =>
  typeof user_id === 'string' && namedAdmins(env).includes(normalizeId(user_id));

// The super admins (decision 29): the ids in the deployment setting `jod.super_admins`, who are also enabled admins in
// the table, so taking either away takes the extra reach away on the very next request. A named admin who is not
// on that list is an ordinary admin, who holds only the companies given to them.
export const superAdmins = (env: any = (cds as any).env): string[] =>
  [...new Set([env.jod?.super_admins ?? []].flat().filter((id: unknown) => typeof id === 'string').map(listId).filter(Boolean))];

export async function isSuperAdmin(db: any, user_id: string): Promise<boolean> {
  return superAdmins().includes(normalizeId(user_id)) && (await roleOf(db, user_id)) === 'admin';
}

// Every company code in the live data: the codes the live version of any measure holds control totals for.
// Read on every call, so a company a later load brings in is covered as soon as that load is published.
export async function liveCompanies(db: any): Promise<string[]> {
  const { SELECT } = (cds as any).ql;
  const live = await db.run(SELECT.from('jod.mart.Active').columns('measure', 'version'));
  const codes = new Set<string>();
  for (const { measure, version } of live) {
    const rows = await db.run(SELECT.distinct.from('jod.mart.ControlTotals').columns('company_code').where({ measure, version }));
    for (const row of rows) codes.add(row.company_code);
  }
  return [...codes].sort();
}

// The companies a person holds: their own rows, and for a super admin also every company in the live data.
export async function heldCompanies(db: any, user_id: string): Promise<string[]> {
  const id = normalizeId(user_id);
  const rows = await db.run((cds as any).ql.SELECT.from('jod.access.UserCompanies').where({ user_id: id }));
  const held = new Set<string>(rows.map((row: { company_code: string }) => row.company_code));
  if (await isSuperAdmin(db, id)) for (const code of await liveCompanies(db)) held.add(code);
  return [...held].sort();
}

let installed = false;
// Safe to call twice. It does nothing unless access mode is 'table' when a request arrives.
export function installAccess(): void {
  if (installed) return;
  installed = true;
  (cds as any).middlewares.add(tableRoles, { after: 'auth' });
}
