import { createHash } from 'node:crypto';
import cds from '@sap/cds';
import { ROLES, accessMode, normalizeId, roleOf, rolesFor } from './access.ts';
import { chosenCompanies, companyCurrencies, companyNames } from './scope.ts';

// The four dashboard role names in hierarchy order, as rolesFor orders them.
const DASH_ROLES = ROLES.map((role) => `DASH_${role[0].toUpperCase()}${role.slice(1)}`);

// One deployment is one workspace, so its key is a constant.
export const WORKSPACE_KEY = 'jones-one';

// The key a person's saved preferences are filed under (#417): a one-way digest of the signed-in id, matched as
// the access table matches it, so the page and its storage never hold the id or an e-mail address. It is not a
// secret or a credential: anyone who already knows a sign-in id can work it out, and it opens nothing.
export function userKey(user: any): string | null {
  if (!user?.id || user._is_anonymous || user._is_privileged) return null;
  return createHash('sha256').update(`jod-user-key:v1\n${WORKSPACE_KEY}\n${normalizeId(user.id)}`).digest('hex').slice(0, 32);
}

// The signed-in person's own name, for the profile circle (AUD-44). It comes from their verified sign-in and from
// nowhere else, goes only to that person, and is not logged, audited or stored. When the identity provider sends
// no name, the sign-in service fills the two fields with the halves of the e-mail address (cloudfoundry/uaa,
// UaaUser). That is not a name, and neither is an address: both count as none.
export function ownName(user: any): { givenName: string | null; familyName: string | null; displayName: string | null } {
  const sent = (user?.id && !user._is_anonymous && !user._is_privileged && user.attr) || {};
  const part = (value: unknown) => (typeof value === 'string' && !value.includes('@') && value.trim()) || null;
  let givenName = part(sent.givenName);
  let familyName = part(sent.familyName);
  const [local, domain] = typeof sent.email === 'string' ? sent.email.split('@') : [];
  const filled = Boolean(domain) && familyName?.toLowerCase() === domain.toLowerCase();
  if (filled) familyName = null;
  // A first name alone can be real and match the address (Ann for Ann@...); one with a dot, a digit or an underscore is not.
  if (givenName && givenName === local && (filled || /[._\d]/.test(local))) givenName = null;
  return { givenName, familyName, displayName: [givenName, familyName].filter(Boolean).join(' ') || null };
}

// The signed-in person's own sign-in name, for the profile panel (AUD-46): their address when the sign-in carries
// one, else their sign-in id. Handled like the name fields above: only to that person, never logged or stored.
export function signInName(user: any): string | null {
  if (!user?.id || user._is_anonymous || user._is_privileged) return null;
  const email = user.attr?.email;
  return typeof email === 'string' && email.includes('@') ? email.trim() : user.id;
}

// What this deployment calls itself, for example "Development" (AUD-45): the setting jod.environment, which each
// environment gives itself. Unset gives null, so the screen claims no environment rather than a wrong one.
export function environmentName(): string | null {
  const name = (cds as any).env.jod?.environment;
  return (typeof name === 'string' && name.trim()) || null;
}

export default class CompaniesService extends (cds as any).ApplicationService {
  init(): Promise<void> {
    (this as any).on('myCompanies', async (req: any) => {
      const db = (cds as any).db;
      const { SELECT } = (cds as any).ql;
      const codes = await chosenCompanies(db, req.user.id, 'all');
      // Names come from a published load only, never from one that has not been checked and taken live: the
      // live version that changed last, of whichever measure. T001 is the same company list for every measure.
      const [live] = await db.run(SELECT.from('jod.mart.Active').orderBy('changed_at desc').limit(1));
      let names = new Map<string, string>();
      let currencies = new Map<string, string>();
      if (live) {
        const [batch] = await db.run(SELECT.from('jod.mart.Versions').where({ measure: live.measure, version: live.version }));
        names = await companyNames(db, req.user, batch.load_id);
        currencies = await companyCurrencies(db, batch.load_id);
      }
      return codes.map((code) => ({
        code,
        name: names.get(code) ?? null,
        currency: currencies.get(code) ?? null,
      }));
    });
    // The caller's own roles, resolved the way the rest of the app resolves them. In table mode the
    // sign-in's claimed roles count for nothing: the role is read from the access table and mapped
    // with rolesFor, the same helpers the access middleware uses. In token mode (dev/tests only) the
    // middleware leaves the claimed roles in place, exactly as the @requires gate and myCompanies see
    // them, so report the claimed dashboard roles in hierarchy order, without expanding them into a
    // hierarchy prefix the sign-in never gave. Privileged system users keep their roles, as
    // applyTable leaves them. Like myCompanies, no audit record: the caller's own
    // roles only, and the service's @requires DASH_Viewer gate has already refused anyone with none.
    (this as any).on('myAccess', async (req: any) => {
      const roles = accessMode() === 'table' && !req.user._is_privileged
        ? rolesFor(await roleOf((cds as any).db, req.user.id))
        : DASH_ROLES.filter((role) => req.user.is(role));
      return {
        roles, userKey: userKey(req.user), workspaceKey: WORKSPACE_KEY,
        ...ownName(req.user), signInName: signInName(req.user), environment: environmentName(),
      };
    });
    return super.init();
  }
}