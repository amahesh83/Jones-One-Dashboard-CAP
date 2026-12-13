import cds from '@sap/cds';
import { exportRows } from './export.ts';
import { scopeReads } from './scoped-service.ts';

export default class TimingService extends (cds as any).ApplicationService {
  init(): Promise<void> {
    scopeReads(this, 'invoice-timing', 'Timing');
    for (const entity of ['Coverage', 'Groups']) {
      (this as any).on(`export${entity}`, (req: any) => exportRows((cds as any).db, req.user, req.data,
        `TimingService.${entity}`, this as any));
    }
    return super.init();
  }
}
