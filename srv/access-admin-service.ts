import cds from '@sap/cds';
import { setCompanies, setUser } from './access-admin.ts';

export default class AccessAdminService extends (cds as any).ApplicationService {
  init(): Promise<void> {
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
