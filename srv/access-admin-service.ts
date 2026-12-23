import cds from '@sap/cds';
import { companiesOf, setCompanies, setUser } from './access-admin.ts';
import { isSuperAdmin } from './access.ts';
import { limit } from './scope.ts';

export default class AccessAdminService extends (cds as any).ApplicationService {
  init(): Promise<void> {
    // Company scope holds for the directory too: an admin reads only rows of companies they hold, counts included.
    // A super admin (decision 29) holds every company, so reads every row.
    (this as any).before('READ', 'Companies', async (req: any) => {
      if (await isSuperAdmin((cds as any).db, req.user.id)) return;
      const own = await companiesOf((cds as any).db, req.user.id);
      limit(req.query, 'company_code', own.length ? own : ['']); // no code is empty; HANA may reject an empty list
    });
    // Only a super admin sees every company; any other admin holds the companies given to them (decision 29).
    (this as any).after('READ', 'Users', async (result: any) => {
      for (const row of [result].flat()) {
        if (row?.user_id !== undefined) row.all_companies = await isSuperAdmin((cds as any).db, row.user_id);
      }
    });
    // The handlers run inside the request's transaction, so a change and its audit row stand or fall together.
    (this as any).on('setUser', async (req: any) => {
      await setUser((cds as any).db, req.user.id, req.data);
    });
    (this as any).on('setCompanies', async (req: any) => {
      await setCompanies((cds as any).db, req.user.id, req.data.user_id, req.data.companies);
    });
    return super.init();
  }
}
