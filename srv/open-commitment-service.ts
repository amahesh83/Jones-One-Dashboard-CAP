import cds from '@sap/cds';
import { exportRows } from './export.ts';
import { scopeReads } from './scoped-service.ts';

export default class OpenCommitmentService extends (cds as any).ApplicationService {
  init(): Promise<void> {
    scopeReads(this, 'open-commitment', 'Groups');
    (this as any).on('exportGroups', (req: any) => exportRows((cds as any).db, req.user, req.data,
      'OpenCommitmentService.Groups', this as any));
    return super.init();
  }
}
