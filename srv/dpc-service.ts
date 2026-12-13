import cds from '@sap/cds';
import { exportRows } from './export.ts';
import { scopeReads } from './scoped-service.ts';

export default class DpcService extends (cds as any).ApplicationService {
  init(): Promise<void> {
    scopeReads(this, 'down-payment-chains', 'Dpc');
    (this as any).on('exportCoverage', (req: any) => exportRows((cds as any).db, req.user, req.data,
      'DpcService.Coverage', this as any));
    (this as any).on('exportGroups', (req: any) => exportRows((cds as any).db, req.user, req.data,
      'DpcService.Groups', this as any));
    (this as any).on('exportChains', (req: any) => exportRows((cds as any).db, req.user, req.data,
      'DpcService.Chains', this as any));
    return super.init();
  }
}
