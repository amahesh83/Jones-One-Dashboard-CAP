import cds from '@sap/cds';
import { exportRows } from './export.ts';
import { scopeReads } from './scoped-service.ts';

export default class PaidService extends (cds as any).ApplicationService {
  init(): Promise<void> {
    scopeReads(this, 'paid', 'Lines');
    (this as any).on('exportLines', (req: any) => exportRows((cds as any).db, req.user, req.data,
      'PaidService.Lines', this as any));
    return super.init();
  }
}
