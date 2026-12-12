import cds from '@sap/cds';
import { namedAdmins } from './access-admin.ts';
import { refuse } from './scope.ts';

export default class AuditService extends (cds as any).ApplicationService {
  init(): Promise<void> {
    // The whole trail, every company in it, is for the named admins only (decision 26). Checked on every read,
    // so taking an id off the list closes the trail even while the person still has the admin role.
    (this as any).before('READ', 'Events', (req: any) => {
      if (!namedAdmins().includes(req.user.id)) refuse(403, 'The audit trail is for the named admins');
    });
    return super.init();
  }
}
