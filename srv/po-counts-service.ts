import cds from '@sap/cds';
import { exportRows } from './export.ts';
import { scopeReads } from './scoped-service.ts';

export default class PoCountsService extends (cds as any).ApplicationService {
  init(): Promise<void> {
    scopeReads(this, 'po-counts', 'Counts');
    (this as any).on('exportCompanies', (req: any) => exportRows((cds as any).db, req.user, req.data,
      'PoCountsService.Companies', this as any));
    (this as any).on('exportVendors', (req: any) => exportRows((cds as any).db, req.user, req.data,
      'PoCountsService.Vendors', this as any));
    return super.init();
  }
}
