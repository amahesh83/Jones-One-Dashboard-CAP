import cds from '@sap/cds';
import { exportRows } from './export.ts';
import { scopeReads } from './scoped-service.ts';

export default class LifecycleService extends (cds as any).ApplicationService {
  init(): Promise<void> {
    scopeReads(this, 'lifecycle', 'Lifecycle');
    (this as any).on('exportStatuses', (req: any) => exportRows((cds as any).db, req.user, req.data,
      'LifecycleService.Statuses', this as any));
    (this as any).on('exportDownPayments', (req: any) => exportRows((cds as any).db, req.user, req.data,
      'LifecycleService.DownPayments', this as any));
    (this as any).on('exportStatusesEur', (req: any) => exportRows((cds as any).db, req.user, req.data,
      'LifecycleService.StatusesEur', this as any));
    return super.init();
  }
}
