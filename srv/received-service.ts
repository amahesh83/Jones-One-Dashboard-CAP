import cds from '@sap/cds';
import { exportRows } from './export.ts';
import { scopeReads } from './scoped-service.ts';

export default class ReceivedService extends (cds as any).ApplicationService {
  init(): Promise<void> {
    scopeReads(this, 'received', 'Events');
    (this as any).on('exportEvents', (req: any) => exportRows((cds as any).db, req.user, req.data,
      'ReceivedService.Events', this as any));
    (this as any).on('exportLinesEur', (req: any) => exportRows((cds as any).db, req.user, req.data,
      'ReceivedService.LinesEur', this as any));
    return super.init();
  }
}
