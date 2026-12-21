import cds from '@sap/cds';
import { ROLES, accessMode, roleOf, rolesFor } from './access.ts';
import { chosenCompanies, companyCurrencies, companyNames } from './scope.ts';

// The four dashboard role names in hierarchy order, as rolesFor orders them.
const DASH_ROLES = ROLES.map((role) => `DASH_${role[0].toUpperCase()}${role.slice(1)}`);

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
      if (accessMode() === 'table' && !req.user._is_privileged) {
        return { roles: rolesFor(await roleOf((cds as any).db, req.user.id)) };
      }
      return { roles: DASH_ROLES.filter((role) => req.user.is(role)) };
    });
    return super.init();
  }
}